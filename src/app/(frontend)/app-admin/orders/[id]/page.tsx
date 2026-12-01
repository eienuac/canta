import { redirect, notFound } from 'next/navigation'
import { requireAppAdmin } from '@/lib/admin'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { formatPrice } from '@/lib/utils'
import { ORDER_STATUS_LABELS, INVOICE_STATUS_LABELS } from '@/lib/labels'
import { AdminOrderActions } from '@/components/admin/order-actions'
import { AdminInvoiceForm, CopyInvoiceText } from '@/components/admin/order-invoice'
import {
  buildInvoiceBreakdown,
  formatInvoiceText,
  readBillingDetails,
} from '@/services/invoice'

const money = (n: number) =>
  n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₺'

const INVOICEABLE = ['paid', 'partially_refunded', 'refunded']

export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const admin = await requireAppAdmin()
  if (!admin) redirect('/auth/login')

  const { id } = await params
  const supabase = getSupabaseAdmin()
  const { data: order } = await supabase.from('orders').select('*').eq('id', id).maybeSingle()
  if (!order) notFound()
  const [{ data: items }, { data: payments }] = await Promise.all([
    supabase.from('order_items').select('*').eq('order_id', id),
    supabase
      .from('payments')
      .select('status, provider, raw_response, updated_at')
      .eq('order_id', id)
      .order('updated_at', { ascending: false }),
  ])

  const billing = readBillingDetails(order)
  const shipping = readBillingDetails({ billing_address: null, shipping_address: order.shipping_address })
  const breakdown = buildInvoiceBreakdown(order, items ?? [])
  const invoiceText = formatInvoiceText(order, billing, breakdown)
  const paid = (payments ?? []).find((p) => p.status === 'paid')
  const raw = (paid?.raw_response ?? {}) as Record<string, unknown>
  const providerPaymentId = typeof raw.paymentId === 'string' ? raw.paymentId : null
  const canInvoice = INVOICEABLE.includes(order.payment_status)
  const sameAddress =
    shipping.addressLine === billing.addressLine && shipping.city === billing.city

  return (
    <div className="container-page space-y-10 py-10">
      <div>
        <h1 className="font-display text-3xl">{order.order_number}</h1>
        <p className="mt-2 text-sm text-muted">
          {new Date(order.created_at).toLocaleString('tr-TR')} ·{' '}
          {ORDER_STATUS_LABELS[order.status] || order.status} · {order.payment_status} ·{' '}
          {formatPrice(Number(order.total))}
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="border border-border p-5 text-sm">
          <h2 className="font-display text-xl">Fatura bilgileri</h2>
          <dl className="mt-4 grid grid-cols-[140px_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-muted">Tip</dt>
            <dd>{billing.invoiceType === 'corporate' ? 'Kurumsal' : 'Bireysel'}</dd>
            {billing.invoiceType === 'corporate' ? (
              <>
                <dt className="text-muted">Ünvan</dt>
                <dd>{billing.companyName}</dd>
                <dt className="text-muted">Vergi dairesi</dt>
                <dd>{billing.taxOffice}</dd>
                <dt className="text-muted">VKN/TCKN</dt>
                <dd>{billing.taxNumber}</dd>
                <dt className="text-muted">Yetkili</dt>
                <dd>
                  {billing.firstName} {billing.lastName}
                </dd>
              </>
            ) : (
              <>
                <dt className="text-muted">Ad soyad</dt>
                <dd>
                  {billing.firstName} {billing.lastName}
                </dd>
                <dt className="text-muted">TCKN</dt>
                <dd>{billing.identityNumber || <span className="text-muted">Girilmedi (11111111111)</span>}</dd>
              </>
            )}
            <dt className="text-muted">Adres</dt>
            <dd>
              {[billing.addressLine, billing.neighborhood].filter(Boolean).join(', ')}
              <br />
              {[billing.district, billing.city].filter(Boolean).join(' / ')} {billing.postalCode}
            </dd>
            <dt className="text-muted">E-posta</dt>
            <dd>{billing.email || order.guest_email}</dd>
            <dt className="text-muted">Telefon</dt>
            <dd>{billing.phone}</dd>
          </dl>
          {!sameAddress && (
            <div className="mt-4 border-t border-border pt-4">
              <h3 className="text-muted">Teslimat adresi</h3>
              <p className="mt-1">
                {shipping.firstName} {shipping.lastName} · {shipping.phone}
                <br />
                {shipping.addressLine}, {[shipping.district, shipping.city].filter(Boolean).join(' / ')}
              </p>
            </div>
          )}
        </section>

        <section className="border border-border p-5 text-sm">
          <h2 className="font-display text-xl">Ödeme</h2>
          <dl className="mt-4 grid grid-cols-[140px_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-muted">Ara toplam</dt>
            <dd>{money(Number(order.subtotal))}</dd>
            {Number(order.discount_total) > 0 && (
              <>
                <dt className="text-muted">İndirim</dt>
                <dd>
                  −{money(Number(order.discount_total))}
                  {order.coupon_code ? ` (${order.coupon_code})` : ''}
                </dd>
              </>
            )}
            <dt className="text-muted">Kargo</dt>
            <dd>{Number(order.shipping_cost) > 0 ? money(Number(order.shipping_cost)) : 'Ücretsiz'}</dd>
            <dt className="text-muted">Toplam</dt>
            <dd className="text-espresso">{money(Number(order.total))}</dd>
            <dt className="text-muted">Ödeme tarihi</dt>
            <dd>{paid ? new Date(paid.updated_at).toLocaleString('tr-TR') : '—'}</dd>
            <dt className="text-muted">iyzico ödeme no</dt>
            <dd>{providerPaymentId || '—'}</dd>
          </dl>
        </section>
      </div>

      <section className="border border-border p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl">
            Fatura kalemleri{' '}
            <span className="text-sm text-muted">
              (KDV %{Math.round(breakdown.vatRate * 100)}, fiyatlar KDV dahil girildi)
            </span>
          </h2>
          <CopyInvoiceText text={invoiceText} />
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="py-2">Kalem</th>
                <th className="py-2 text-right">Adet</th>
                <th className="py-2 text-right">Birim (KDV hariç)</th>
                <th className="py-2 text-right">İskonto</th>
                <th className="py-2 text-right">Matrah</th>
                <th className="py-2 text-right">KDV</th>
                <th className="py-2 text-right">Toplam</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {breakdown.lines.map((l, i) => (
                <tr key={i}>
                  <td className="py-2">
                    {l.name}
                    {l.sku && <span className="block text-xs text-muted">{l.sku}</span>}
                  </td>
                  <td className="py-2 text-right">{l.quantity}</td>
                  <td className="py-2 text-right">{money(l.unitNet)}</td>
                  <td className="py-2 text-right">{l.discountNet > 0 ? money(l.discountNet) : '—'}</td>
                  <td className="py-2 text-right">{money(l.net)}</td>
                  <td className="py-2 text-right">{money(l.vat)}</td>
                  <td className="py-2 text-right">{money(l.gross)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-espresso">
              <tr>
                <td className="py-2" colSpan={3}>
                  Toplam
                </td>
                <td className="py-2 text-right">
                  {breakdown.totalDiscountNet > 0 ? money(breakdown.totalDiscountNet) : '—'}
                </td>
                <td className="py-2 text-right">{money(breakdown.totalNet)}</td>
                <td className="py-2 text-right">{money(breakdown.totalVat)}</td>
                <td className="py-2 text-right text-espresso">{money(breakdown.totalGross)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        {!breakdown.matchesOrderTotal && (
          <p className="mt-3 text-danger">
            Kalemlerin toplamı sipariş tutarıyla ({money(Number(order.total))}) eşleşmiyor. Faturayı
            kesmeden önce kontrol edin.
          </p>
        )}
        <details className="mt-4">
          <summary className="cursor-pointer text-muted">Kopyalanacak metni göster</summary>
          <pre className="mt-2 whitespace-pre-wrap bg-ivory p-3 text-xs">{invoiceText}</pre>
        </details>
      </section>

      <section className="max-w-2xl border border-border p-5 text-sm">
        <h2 className="font-display text-xl">
          Fatura durumu:{' '}
          <span className={order.invoice_status === 'issued' ? 'text-espresso' : 'text-danger'}>
            {INVOICE_STATUS_LABELS[order.invoice_status] || order.invoice_status}
          </span>
        </h2>
        {order.invoice_number && (
          <p className="mt-1 text-muted">
            {order.invoice_number} ·{' '}
            {order.invoice_date && new Date(order.invoice_date).toLocaleDateString('tr-TR')}
          </p>
        )}
        <div className="mt-4">
          {canInvoice ? (
            <AdminInvoiceForm
              orderId={order.id}
              status={order.invoice_status}
              invoiceNumber={order.invoice_number}
              invoiceDate={order.invoice_date}
            />
          ) : (
            <p className="text-muted">Ödemesi alınmamış siparişe fatura kesilmez.</p>
          )}
        </div>
      </section>

      <AdminOrderActions
        orderId={order.id}
        status={order.status}
        trackingNumber={order.tracking_number}
      />
    </div>
  )
}
