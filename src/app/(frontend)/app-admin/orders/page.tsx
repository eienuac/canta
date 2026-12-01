import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireAppAdmin } from '@/lib/admin'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { formatPrice } from '@/lib/utils'
import { ORDER_STATUS_LABELS, INVOICE_STATUS_LABELS } from '@/lib/labels'

const FILTERS = [
  { key: 'all', label: 'Tümü' },
  { key: 'paid', label: 'Ödenenler' },
  { key: 'invoice', label: 'Fatura bekleyenler' },
] as const

type FilterKey = (typeof FILTERS)[number]['key']

export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const admin = await requireAppAdmin()
  if (!admin) redirect('/auth/login')

  const raw = (await searchParams).filter
  const filter: FilterKey = FILTERS.some((f) => f.key === raw) ? (raw as FilterKey) : 'all'

  const supabase = getSupabaseAdmin()
  let query = supabase.from('orders').select('*')
  if (filter === 'paid') query = query.eq('payment_status', 'paid')
  if (filter === 'invoice') {
    query = query.eq('payment_status', 'paid').eq('invoice_status', 'not_issued')
  }
  const { data: orders } = await query.order('created_at', { ascending: false }).limit(100)

  return (
    <div className="container-page py-10">
      <h1 className="font-display text-3xl text-espresso">Siparişler</h1>
      <nav className="mt-6 flex flex-wrap gap-4 text-xs uppercase tracking-widest">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === 'all' ? '/app-admin/orders' : `/app-admin/orders?filter=${f.key}`}
            className={filter === f.key ? 'text-espresso underline' : 'text-muted'}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      <ul className="mt-6 divide-y divide-border border-y border-border">
        {(orders || []).map((o) => (
          <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
            <div>
              <Link href={`/app-admin/orders/${o.id}`} className="text-espresso">
                {o.order_number}
              </Link>
              <p className="text-xs text-muted">
                {new Date(o.created_at).toLocaleDateString('tr-TR')} ·{' '}
                {ORDER_STATUS_LABELS[o.status] || o.status} · {o.payment_status}
                {o.payment_status === 'paid' && (
                  <>
                    {' · Fatura: '}
                    <span className={o.invoice_status === 'not_issued' ? 'text-danger' : undefined}>
                      {INVOICE_STATUS_LABELS[o.invoice_status] || o.invoice_status}
                    </span>
                  </>
                )}
              </p>
            </div>
            <span>{formatPrice(Number(o.total))}</span>
          </li>
        ))}
        {!orders?.length && <li className="py-6 text-sm text-muted">Sipariş yok.</li>}
      </ul>
    </div>
  )
}
