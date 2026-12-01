import { z } from 'zod'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { PublicError } from '@/lib/errors'
import { isValidTckn } from './tckn'
import type { Database } from '@/types/database'

/**
 * Manual invoicing support: the shop issues e-Arşiv invoices by hand (GİB portal or the
 * integrator's portal). This module turns an order into the numbers that go on that invoice
 * and records which orders were invoiced.
 *
 * Prices in the CMS are VAT-inclusive (see the Mesafeli Satış text). VAT_RATE is the single
 * rate used to split them; confirm it with the accountant before relying on it.
 */
export const VAT_RATE = 0.2

export { isValidTckn }

type OrderRow = Database['public']['Tables']['orders']['Row']
type OrderItemRow = Database['public']['Tables']['order_items']['Row']

const trimmed = (max: number) => z.string().trim().max(max)

/** Invoice details collected at checkout. Stored inside orders.billing_address (jsonb). */
export const billingInfoSchema = z
  .object({
    invoiceType: z.enum(['individual', 'corporate']).default('individual'),
    identityNumber: trimmed(11).optional(),
    companyName: trimmed(200).optional(),
    taxOffice: trimmed(100).optional(),
    taxNumber: trimmed(11).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.invoiceType === 'individual') {
      if (b.identityNumber && !isValidTckn(b.identityNumber)) {
        ctx.addIssue({ code: 'custom', path: ['identityNumber'], message: 'Geçersiz T.C. kimlik no' })
      }
      return
    }
    if (!b.companyName || b.companyName.length < 2) {
      ctx.addIssue({ code: 'custom', path: ['companyName'], message: 'Firma ünvanı gerekli' })
    }
    if (!b.taxOffice || b.taxOffice.length < 2) {
      ctx.addIssue({ code: 'custom', path: ['taxOffice'], message: 'Vergi dairesi gerekli' })
    }
    // VKN is 10 digits; sole proprietors invoice with their 11-digit TCKN.
    if (!b.taxNumber || !/^\d{10,11}$/.test(b.taxNumber)) {
      ctx.addIssue({ code: 'custom', path: ['taxNumber'], message: 'Vergi no 10 (veya 11) haneli olmalı' })
    }
  })
  .transform((b) =>
    b.invoiceType === 'individual'
      ? { invoiceType: b.invoiceType, identityNumber: b.identityNumber || undefined }
      : {
          invoiceType: b.invoiceType,
          companyName: b.companyName,
          taxOffice: b.taxOffice,
          taxNumber: b.taxNumber,
        }
  )

export type BillingInfo = z.infer<typeof billingInfoSchema>

/** Shape of orders.billing_address as written by checkout (address + BillingInfo). */
export type BillingDetails = {
  invoiceType: 'individual' | 'corporate'
  firstName: string
  lastName: string
  email: string
  phone: string
  city: string
  district: string
  neighborhood: string
  addressLine: string
  postalCode: string
  identityNumber: string
  companyName: string
  taxOffice: string
  taxNumber: string
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** Reads billing_address (or shipping_address for older orders) defensively. */
export function readBillingDetails(order: Pick<OrderRow, 'billing_address' | 'shipping_address'>): BillingDetails {
  const raw = (order.billing_address ?? order.shipping_address ?? {}) as Record<string, unknown>
  return {
    invoiceType: raw.invoiceType === 'corporate' ? 'corporate' : 'individual',
    firstName: str(raw.firstName),
    lastName: str(raw.lastName),
    email: str(raw.email),
    phone: str(raw.phone),
    city: str(raw.city),
    district: str(raw.district),
    neighborhood: str(raw.neighborhood),
    addressLine: str(raw.addressLine),
    postalCode: str(raw.postalCode),
    identityNumber: str(raw.identityNumber),
    companyName: str(raw.companyName),
    taxOffice: str(raw.taxOffice),
    taxNumber: str(raw.taxNumber),
  }
}

const toCents = (n: number) => Math.round(Number(n) * 100)
const fromCents = (c: number) => c / 100

export type InvoiceLine = {
  name: string
  sku: string | null
  quantity: number
  /** Unit price excluding VAT */
  unitNet: number
  /** Discount excluding VAT (iskonto), whole line */
  discountNet: number
  /** Line net after discount (matrah) */
  net: number
  vat: number
  /** Line total including VAT */
  gross: number
}

export type InvoiceBreakdown = {
  vatRate: number
  lines: InvoiceLine[]
  totalNet: number
  totalDiscountNet: number
  totalVat: number
  totalGross: number
  /** True when the lines add up to orders.total to the cent */
  matchesOrderTotal: boolean
}

/**
 * Splits a VAT-inclusive order into invoice lines.
 * - The coupon discount (items only; shipping is priced after it) is spread over the item
 *   lines in proportion to their value; the last line takes the rounding remainder.
 * - Shipping becomes its own line.
 * - All math is in cents. unitNet × qty − discountNet = net exactly; net + vat = gross.
 */
export function buildInvoiceBreakdown(
  order: Pick<OrderRow, 'discount_total' | 'shipping_cost' | 'total' | 'shipping_method'>,
  items: Array<Pick<OrderItemRow, 'product_name_snapshot' | 'product_sku_snapshot' | 'unit_price_snapshot' | 'quantity'>>,
  vatRate: number = VAT_RATE
): InvoiceBreakdown {
  const divisor = 1 + vatRate
  const itemGrosses = items.map((i) => toCents(i.unit_price_snapshot) * i.quantity)
  const itemsTotal = itemGrosses.reduce((a, b) => a + b, 0)
  const discount = Math.min(toCents(order.discount_total), itemsTotal)

  let allocated = 0
  const lines: InvoiceLine[] = items.map((item, idx) => {
    const lineGross = itemGrosses[idx]
    const share =
      idx === items.length - 1
        ? discount - allocated
        : itemsTotal > 0
          ? Math.round((discount * lineGross) / itemsTotal)
          : 0
    allocated += share
    return makeLine(
      item.product_name_snapshot,
      item.product_sku_snapshot,
      item.quantity,
      toCents(item.unit_price_snapshot),
      lineGross - share,
      divisor
    )
  })

  const shipping = toCents(order.shipping_cost)
  if (shipping > 0) {
    lines.push(makeLine('Kargo bedeli', null, 1, shipping, shipping, divisor))
  }

  const sum = (key: 'net' | 'vat' | 'gross' | 'discountNet') =>
    fromCents(lines.reduce((a, l) => a + toCents(l[key]), 0))
  const totalGross = sum('gross')

  return {
    vatRate,
    lines,
    totalNet: sum('net'),
    totalDiscountNet: sum('discountNet'),
    totalVat: sum('vat'),
    totalGross,
    matchesOrderTotal: toCents(totalGross) === toCents(order.total),
  }
}

function makeLine(
  name: string,
  sku: string | null,
  quantity: number,
  unitGrossCents: number,
  lineGrossCents: number,
  divisor: number
): InvoiceLine {
  const unitNet = Math.round(unitGrossCents / divisor)
  const net = Math.round(lineGrossCents / divisor)
  const discountNet = Math.max(0, unitNet * quantity - net)
  return {
    name,
    sku,
    quantity,
    unitNet: fromCents(unitNet),
    discountNet: fromCents(discountNet),
    net: fromCents(net),
    vat: fromCents(lineGrossCents - net),
    gross: fromCents(lineGrossCents),
  }
}

const tl = (n: number) =>
  n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Plain text for the admin "copy" button, laid out in e-Arşiv portal field order. */
export function formatInvoiceText(
  order: Pick<OrderRow, 'order_number' | 'created_at'>,
  billing: BillingDetails,
  breakdown: InvoiceBreakdown
): string {
  const out: string[] = []
  out.push(`Sipariş: ${order.order_number} (${new Date(order.created_at).toLocaleDateString('tr-TR')})`)
  out.push('')
  if (billing.invoiceType === 'corporate') {
    out.push('Fatura tipi: Kurumsal')
    out.push(`Ünvan: ${billing.companyName}`)
    out.push(`Vergi dairesi: ${billing.taxOffice}`)
    out.push(`VKN/TCKN: ${billing.taxNumber}`)
    out.push(`Yetkili: ${billing.firstName} ${billing.lastName}`)
  } else {
    out.push('Fatura tipi: Bireysel')
    out.push(`Ad: ${billing.firstName}`)
    out.push(`Soyad: ${billing.lastName}`)
    out.push(`TCKN: ${billing.identityNumber || '11111111111'}`)
  }
  out.push(`Adres: ${[billing.addressLine, billing.neighborhood].filter(Boolean).join(', ')}`)
  out.push(`İlçe / İl: ${[billing.district, billing.city].filter(Boolean).join(' / ')}`)
  if (billing.postalCode) out.push(`Posta kodu: ${billing.postalCode}`)
  out.push(`E-posta: ${billing.email}`)
  out.push(`Telefon: ${billing.phone}`)
  out.push('')
  out.push(`Kalemler (KDV %${Math.round(breakdown.vatRate * 100)}, tutarlar KDV hariç):`)
  for (const l of breakdown.lines) {
    const disc = l.discountNet > 0 ? ` | İskonto: ${tl(l.discountNet)}` : ''
    out.push(
      `- ${l.name}${l.sku ? ` (${l.sku})` : ''} | Adet: ${l.quantity} | Birim: ${tl(l.unitNet)}${disc} | Matrah: ${tl(l.net)} | KDV: ${tl(l.vat)}`
    )
  }
  out.push('')
  out.push(`Toplam matrah: ${tl(breakdown.totalNet)}`)
  out.push(`Toplam KDV: ${tl(breakdown.totalVat)}`)
  out.push(`Genel toplam (KDV dahil): ${tl(breakdown.totalGross)}`)
  return out.join('\n')
}

export const invoiceUpdateSchema = z.discriminatedUnion('invoiceStatus', [
  z.object({
    orderId: z.string().uuid(),
    invoiceStatus: z.literal('issued'),
    invoiceNumber: z.string().trim().min(3).max(32),
    invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tarih YYYY-AA-GG olmalı'),
  }),
  z.object({
    orderId: z.string().uuid(),
    invoiceStatus: z.enum(['not_issued', 'cancelled']),
  }),
])

export type InvoiceUpdate = z.infer<typeof invoiceUpdateSchema>

/** Admin records the invoice cut in the e-Arşiv portal against the order. */
export async function updateOrderInvoice(input: InvoiceUpdate) {
  const supabase = getSupabaseAdmin()
  const now = new Date().toISOString()
  const patch =
    input.invoiceStatus === 'issued'
      ? {
          invoice_status: 'issued' as const,
          invoice_number: input.invoiceNumber,
          invoice_date: input.invoiceDate,
          invoice_issued_at: now,
          updated_at: now,
        }
      : {
          invoice_status: input.invoiceStatus,
          // A cancelled invoice keeps its number for the record; "not issued" clears it.
          ...(input.invoiceStatus === 'not_issued'
            ? { invoice_number: null, invoice_date: null, invoice_issued_at: null }
            : {}),
          updated_at: now,
        }

  const { data, error } = await supabase
    .from('orders')
    .update(patch)
    .eq('id', input.orderId)
    // Refunded orders stay editable so their invoice can be marked cancelled.
    .in('payment_status', ['paid', 'partially_refunded', 'refunded'])
    .select('id')
    .maybeSingle()

  if (error) {
    if (error.code === '23505') throw new PublicError('Bu fatura numarası başka bir siparişte kayıtlı')
    throw error
  }
  if (!data) throw new PublicError('Sipariş bulunamadı veya ödemesi alınmamış')
}
