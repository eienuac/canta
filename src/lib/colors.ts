/** Ready-made colours offered in the product editor; admins tick the ones a product has. */
export type NamedColor = { name: string; hex: string }

export const PRESET_COLORS: NamedColor[] = [
  { name: 'Siyah', hex: '#1f1f1f' },
  { name: 'Beyaz', hex: '#f4f2ec' },
  { name: 'Krem', hex: '#ece2cc' },
  { name: 'Bej', hex: '#d6c09b' },
  { name: 'Taba', hex: '#a0612d' },
  { name: 'Kahve düz', hex: '#6b4a35' },
  { name: 'Kahve eskitme', hex: '#7d5534' },
  { name: 'Koyu kahve', hex: '#43301f' },
  { name: 'Bordo', hex: '#6d1f2b' },
  { name: 'Kırmızı', hex: '#b3262e' },
  { name: 'Turuncu', hex: '#cf6f2a' },
  { name: 'Hardal', hex: '#c09228' },
  { name: 'Haki', hex: '#7b7a4c' },
  { name: 'Yeşil', hex: '#3f6b46' },
  { name: 'Zeytin yeşili', hex: '#5b6033' },
  { name: 'Lacivert düz', hex: '#22304f' },
  { name: 'Mavi', hex: '#2f6ea5' },
  { name: 'Açık mavi', hex: '#8fb7d9' },
  { name: 'Gri', hex: '#8a8a8a' },
  { name: 'Antrasit', hex: '#3b3d40' },
  { name: 'Pembe', hex: '#d98aa0' },
  { name: 'Mor', hex: '#5b3a6b' },
]

const key = (name: string) => name.trim().toLocaleLowerCase('tr')

/**
 * Presets plus colours already used on products, one entry per name (case-insensitive).
 * A colour code found on a product wins over the preset's, and fills names without one.
 */
export function buildPalette(...lists: Array<Array<{ name: string; hex?: string | null }>>): NamedColor[] {
  const byName = new Map<string, NamedColor>()
  for (const list of [PRESET_COLORS, ...lists]) {
    for (const c of list) {
      const name = c.name?.trim()
      if (!name) continue
      const prev = byName.get(key(name))
      const hex = c.hex?.trim() || prev?.hex || ''
      byName.set(key(name), { name: prev?.name ?? name, hex })
    }
  }
  return [...byName.values()]
}

export function sameColorName(a: string, b: string) {
  return key(a) === key(b)
}
