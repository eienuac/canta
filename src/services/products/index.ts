import { cache } from 'react'
import type { Payload, Where } from 'payload'
import { unstable_cache } from 'next/cache'
import { getPayloadClient } from '@/lib/payload'
import { getInventoryBySkus } from '@/services/inventory/sync'
import type { Category, Media, Product } from '@/payload-types'
import type { ProductCardDTO, ProductDetailDTO, ProductFilters } from '@/types/product'
import { absoluteUrl } from '@/lib/utils'
import { CATALOG_REVALIDATE_SECONDS, CATALOG_TAG } from '@/lib/catalog-cache'
import { toSlug } from '@/fields/auto'

const LOCALE = 'tr' as const

/**
 * Text search conditions. Slugs are stored without Turkish characters ("sirt-cantasi"), so
 * matching the transliterated query against the slug finds "canta"/"sirt" as well as "çanta".
 */
export function textSearch(q: string): Where[] {
  const conditions: Where[] = [
    { name: { contains: q } },
    { shortDescription: { contains: q } },
    { sku: { contains: q } },
  ]
  const slugQ = toSlug(q)
  if (slugQ.length >= 2) conditions.push({ slug: { contains: slugQ } })
  return conditions
}

const queryOpts = {
  locale: LOCALE,
  fallbackLocale: false as const,
  overrideAccess: true,
}

function mediaUrl(media: number | Media | null | undefined): string | null {
  if (!media || typeof media === 'number') return null
  return media.sizes?.card?.url || media.url || null
}

function categoryName(cat: number | Category | null | undefined): string | null {
  if (!cat || typeof cat === 'number') return null
  return cat.name
}

function relationId(value: unknown): string | number | null {
  if (value == null) return null
  if (typeof value === 'object' && value !== null && 'id' in value) {
    return (value as { id: string | number }).id
  }
  if (typeof value === 'string' || typeof value === 'number') return value
  return null
}

function mapCard(product: Product, inStock: boolean): ProductCardDTO {
  const images = product.images ?? []
  const primary = images.find((i) => i.isPrimary) || images[0]
  const secondary = images.find((i) => i !== primary) || images[1]

  return {
    id: String(product.id),
    name: product.name,
    slug: product.slug,
    price: product.price,
    compareAtPrice: product.compareAtPrice ?? null,
    categoryName: categoryName(product.category),
    colors: (product.colors ?? []).map((c) => ({ name: c.name, hex: c.hex })),
    primaryImage: mediaUrl(primary?.image),
    secondaryImage: mediaUrl(secondary?.image),
    isNew: Boolean(product.isNew),
    isBestSeller: Boolean(product.isBestSeller),
    inStock,
    sku: product.sku,
  }
}

async function resolveBySlug(
  payload: Payload,
  collection: 'categories' | 'collections',
  slug: string
): Promise<string | number | null> {
  const result = await payload.find({
    collection,
    where: { slug: { equals: slug } },
    limit: 1,
    depth: 0,
    ...queryOpts,
  })
  return result.docs[0]?.id ?? null
}

async function buildWhere(payload: Payload, filters: ProductFilters): Promise<Where> {
  const and: Where[] = [
    { _status: { equals: 'published' } },
    { isActive: { equals: true } },
  ]

  if (filters.category) {
    const id = await resolveBySlug(payload, 'categories', filters.category)
    if (id != null) and.push({ category: { equals: id } })
    else and.push({ id: { equals: '___no_match___' } })
  }

  if (filters.subCategory) {
    const id = await resolveBySlug(payload, 'categories', filters.subCategory)
    if (id != null) and.push({ subCategory: { equals: id } })
    else and.push({ id: { equals: '___no_match___' } })
  }

  if (filters.collection) {
    const id = await resolveBySlug(payload, 'collections', filters.collection)
    if (id != null) and.push({ collection: { equals: id } })
    else and.push({ id: { equals: '___no_match___' } })
  }

  if (filters.gender) {
    and.push({ gender: { equals: filters.gender } })
  }
  if (filters.color) {
    and.push({ 'colors.name': { contains: filters.color } })
  }
  if (filters.leatherType) {
    and.push({ leatherType: { contains: filters.leatherType } })
  }
  if (filters.material) {
    and.push({ material: { contains: filters.material } })
  }
  if (filters.minPrice != null) {
    and.push({ price: { greater_than_equal: filters.minPrice } })
  }
  if (filters.maxPrice != null) {
    and.push({ price: { less_than_equal: filters.maxPrice } })
  }
  if (filters.q) {
    and.push({ or: textSearch(filters.q) })
  }

  return { and }
}

function sortMap(sort: ProductFilters['sort']): string {
  switch (sort) {
    case 'newest':
      return '-createdAt'
    case 'price-asc':
      return 'price'
    case 'price-desc':
      return '-price'
    case 'bestseller':
      return '-isBestSeller'
    default:
      return '-createdAt'
  }
}
/**
 * CMS stock per SKU of one product (variants, or the product's own SKU). Cached together
 * with the product; reservations are subtracted per request in `withStock`.
 */
type StockSource = Array<{ sku: string; stock: number }>

/** A product card as read from the CMS, before its stock is known. */
type CachedCard = { card: Omit<ProductCardDTO, 'inStock'>; stock: StockSource }

function stockSource(product: Product): StockSource {
  if (product.variants?.length) {
    return product.variants
      .filter((v) => v.sku)
      .map((v) => ({ sku: v.sku, stock: Math.max(0, Number(v.stock ?? 0)) }))
  }
  return product.sku ? [{ sku: product.sku, stock: Math.max(0, Number(product.stock ?? 0)) }] : []
}

function toCachedCard(product: Product): CachedCard {
  const { inStock: _inStock, ...card } = mapCard(product, false)
  return { card, stock: stockSource(product) }
}

/** Available units per SKU: CMS stock minus units reserved by open checkouts. */
async function stockMap(sources: StockSource[]) {
  const map = new Map<string, number>()
  for (const source of sources) {
    for (const { sku, stock } of source) map.set(sku, stock)
  }

  // Only subtract reserved units from ops DB — never overwrite CMS stock with stale inventory.quantity
  try {
    const inventory = await getInventoryBySkus([...map.keys()])
    for (const row of inventory) {
      const cms = map.get(row.sku) ?? 0
      const reserved = row.reserved_quantity ?? 0
      map.set(row.sku, Math.max(0, cms - reserved))
    }
  } catch {
    // CMS-only map already populated
  }

  return map
}

function inStock(source: StockSource, stock: Map<string, number>) {
  return source.some(({ sku }) => (stock.get(sku) ?? 0) > 0)
}

/** Cards with live availability. */
async function withStock(entries: CachedCard[]): Promise<ProductCardDTO[]> {
  const stock = await stockMap(entries.map((e) => e.stock))
  return entries.map((e) => ({ ...e.card, inStock: inStock(e.stock, stock) }))
}

/**
 * Caches a CMS read for the storefront. Arguments are part of the cache key; entries are
 * dropped by `revalidateCatalog()` (CMS hooks, paid orders) or after a few minutes.
 */
function cachedCatalog<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>) {
  return unstable_cache(fn, ['catalog', name], {
    revalidate: CATALOG_REVALIDATE_SECONDS,
    tags: [CATALOG_TAG],
  })
}

const queryProductCards = cachedCatalog('product-list', async (filters: ProductFilters) => {
  const payload = await getPayloadClient()
  const where = await buildWhere(payload, filters)

  const result = await payload.find({
    collection: 'products',
    where,
    depth: 2,
    limit: filters.limit,
    page: filters.page,
    sort: sortMap(filters.sort),
    draft: false,
    ...queryOpts,
  })

  return {
    entries: (result.docs as Product[]).map(toCachedCard),
    totalDocs: result.totalDocs,
    totalPages: result.totalPages,
    page: result.page ?? filters.page,
    hasNextPage: result.hasNextPage,
    hasPrevPage: result.hasPrevPage,
  }
})

export async function listProducts(filters: ProductFilters) {
  const { entries, ...paging } = await queryProductCards(filters)
  let items = await withStock(entries)

  if (filters.inStock) {
    items = items.filter((p) => p.inStock)
  }

  return { items, ...paging }
}

async function loadProductRating(productId: string) {
  try {
    const { getSupabaseAdmin } = await import('@/lib/supabase/admin')
    const supabase = getSupabaseAdmin()
    const { data } = await supabase
      .from('reviews')
      .select('rating')
      .eq('product_id', productId)
      .eq('is_approved', true)
    if (!data || data.length === 0) return { ratingAverage: null as number | null, ratingCount: 0 }
    return {
      ratingAverage: data.reduce((s, r) => s + r.rating, 0) / data.length,
      ratingCount: data.length,
    }
  } catch {
    return { ratingAverage: null as number | null, ratingCount: 0 }
  }
}

type CachedVariant = Omit<ProductDetailDTO['variants'][number], 'inStock' | 'availableQty'>
type CachedProductDetail = Omit<
  ProductDetailDTO,
  'inStock' | 'variants' | 'ratingAverage' | 'ratingCount'
> & { variants: CachedVariant[]; stock: StockSource }

const queryProductDetail = cachedCatalog(
  'product-detail',
  async (slug: string): Promise<CachedProductDetail | null> => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'products',
      where: {
        and: [
          { slug: { equals: slug } },
          { _status: { equals: 'published' } },
          { isActive: { equals: true } },
        ],
      },
      depth: 1,
      limit: 1,
      draft: false,
      ...queryOpts,
    })

    const product = result.docs[0] as Product | undefined
    if (!product) return null

    const { card, stock } = toCachedCard(product)

    const images =
      product.images
        ?.map((img) => {
          const url = mediaUrl(img.image)
          if (!url) return null
          const alt =
            img.alt ||
            (typeof img.image !== 'number' ? img.image.alt : product.name) ||
            product.name
          return { url, alt, isPrimary: Boolean(img.isPrimary) }
        })
        .filter(Boolean) ?? []

    const variants: CachedVariant[] =
      product.variants && product.variants.length > 0
        ? product.variants.map((v) => ({
            id: v.id ? String(v.id) : v.sku,
            color: v.color,
            size: v.size,
            sku: v.sku,
            price: v.price ?? product.price,
          }))
        : [
            {
              id: 'default',
              color: product.colors?.[0]?.name,
              size: null,
              sku: product.sku,
              price: product.price,
            },
          ]

    const og =
      product.seo?.ogImage && typeof product.seo.ogImage !== 'number'
        ? product.seo.ogImage.url
        : card.primaryImage

    return {
      ...card,
      shortDescription: product.shortDescription ?? null,
      description: product.description,
      brand: product.brand ?? null,
      gender: product.gender ?? null,
      leatherType: product.leatherType ?? null,
      material: product.material ?? null,
      dimensions: product.dimensions ?? null,
      weight: product.weight ?? null,
      careInstructions: product.careInstructions ?? null,
      shippingInfo: product.shippingInfo ?? null,
      returnInfo: product.returnInfo ?? null,
      images: images as ProductDetailDTO['images'],
      categoryId: relationId(product.category),
      variants,
      stock,
      seo: {
        title: product.seo?.title || product.name,
        description: product.seo?.description || product.shortDescription,
        canonical: product.seo?.canonical || absoluteUrl(`/products/${product.slug}`),
        ogImage: og ?? null,
      },
    }
  },
)

export const getProductBySlug = cache(async (slug: string): Promise<ProductDetailDTO | null> => {
  const cached = await queryProductDetail(slug)
  if (!cached) return null

  const { stock: source, variants, ...detail } = cached
  const [stock, rating] = await Promise.all([stockMap([source]), loadProductRating(detail.id)])
  const availableForSku = (sku: string) => Math.max(0, stock.get(sku) ?? 0)

  return {
    ...detail,
    inStock: inStock(source, stock),
    variants: variants.map((v) => {
      const availableQty = availableForSku(v.sku)
      return { ...v, availableQty, inStock: availableQty > 0 }
    }),
    ...rating,
  }
})

const queryRelatedCards = cachedCatalog(
  'related',
  async (productId: string, limit: number, knownCategoryId?: string | number | null) => {
    const payload = await getPayloadClient()
    let categoryId = knownCategoryId
    if (categoryId === undefined) {
      const current = await payload
        .findByID({
          collection: 'products',
          id: productId,
          depth: 0,
          ...queryOpts,
        })
        .catch(() => null)

      if (!current) return []
      categoryId = relationId(current.category)
    }

    const and: Where[] = [
      { id: { not_equals: productId } },
      { _status: { equals: 'published' } },
      { isActive: { equals: true } },
    ]
    if (categoryId != null) {
      and.push({ category: { equals: categoryId } })
    }

    const result = await payload.find({
      collection: 'products',
      where: { and },
      depth: 1,
      limit,
      draft: false,
      ...queryOpts,
    })

    return (result.docs as Product[]).map(toCachedCard)
  },
)

export async function getRelatedProducts(
  productId: string,
  limit = 4,
  knownCategoryId?: string | number | null,
) {
  return withStock(await queryRelatedCards(productId, limit, knownCategoryId))
}

const querySuggestions = cachedCatalog('suggestions', async (q: string) => {
  const payload = await getPayloadClient()
  const [products, categories] = await Promise.all([
    payload.find({
      collection: 'products',
      where: {
        and: [
          { _status: { equals: 'published' } },
          { isActive: { equals: true } },
          { or: textSearch(q) },
        ],
      },
      depth: 2,
      limit: 6,
      draft: false,
      ...queryOpts,
    }),
    payload.find({
      collection: 'categories',
      where: {
        or: [{ name: { contains: q } }, { slug: { contains: toSlug(q) || q } }],
      },
      limit: 4,
      ...queryOpts,
    }),
  ])

  return {
    entries: (products.docs as Product[]).map(toCachedCard),
    categories: (categories.docs as Category[]).map((c) => ({ name: c.name, slug: c.slug })),
  }
})

export async function searchSuggestions(q: string) {
  if (!q || q.trim().length < 2) {
    return { products: [] as ProductCardDTO[], categories: [] as Array<{ name: string; slug: string }> }
  }

  const { entries, categories } = await querySuggestions(q)
  return { products: await withStock(entries), categories }
}

export const getFilterFacets = cachedCatalog('facets', async () => {
  const payload = await getPayloadClient()
  const products = await payload.find({
    collection: 'products',
    where: { and: [{ _status: { equals: 'published' } }, { isActive: { equals: true } }] },
    depth: 0,
    limit: 500,
    draft: false,
    ...queryOpts,
  })

  const docs = products.docs as Product[]
  const colors = new Set<string>()
  const leatherTypes = new Set<string>()
  const materials = new Set<string>()
  let minPrice = Infinity
  let maxPrice = 0

  for (const p of docs) {
    p.colors?.forEach((c) => colors.add(c.name))
    if (p.leatherType) leatherTypes.add(p.leatherType)
    if (p.material) materials.add(p.material)
    minPrice = Math.min(minPrice, p.price)
    maxPrice = Math.max(maxPrice, p.price)
  }

  const [categories, collections] = await Promise.all([
    payload.find({
      collection: 'categories',
      limit: 100,
      sort: 'navOrder',
      ...queryOpts,
    }),
    payload.find({
      collection: 'collections',
      limit: 50,
      ...queryOpts,
    }),
  ])

  return {
    colors: [...colors].sort(),
    leatherTypes: [...leatherTypes].sort(),
    materials: [...materials].sort(),
    priceRange: {
      min: Number.isFinite(minPrice) ? minPrice : 0,
      max: maxPrice || 10000,
    },
    categories: (categories.docs as Category[]).map((c) => ({
      name: c.name,
      slug: c.slug,
      parentId:
        typeof c.parentCategory === 'object' && c.parentCategory
          ? c.parentCategory.id
          : (c.parentCategory as number | null | undefined) ?? null,
    })),
    collections: (collections.docs as unknown as { name: string; slug: string }[]).map((c) => ({
      name: c.name,
      slug: c.slug,
    })),
  }
})

export const getHomepageContent = cachedCatalog('homepage', async () => {
  const payload = await getPayloadClient()
  return payload.findGlobal({
    slug: 'homepage',
    depth: 2,
    ...queryOpts,
  })
})

export const getHeaderCategories = cachedCatalog('header-categories', async () => {
  try {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'categories',
      where: { showInHeader: { equals: true } },
      sort: 'navOrder',
      limit: 50,
      depth: 1,
      ...queryOpts,
    })
    return result.docs as Category[]
  } catch (error) {
    console.error('[getHeaderCategories]', error)
    return [] as Category[]
  }
})
