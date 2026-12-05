import { describe, expect, it } from 'vitest'
import { buildPalette, PRESET_COLORS, sameColorName } from '@/lib/colors'

describe('buildPalette', () => {
  it('starts from the presets', () => {
    expect(buildPalette().map((c) => c.name)).toEqual(PRESET_COLORS.map((c) => c.name))
  })
  it('adds custom colours once and keeps their code', () => {
    const p = buildPalette([{ name: 'Petrol', hex: '#0f5e66' }], [{ name: 'petrol', hex: '' }])
    expect(p.filter((c) => sameColorName(c.name, 'Petrol'))).toEqual([{ name: 'Petrol', hex: '#0f5e66' }])
  })
  it('fills a missing code from the preset and lets a product code win', () => {
    const p = buildPalette([{ name: 'SİYAH', hex: '' }, { name: 'Mavi', hex: '#0000ff' }])
    expect(p.find((c) => c.name === 'Siyah')?.hex).toBe('#1f1f1f')
    expect(p.find((c) => c.name === 'Mavi')?.hex).toBe('#0000ff')
  })
})
