import { revalidateTag } from 'next/cache'

/**
 * Cache tag for everything read from the CMS for the storefront (products, categories,
 * collections, homepage). Cached entries are refreshed when content changes (Payload hooks)
 * and when a sale lowers CMS stock in SQL (paid orders) — and at the latest after
 * CATALOG_REVALIDATE_SECONDS, in case something changed the data outside those paths.
 */
export const CATALOG_TAG = 'catalog'
export const SITE_SETTINGS_TAG = 'site-settings'
export const CATALOG_REVALIDATE_SECONDS = 600

/** Drops the cached catalog; the next visitor reads fresh data. Never throws. */
export function revalidateCatalog(...extraTags: string[]) {
  for (const tag of [CATALOG_TAG, ...extraTags]) {
    try {
      // expire: 0 → no stale prices or stock after an edit or a sale.
      revalidateTag(tag, { expire: 0 })
    } catch {
      // Outside a Next.js request (CLI scripts): there is no cache to clear.
    }
  }
}

/** Payload afterChange / afterDelete hook for catalog collections and globals. */
export function revalidateCatalogHook<T extends { doc: unknown }>({ doc }: T) {
  revalidateCatalog()
  return doc
}

/** Payload afterChange hook for the site-settings global. */
export function revalidateSiteSettingsHook<T extends { doc: unknown }>({ doc }: T) {
  revalidateCatalog(SITE_SETTINGS_TAG)
  return doc
}
