import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { requireAppAdmin } from '@/lib/admin'
import { publicErrorMessage } from '@/lib/errors'
import {
  getProductEditorState,
  productEditSchema,
  updateProductFromEditor,
} from '@/services/products/admin-edit'

type Context = { params: Promise<{ id: string }> }

/** Storefront admin editor: current photos, colors, price, stock and flags of a product. */
export async function GET(_request: Request, context: Context) {
  const admin = await requireAppAdmin()
  if (!admin) return NextResponse.json({ error: 'Bu işlem için yetkiniz yok.' }, { status: 403 })

  const { id } = await context.params
  const state = await getProductEditorState(id)
  if (!state) return NextResponse.json({ error: 'Ürün bulunamadı' }, { status: 404 })
  return NextResponse.json(state)
}

/** Storefront admin editor: save the edit and publish it. */
export async function PATCH(request: Request, context: Context) {
  const admin = await requireAppAdmin()
  if (!admin) return NextResponse.json({ error: 'Bu işlem için yetkiniz yok.' }, { status: 403 })

  const parsed = productEditSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Geçersiz veri' },
      { status: 400 },
    )
  }

  const { id } = await context.params
  try {
    const state = await updateProductFromEditor(id, parsed.data)
    if (!state) return NextResponse.json({ error: 'Ürün bulunamadı' }, { status: 404 })

    revalidatePath(`/products/${state.slug}`)
    revalidatePath('/products')
    revalidatePath('/')
    return NextResponse.json(state)
  } catch (error) {
    console.error('[app-admin/products] update failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: publicErrorMessage(error, 'Ürün güncellenemedi') }, { status: 500 })
  }
}
