import { z } from 'zod'
import { getPayloadClient } from '@/lib/payload'
import { PublicError } from '@/lib/errors'
import type { Media, Product } from '@/payload-types'
import { buildPalette } from '@/lib/colors'

/**
 * Quick product edits from the storefront ("+" on the product page, app admins only):
 * photos, colors, price, stock and the listing flags. Everything else stays in the CMS.
 */

const LOCALE = 'tr' as const

// Same list as the Media collection: no SVG (script-capable).
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'])
// Vercel rejects request bodies over 4.5 MB; the editor shrinks photos before sending.
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024

function mediaUrl(media: number | Media | null | undefined) {
  if (!media || typeof media === 'number') return null
  return media.sizes?.card?.url || media.url || null
}

function mediaId(media: number | Media | null | undefined) {
  if (media == null) return null
  return typeof media === 'number' ? media : media.id
}

export type ProductEditorState = ReturnType<typeof toEditorState>

function toEditorState(product: Product) {
  return {
    slug: product.slug,
    images: (product.images ?? [])
      .map((row) => ({
        mediaId: mediaId(row.image),
        url: mediaUrl(row.image),
        isPrimary: Boolean(row.isPrimary),
      }))
      // Rows whose file has no URL stay listed (shown without preview) so a save keeps them.
      .filter((row): row is { mediaId: number; url: string | null; isPrimary: boolean } =>
        row.mediaId != null,
      ),
    colors: (product.colors ?? []).map((c) => ({ name: c.name, hex: c.hex ?? '' })),
    price: product.price,
    compareAtPrice: product.compareAtPrice ?? null,
    stock: Number(product.stock ?? 0),
    flags: {
      isActive: product.isActive !== false,
      isFeatured: Boolean(product.isFeatured),
      isNew: Boolean(product.isNew),
      isBestSeller: Boolean(product.isBestSeller),
    },
    variants: (product.variants ?? [])
      .filter((v) => v.id)
      .map((v) => ({
        id: v.id as string,
        label: [v.color, v.size].filter(Boolean).join(' / ') || v.sku,
        price: v.price ?? null,
        stock: Number(v.stock ?? 0),
      })),
  }
}

async function findProduct(id: string) {
  const payload = await getPayloadClient()
  const product = (await payload
    .findByID({
      collection: 'products',
      id,
      depth: 1,
      draft: false,
      locale: LOCALE,
      fallbackLocale: false,
      overrideAccess: true,
    })
    .catch(() => null)) as Product | null
  return { payload, product }
}

export async function getProductEditorState(id: string) {
  const { payload, product } = await findProduct(id)
  if (!product) return null
  const state = toEditorState(product)
  // Colours to pick from: presets + every colour used on any product (incl. custom ones).
  const all = await payload
    .find({
      collection: 'products',
      depth: 0,
      pagination: false,
      locale: LOCALE,
      overrideAccess: true,
      select: { colors: true },
    })
    .catch(() => ({ docs: [] as Product[] }))
  const used = (all.docs as Product[]).flatMap((p) => p.colors ?? [])
  return { ...state, palette: buildPalette(used, state.colors) }
}

// The CMS stores the color code as free text (e.g. "#2c5c4f", "#fff"), so accept what it may hold.
const hexColor = z.string().trim().max(30)

const amount = z.number().min(0).max(10_000_000)
const count = z.number().int().min(0).max(1_000_000)

export const productEditSchema = z.object({
  images: z
    .array(z.object({ mediaId: z.number().int().positive(), isPrimary: z.boolean() }))
    .min(1, 'En az bir fotoğraf olmalı')
    .max(50),
  colors: z
    .array(z.object({ name: z.string().trim().min(1).max(60), hex: hexColor.optional() }))
    .max(30),
  price: amount,
  compareAtPrice: amount.nullable(),
  stock: count,
  flags: z.object({
    isActive: z.boolean(),
    isFeatured: z.boolean(),
    isNew: z.boolean(),
    isBestSeller: z.boolean(),
  }),
  variants: z
    .array(z.object({ id: z.string().min(1), price: amount.nullable(), stock: count }))
    .max(200)
    .default([]),
})

export type ProductEdit = z.infer<typeof productEditSchema>

/** Applies the edit and publishes it. Returns the new state, or null when the product is gone. */
export async function updateProductFromEditor(id: string, edit: ProductEdit) {
  const { payload, product } = await findProduct(id)
  if (!product) return null

  // Rows the editor doesn't show (alt text) are carried over from the current photo rows.
  const altByMedia = new Map(
    (product.images ?? []).map((row) => [mediaId(row.image), row.alt ?? null] as const),
  )

  // Keep at most one primary photo; if none is marked the first one is used as cover.
  let primarySeen = false
  const images = edit.images.map((img) => {
    const isPrimary = img.isPrimary && !primarySeen
    if (isPrimary) primarySeen = true
    return { image: img.mediaId, alt: altByMedia.get(img.mediaId) ?? null, isPrimary }
  })

  // Only price/stock of existing variants change; their color, size and SKU stay as in the CMS.
  const variantEdits = new Map(edit.variants.map((v) => [v.id, v]))
  const variants = product.variants?.map((v) => {
    const change = v.id ? variantEdits.get(v.id) : undefined
    return change ? { ...v, price: change.price, stock: change.stock } : v
  })

  const updated = (await payload.update({
    collection: 'products',
    id,
    data: {
      images,
      colors: edit.colors.map((c) => ({ name: c.name, hex: c.hex || null })),
      price: edit.price,
      compareAtPrice: edit.compareAtPrice,
      stock: edit.stock,
      ...edit.flags,
      ...(variants ? { variants } : {}),
    },
    draft: false,
    locale: LOCALE,
    depth: 1,
    overrideAccess: true,
  })) as Product

  return toEditorState(updated)
}

/** Uploads one photo into the Media library (stored in Supabase Storage via the S3 adapter). */
export async function uploadProductImage(file: File) {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) throw new PublicError('Desteklenmeyen dosya türü')
  if (file.size > MAX_IMAGE_BYTES) throw new PublicError('Fotoğraf çok büyük (en fazla 4 MB)')

  const payload = await getPayloadClient()
  const doc = (await payload.create({
    collection: 'media',
    data: {} as Media,
    file: {
      data: Buffer.from(await file.arrayBuffer()),
      mimetype: file.type,
      name: file.name || 'urun-fotografi.jpg',
      size: file.size,
    },
    overrideAccess: true,
  })) as Media

  return { id: doc.id, url: doc.sizes?.card?.url || doc.url }
}
