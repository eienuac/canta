import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import {
  addToCart,
  findGuestCart,
  getCartWithProducts,
  getOrCreateGuestCart,
  getOrCreateUserCart,
  mergeGuestCartIntoUser,
  removeCartItem,
  updateCartItemQuantity,
  cartItemInputSchema,
  assertCartItemAccess,
} from '@/services/cart'
import { rateLimit, clientIp } from '@/lib/rate-limit'
import { getErrorMessage, PublicError, publicErrorMessage } from '@/lib/errors'
import { z } from 'zod'
import type { User } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

async function resolveUser(request: Request): Promise<User | null> {
  const authHeader = request.headers.get('authorization')
  const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null

  if (bearer) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (url && anon) {
      const client = createSupabaseClient<Database>(url, anon, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
      const { data } = await client.auth.getUser(bearer)
      if (data.user) return data.user
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return user
}

/** Guest cart tokens are nanoid(24) strings generated in the browser (use-cart). */
const GUEST_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/

/** New guest carts per visitor IP per 10 minutes; each unknown token would add a cart row. */
const GUEST_CART_CREATE_LIMIT = 30

async function resolveCart(request: Request, guestToken?: string | null) {
  const user = await resolveUser(request)
  if (user) {
    // If a guest cart token is still present, merge it before returning the user cart.
    // Fixes: items added as guest (or during auth race) then checkout refresh as user → empty.
    if (guestToken) {
      await mergeGuestCartIntoUser(guestToken, user.id).catch((err) => {
        console.error('[resolveCart] merge failed:', getErrorMessage(err))
      })
    }
    return getOrCreateUserCart(user.id)
  }
  if (!guestToken) throw new Error('guestToken gerekli')
  if (!GUEST_TOKEN_RE.test(guestToken)) throw new PublicError('Geçersiz sepet')

  const existing = await findGuestCart(guestToken)
  if (existing) return existing
  if (!(await rateLimit(`cart-create:${await clientIp()}`, GUEST_CART_CREATE_LIMIT, 10 * 60_000))) {
    throw new PublicError('Çok fazla istek. Lütfen biraz bekleyin.')
  }
  return getOrCreateGuestCart(guestToken)
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const guestToken = searchParams.get('guestToken')
    const cart = await resolveCart(request, guestToken)
    const data = await getCartWithProducts(cart.id)
    return NextResponse.json(data)
  } catch (e) {
    console.error('[GET /api/cart]', getErrorMessage(e, 'Sepet alınamadı'), e)
    // Do not pretend success with an empty cart — client must retry with guestToken/auth
    return NextResponse.json(
      { error: publicErrorMessage(e, 'Sepet alınamadı'), items: [], itemCount: 0, subtotal: 0 },
      { status: 400 }
    )
  }
}

export async function POST(request: Request) {
  try {
    if (!(await rateLimit(`cart-add:${await clientIp()}`, 60, 60_000))) {
      return NextResponse.json({ error: 'Çok fazla istek. Lütfen biraz bekleyin.' }, { status: 429 })
    }
    const body = await request.json()
    const input = cartItemInputSchema.parse(body)
    const cart = await resolveCart(request, body.guestToken)
    const item = await addToCart(cart.id, input)
    const data = await getCartWithProducts(cart.id)
    return NextResponse.json({ item, ...data })
  } catch (e) {
    console.error('[POST /api/cart]', getErrorMessage(e, 'Sepete eklenemedi'), e)
    return NextResponse.json({ error: publicErrorMessage(e, 'Sepete eklenemedi') }, { status: 400 })
  }
}

export async function PATCH(request: Request) {
  try {
    const body = z
      .object({
        itemId: z.string().uuid(),
        quantity: z.number().int().max(20),
        guestToken: z.string().min(8).optional(),
      })
      .parse(await request.json())
    const user = await resolveUser(request)
    const owned = await assertCartItemAccess(body.itemId, user?.id, body.guestToken)
    const item = await updateCartItemQuantity(body.itemId, body.quantity)
    const data = await getCartWithProducts(owned.cart_id)
    return NextResponse.json({ item, ...data })
  } catch (e) {
    console.error('[PATCH /api/cart]', getErrorMessage(e, 'Güncellenemedi'), e)
    return NextResponse.json({ error: publicErrorMessage(e, 'Güncellenemedi') }, { status: 400 })
  }
}

export async function DELETE(request: Request) {
  try {
    const body = z
      .object({ itemId: z.string().uuid(), guestToken: z.string().min(8).optional() })
      .parse(await request.json())
    const user = await resolveUser(request)
    // Ownership check also yields the cart id for the refreshed snapshot
    const existing = await assertCartItemAccess(body.itemId, user?.id, body.guestToken)

    await removeCartItem(body.itemId)

    const data = await getCartWithProducts(existing.cart_id)
    return NextResponse.json({ ok: true, ...data })
  } catch (e) {
    console.error('[DELETE /api/cart]', getErrorMessage(e, 'Silinemedi'), e)
    return NextResponse.json({ error: publicErrorMessage(e, 'Silinemedi') }, { status: 400 })
  }
}
