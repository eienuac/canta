import { describe, expect, it } from 'vitest'
import {
  billingInfoSchema,
  buildInvoiceBreakdown,
  formatInvoiceText,
  isValidTckn,
  readBillingDetails,
} from '@/services/invoice'

const item = (name: string, unit: number, qty: number) => ({
  product_name_snapshot: name,
  product_sku_snapshot: name.toUpperCase(),
  unit_price_snapshot: unit,
  quantity: qty,
})

const cents = (n: number) => Math.round(n * 100)

describe('isValidTckn', () => {
  it('accepts a checksum-valid number and rejects others', () => {
    expect(isValidTckn('10000000146')).toBe(true)
    expect(isValidTckn('10000000147')).toBe(false)
    expect(isValidTckn('01234567890')).toBe(false)
    expect(isValidTckn('1234')).toBe(false)
  })
})

describe('billingInfoSchema', () => {
  it('allows individual invoices without TCKN', () => {
    expect(billingInfoSchema.parse({ invoiceType: 'individual', identityNumber: '' })).toEqual({
      invoiceType: 'individual',
      identityNumber: undefined,
    })
  })

  it('rejects an invalid TCKN', () => {
    expect(() =>
      billingInfoSchema.parse({ invoiceType: 'individual', identityNumber: '12345678901' })
    ).toThrow()
  })

  it('requires company fields for corporate invoices and drops unrelated ones', () => {
    expect(() => billingInfoSchema.parse({ invoiceType: 'corporate', companyName: 'X' })).toThrow()
    expect(
      billingInfoSchema.parse({
        invoiceType: 'corporate',
        identityNumber: '10000000146',
        companyName: 'Örnek Ltd. Şti.',
        taxOffice: 'Çankaya',
        taxNumber: '1234567890',
      })
    ).toEqual({
      invoiceType: 'corporate',
      companyName: 'Örnek Ltd. Şti.',
      taxOffice: 'Çankaya',
      taxNumber: '1234567890',
    })
  })
})

describe('buildInvoiceBreakdown', () => {
  it('splits VAT-inclusive prices and adds a shipping line', () => {
    const b = buildInvoiceBreakdown(
      { discount_total: 0, shipping_cost: 150, total: 1350, shipping_method: 'standard' },
      [item('Çanta', 1200, 1)]
    )
    expect(b.lines).toHaveLength(2)
    expect(b.lines[0]).toMatchObject({ unitNet: 1000, net: 1000, vat: 200, gross: 1200, discountNet: 0 })
    expect(b.lines[1]).toMatchObject({ name: 'Kargo bedeli', net: 125, vat: 25, gross: 150 })
    expect(b.totalGross).toBe(1350)
    expect(b.matchesOrderTotal).toBe(true)
  })

  it('spreads a coupon over item lines and stays consistent to the cent', () => {
    const order = { discount_total: 100.01, shipping_cost: 0, total: 1899.96, shipping_method: 'standard' }
    const b = buildInvoiceBreakdown(order, [item('A', 999.99, 1), item('B', 499.99, 2)])
    expect(b.matchesOrderTotal).toBe(true)
    for (const l of b.lines) {
      expect(cents(l.net) + cents(l.vat)).toBe(cents(l.gross))
      expect(cents(l.unitNet) * l.quantity - cents(l.discountNet)).toBe(cents(l.net))
    }
    const discountGross = b.lines.reduce((a, l, i) => a + (i === 0 ? 99999 : 99998) - cents(l.gross), 0)
    expect(discountGross).toBe(10001)
  })

  it('flags a mismatch with the stored order total', () => {
    const b = buildInvoiceBreakdown(
      { discount_total: 0, shipping_cost: 0, total: 500, shipping_method: 'standard' },
      [item('A', 400, 1)]
    )
    expect(b.matchesOrderTotal).toBe(false)
  })
})

describe('readBillingDetails / formatInvoiceText', () => {
  it('falls back to the shipping address for older orders and uses the placeholder TCKN', () => {
    const order = {
      order_number: 'SC2612010001',
      created_at: '2026-12-01T10:00:00Z',
      billing_address: null,
      shipping_address: {
        firstName: 'Ayşe',
        lastName: 'Yılmaz',
        email: 'a@example.com',
        phone: '5550000000',
        city: 'Ankara',
        district: 'Çankaya',
        addressLine: 'Örnek Sok. 1',
      },
    }
    const billing = readBillingDetails(order)
    expect(billing.invoiceType).toBe('individual')
    const b = buildInvoiceBreakdown(
      { discount_total: 0, shipping_cost: 0, total: 120, shipping_method: 'standard' },
      [item('A', 120, 1)]
    )
    const text = formatInvoiceText(order, billing, b)
    expect(text).toContain('TCKN: 11111111111')
    expect(text).toContain('İlçe / İl: Çankaya / Ankara')
    expect(text).toContain('Genel toplam (KDV dahil): 120,00')
  })
})
