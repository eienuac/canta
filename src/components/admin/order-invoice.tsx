'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'

export function CopyInvoiceText({ text }: { text: string }) {
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Fatura bilgileri kopyalandı')
    } catch {
      toast.error('Kopyalanamadı, metni elle seçin')
    }
  }
  return (
    <Button type="button" variant="secondary" onClick={copy}>
      Bilgileri kopyala
    </Button>
  )
}

export function AdminInvoiceForm({
  orderId,
  status,
  invoiceNumber,
  invoiceDate,
}: {
  orderId: string
  status: 'not_issued' | 'issued' | 'cancelled'
  invoiceNumber: string | null
  invoiceDate: string | null
}) {
  const router = useRouter()
  const [number, setNumber] = useState(invoiceNumber || '')
  const [date, setDate] = useState(invoiceDate || new Date().toISOString().slice(0, 10))
  const [saving, setSaving] = useState(false)

  async function send(body: Record<string, string>, okMessage: string) {
    setSaving(true)
    try {
      const res = await fetch('/api/app-admin/orders/invoice', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId, ...body }),
      })
      const data = await res.json()
      if (!res.ok) toast.error(data.error || 'Kaydedilemedi')
      else {
        toast.success(okMessage)
        router.refresh()
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>Fatura no</Label>
          <Input value={number} onChange={(e) => setNumber(e.target.value)} placeholder="GIB2026000000001" />
        </div>
        <div>
          <Label>Fatura tarihi</Label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          disabled={saving}
          onClick={() =>
            send(
              { invoiceStatus: 'issued', invoiceNumber: number.trim(), invoiceDate: date },
              'Fatura kesildi olarak kaydedildi'
            )
          }
        >
          {status === 'issued' ? 'Güncelle' : 'Fatura kesildi olarak işaretle'}
        </Button>
        {status === 'issued' && (
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={() => {
              if (confirm('Fatura iptal edildi olarak işaretlensin mi? (Portalda da iptal etmeniz gerekir)'))
                send({ invoiceStatus: 'cancelled' }, 'Fatura iptal olarak işaretlendi')
            }}
          >
            İptal edildi
          </Button>
        )}
        {status !== 'not_issued' && (
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={() => {
              if (confirm('Fatura kaydı silinip "kesilmedi" durumuna dönsün mü?'))
                send({ invoiceStatus: 'not_issued' }, 'Fatura kaydı temizlendi')
            }}
          >
            Kaydı temizle
          </Button>
        )}
      </div>
    </div>
  )
}
