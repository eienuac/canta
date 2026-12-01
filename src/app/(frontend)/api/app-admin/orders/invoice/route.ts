import { NextResponse } from 'next/server'
import { requireAppAdmin } from '@/lib/admin'
import { getErrorMessage, publicErrorMessage } from '@/lib/errors'
import { invoiceUpdateSchema, updateOrderInvoice } from '@/services/invoice'

export async function PATCH(request: Request) {
  const admin = await requireAppAdmin()
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  try {
    const body = invoiceUpdateSchema.parse(await request.json())
    await updateOrderInvoice(body)
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('[PATCH /api/app-admin/orders/invoice]', getErrorMessage(e))
    return NextResponse.json(
      { error: publicErrorMessage(e, 'Fatura bilgisi kaydedilemedi') },
      { status: 400 }
    )
  }
}
