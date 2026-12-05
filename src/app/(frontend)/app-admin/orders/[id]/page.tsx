import { redirect, notFound } from 'next/navigation'
import { requireAppAdmin } from '@/lib/admin'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { formatPrice } from '@/lib/utils'
import { AdminOrderActions } from '@/components/admin/order-actions'
import { ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, labelOf, variantText } from '@/lib/labels'

type Row = [label: string, value: unknown]

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : null
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function InfoBox({ title, rows }: { title: string; rows: Row[] }) {
  const shown = rows.filter(([, v]) => text(v))
  return (
    <section className="border border-border p-5 text-sm">
      <h2 className="font-display text-xl text-espresso">{title}</h2>
      {shown.length ? (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {shown.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="select-all break-words">{String(value)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-3 text-muted">Bilgi yok</p>
      )}
    </section>
  )
}

/** Delivery and invoice boxes. Orders placed before the invoice form store a plain address. */
function AddressBoxes({ shipping, billing }: { shipping: unknown; billing: unknown }) {
  const s = obj(shipping)
  const b = obj(billing)
  const hasInvoice = b.type === 'individual' || b.type === 'corporate'
  const corporate = b.type === 'corporate'
  const invoiceRows: Row[] = hasInvoice
    ? [
        ['Tür', corporate ? 'Kurumsal' : 'Bireysel'],
        ...(corporate
          ? ([
              ['Firma unvanı', b.companyName],
              ['Vergi no', b.taxNumber],
              ['Vergi dairesi', b.taxOffice],
            ] as Row[])
          : ([
              ['Ad soyad', b.fullName],
              ['TC kimlik no', text(b.identityNumber) ?? '11111111111 (verilmedi)'],
            ] as Row[])),
        ['Adres', [b.addressLine, b.district, b.city].filter(text).join(', ')],
        ['E-posta', b.email],
        ['Telefon', b.phone],
      ]
    : [['Not', 'Bu sipariş fatura formu eklenmeden önce verilmiş; teslimat bilgilerini kullanın.']]

  return (
    <div className="mt-8 grid gap-4 md:grid-cols-2">
      <InfoBox
        title="Teslimat"
        rows={[
          ['Ad soyad', [s.firstName, s.lastName].filter(text).join(' ')],
          ['E-posta', s.email],
          ['Telefon', s.phone],
          ['Adres', [s.addressLine, s.neighborhood, s.district, s.city, s.postalCode].filter(text).join(', ')],
        ]}
      />
      <InfoBox title="Fatura" rows={invoiceRows} />
    </div>
  )
}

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
  const { data: items } = await supabase.from('order_items').select('*').eq('order_id', id)
  const { data: payments } = await supabase
    .from('payments')
    .select('id, status, amount, paid_price, refunded_amount, installment, refund_state, refund_reference, superseded_at, created_at')
    .eq('order_id', id)
    .order('created_at', { ascending: true })

  return (
    <div className="container-page py-10">
      <h1 className="font-display text-3xl">{order.order_number}</h1>
      <p className="mt-2 text-sm text-muted">
        {ORDER_STATUS_LABELS[order.status] || order.status} · {labelOf(PAYMENT_STATUS_LABELS, order.payment_status)} ·{' '}
        {formatPrice(Number(order.total))}
      </p>
      <ul className="mt-8 space-y-2 text-sm">
        {(items || []).map((item) => (
          <li key={item.id}>
            {item.product_name_snapshot}
            {variantText(item.variant_snapshot) && (
              <span className="text-muted"> ({variantText(item.variant_snapshot)})</span>
            )}{' '}
            × {item.quantity} — {formatPrice(Number(item.unit_price_snapshot))}
          </li>
        ))}
      </ul>
      <AddressBoxes shipping={order.shipping_address} billing={order.billing_address} />
      <AdminOrderActions
        orderId={order.id}
        status={order.status}
        trackingNumber={order.tracking_number}
        needsReview={order.needs_review}
        reviewReason={order.review_reason}
        payments={payments ?? []}
      />
    </div>
  )
}
