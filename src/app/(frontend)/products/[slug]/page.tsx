import type { Metadata } from 'next'
import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { RichText } from '@payloadcms/richtext-lexical/react'
import type { SerializedEditorState } from '@payloadcms/richtext-lexical/lexical'
import { getProductBySlug, getRelatedProducts, listApprovedSafe } from '@/services/products/detail'
import { ProductGallery } from '@/components/product/product-gallery'
import { ProductPurchasePanel } from '@/components/product/product-purchase-panel'
import { ProductCard } from '@/components/product/product-card'
import { ProductAdminEditor } from '@/components/product/product-admin-editor'
import { absoluteUrl } from '@/lib/utils'

type Props = { params: Promise<{ slug: string }> }

/** JSON-LD is injected as raw HTML: escape `<` (and line separators) so product text can never close the script tag. */
function safeJsonLd(data: unknown) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  try {
    const product = await getProductBySlug(slug)
    if (!product) return { title: 'Ürün bulunamadı' }
    return {
      title: product.seo.title || product.name,
      description: product.seo.description || product.shortDescription || undefined,
      alternates: { canonical: product.seo.canonical || absoluteUrl(`/products/${product.slug}`) },
      openGraph: {
        title: product.seo.title || product.name,
        description: product.seo.description || undefined,
        images: product.seo.ogImage ? [{ url: product.seo.ogImage }] : undefined,
      },
    }
  } catch {
    return { title: 'Ürün' }
  }
}

export default async function ProductDetailPage({ params }: Props) {
  const { slug } = await params
  const product = await getProductBySlug(slug).catch(() => null)
  if (!product) notFound()

  const dimensions = product.dimensions
    ? [product.dimensions.width, product.dimensions.height, product.dimensions.depth]
        .filter(Boolean)
        .join(' × ')
    : ''

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.shortDescription,
    sku: product.sku,
    brand: { '@type': 'Brand', name: product.brand || 'Seçkin Çanta' },
    image: product.images.map((i) => i.url),
    offers: {
      '@type': 'Offer',
      priceCurrency: 'TRY',
      price: product.price,
      availability: product.inStock
        ? 'https://schema.org/InStock'
        : 'https://schema.org/OutOfStock',
      url: absoluteUrl(`/products/${product.slug}`),
    },
    ...(product.ratingAverage
      ? {
          aggregateRating: {
            '@type': 'AggregateRating',
            ratingValue: product.ratingAverage,
            reviewCount: product.ratingCount,
          },
        }
      : {}),
  }

  const breadcrumbLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: absoluteUrl('/') },
      { '@type': 'ListItem', position: 2, name: 'Ürünler', item: absoluteUrl('/products') },
      {
        '@type': 'ListItem',
        position: 3,
        name: product.name,
        item: absoluteUrl(`/products/${product.slug}`),
      },
    ],
  }

  return (
    <div className="container-page py-10 md:py-14">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
      />

      <div className="grid gap-10 lg:grid-cols-2 lg:gap-16">
        <div className="relative">
          <ProductGallery images={product.images} name={product.name} />
          <ProductAdminEditor productId={product.id} />
        </div>
        <ProductPurchasePanel product={product} />
      </div>

      <section className="mt-16 grid gap-10 border-t border-border pt-12 md:grid-cols-2">
        <div>
          <h2 className="font-display text-2xl text-espresso">Açıklama</h2>
          {hasRichText(product.description) ? (
            <RichText
              data={product.description}
              className="mt-4 space-y-4 text-muted leading-relaxed"
            />
          ) : (
            <p className="mt-4 whitespace-pre-line text-muted leading-relaxed">
              {product.shortDescription || 'Ürün açıklaması yakında eklenecek.'}
            </p>
          )}
        </div>
        <div className="space-y-4 text-sm">
          {product.leatherType && <Row label="Deri türü" value={product.leatherType} />}
          {product.material && <Row label="Malzeme" value={product.material} />}
          {product.weight && <Row label="Ağırlık" value={product.weight} />}
          {dimensions && <Row label="Ölçüler" value={dimensions} />}
          {product.careInstructions && <Row label="Bakım" value={product.careInstructions} />}
          {product.shippingInfo && <Row label="Kargo" value={product.shippingInfo} />}
          {product.returnInfo && <Row label="İade" value={product.returnInfo} />}
        </div>
      </section>

      <Suspense fallback={null}>
        <ReviewsSection productId={product.id} />
      </Suspense>

      <Suspense fallback={null}>
        <RelatedSection productId={product.id} categoryId={product.categoryId} />
      </Suspense>
    </div>
  )
}

async function ReviewsSection({ productId }: { productId: string }) {
  const reviews = await listApprovedSafe(productId)
  return (
    <section className="mt-16 border-t border-border pt-12">
      <h2 className="font-display text-2xl text-espresso">Yorumlar</h2>
      {reviews.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Henüz onaylı yorum yok.</p>
      ) : (
        <ul className="mt-6 space-y-6">
          {reviews.map((r) => (
            <li key={r.id} className="border-b border-border pb-6">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{r.rating}/5</span>
                {r.title && <span className="text-sm text-espresso">{r.title}</span>}
                {r.verified_purchase && (
                  <span className="text-[10px] uppercase tracking-widest text-muted">Doğrulanmış alışveriş</span>
                )}
              </div>
              {r.comment && <p className="mt-2 text-sm text-muted">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

async function RelatedSection({
  productId,
  categoryId,
}: {
  productId: string
  categoryId: string | number | null
}) {
  const related = await getRelatedProducts(productId, 4, categoryId).catch(() => [])
  if (related.length === 0) return null
  return (
    <section className="mt-16 border-t border-border pt-12">
      <h2 className="font-display text-2xl text-espresso">Benzer ürünler</h2>
      <div className="mt-8 grid grid-cols-2 gap-4 md:grid-cols-4 md:gap-6">
        {related.map((p) => (
          <ProductCard key={p.id} product={p} />
        ))}
      </div>
    </section>
  )
}

function hasRichText(value: unknown): value is SerializedEditorState {
  const children = (value as SerializedEditorState | null)?.root?.children
  if (!Array.isArray(children)) return false
  return children.some((node) => {
    const nodeChildren = (node as { children?: unknown }).children
    return Array.isArray(nodeChildren) && nodeChildren.length > 0
  })
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-[0.16em] text-muted">{label}</p>
      <p className="mt-1 text-espresso">{value}</p>
    </div>
  )
}
