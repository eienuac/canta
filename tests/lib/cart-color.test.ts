/** Colour choice on cart lines: validation against the product, SKU grouping, order text. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/payload', () => import('../helpers/mocks/payload'))
vi.mock('@/lib/supabase/admin', () => import('../helpers/mocks/supabase-admin'))

import { resolveCartColor } from '@/services/cart'
import { quantityBySku } from '@/services/orders'
import { variantText } from '@/lib/labels'

const product = (colors: string[], variants: Array<{ sku: string; color?: string }> = []) =>
  ({ colors: colors.map((name) => ({ name, hex: null })), variants }) as never

describe('resolveCartColor', () => {
  it('returns the canonical colour name (case-insensitive, Turkish)', () => {
    expect(resolveCartColor(product(['Siyah', 'Kahve eskitme']), 'SKU-1', 'KAHVE ESKİTME')).toBe('Kahve eskitme')
  })
  it('requires a choice when the product lists several colours', () => {
    expect(() => resolveCartColor(product(['Siyah', 'Mavi']), 'SKU-1', undefined)).toThrow('Lütfen bir renk seçin.')
  })
  it('picks the only colour automatically', () => {
    expect(resolveCartColor(product(['Taba']), 'SKU-1', null)).toBe('Taba')
  })
  it('rejects a colour the product does not have', () => {
    expect(() => resolveCartColor(product(['Siyah']), 'SKU-1', 'Pembe')).toThrow('mevcut değil')
  })
  it('ignores colour for products without colours and for coloured variants', () => {
    expect(resolveCartColor(product([]), 'SKU-1', 'Siyah')).toBeNull()
    expect(resolveCartColor(product(['Siyah'], [{ sku: 'V-1', color: 'Siyah' }]), 'V-1', 'Siyah')).toBeNull()
  })
})

describe('quantityBySku', () => {
  it('sums colours of the same SKU into one reservation', () => {
    const m = quantityBySku([
      { sku: 'A', quantity: 1, name: 'Çanta' },
      { sku: 'A', quantity: 2, name: 'Çanta' },
      { sku: 'B', quantity: 1, name: 'Cüzdan' },
    ])
    expect([...m]).toEqual([
      ['A', { quantity: 3, name: 'Çanta' }],
      ['B', { quantity: 1, name: 'Cüzdan' }],
    ])
  })
})

describe('variantText', () => {
  it('formats colour and size', () => {
    expect(variantText({ sku: 'A', color: 'Siyah' })).toBe('Renk: Siyah')
    expect(variantText({ color: 'Taba', size: 'M' })).toBe('Renk: Taba · Beden: M')
    expect(variantText(null)).toBe('')
    expect(variantText({ sku: 'A' })).toBe('')
  })
})
