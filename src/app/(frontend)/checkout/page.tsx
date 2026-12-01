'use client'

import { useEffect, useState } from 'react'
import { nanoid } from 'nanoid'
import { toast } from 'sonner'
import Link from 'next/link'
import { useCart } from '@/hooks/use-cart'
import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import { formatPrice } from '@/lib/utils'
import { calculateShipping, FREE_SHIPPING_THRESHOLD } from '@/services/shipping'
import { isValidTckn } from '@/services/invoice/tckn'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'

const STEPS = ['Teslimat', 'Adres', 'Kargo', 'Ödeme', 'Özet'] as const
const GUEST_KEY = 'sc_guest_token'

export default function CheckoutPage() {
  const {
    cartId,
    items,
    subtotal,
    discount,
    couponCode,
    itemCount,
    checkoutBlocked,
    hasStockIssues,
    loading: cartLoading,
    refresh,
  } = useCart()
  const { user, loading: authLoading } = useAuth()
  const [step, setStep] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [acceptedTerms, setAcceptedTerms] = useState(false)
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: user?.email || '',
    phone: '',
    city: '',
    district: '',
    neighborhood: '',
    addressLine: '',
    postalCode: '',
  })
  const [billing, setBilling] = useState({
    invoiceType: 'individual' as 'individual' | 'corporate',
    identityNumber: '',
    companyName: '',
    taxOffice: '',
    taxNumber: '',
  })

  useEffect(() => {
    if (user?.email && !form.email) {
      setForm((f) => ({ ...f, email: user.email || '' }))
    }
  }, [user?.email, form.email])

  // Do NOT call refresh() on mount — CartProvider already owns cart state.
  // A remount refresh was wiping a full cart with an empty user cart (~2s later).

  const selectedShipping = calculateShipping({
    method: 'standard',
    subtotal: Math.max(0, subtotal - discount),
  })
  const shippingCost = selectedShipping.cost
  const total = Math.max(0, subtotal - discount + shippingCost)
  const bootstrapping = authLoading || cartLoading

  function validateStep(current: number): string | null {
    if (current <= 1) {
      if (form.firstName.trim().length < 2) return 'Ad gerekli'
      if (form.lastName.trim().length < 2) return 'Soyad gerekli'
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return 'Geçerli e-posta girin'
      if (form.phone.replace(/\D/g, '').length < 10) return 'Geçerli telefon girin'
      if (form.city.trim().length < 2) return 'Şehir gerekli'
      if (form.addressLine.trim().length < 5) return 'Adres gerekli'
      if (billing.invoiceType === 'individual') {
        const tckn = billing.identityNumber.trim()
        if (tckn && !isValidTckn(tckn)) return 'Geçersiz T.C. kimlik no'
      } else {
        if (billing.companyName.trim().length < 2) return 'Firma ünvanı gerekli'
        if (billing.taxOffice.trim().length < 2) return 'Vergi dairesi gerekli'
        if (!/^\d{10,11}$/.test(billing.taxNumber.trim())) return 'Vergi no 10 (veya 11) haneli olmalı'
      }
    }
    return null
  }

  function nextStep() {
    const err = validateStep(step)
    if (err) {
      toast.error(err)
      return
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1))
  }

  async function placeOrder() {
    const err = validateStep(1)
    if (err) {
      toast.error(err)
      setStep(1)
      return
    }
    if (!cartId) {
      toast.error('Sepet bulunamadı')
      return
    }
    if (checkoutBlocked || hasStockIssues) {
      toast.error('Sepetinizde stok sorunu var. Sepete dönüp güncelleyin.')
      return
    }
    if (!acceptedTerms) {
      toast.error('Devam etmek için Ön Bilgilendirme Formu ve Mesafeli Satış Sözleşmesi’ni onaylayın.')
      return
    }
    setSubmitting(true)
    try {
      await refresh()
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      try {
        const supabase = createClient()
        const { data } = await supabase.auth.getSession()
        if (data.session?.access_token) {
          headers.Authorization = `Bearer ${data.session.access_token}`
        }
      } catch {
        // guest checkout
      }

      const guestToken =
        typeof window !== 'undefined' ? localStorage.getItem(GUEST_KEY) : null

      const res = await fetch('/api/checkout', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({
          cartId,
          guestToken: user ? undefined : guestToken || undefined,
          shippingMethod: selectedShipping.method,
          address: form,
          billing,
          couponCode: couponCode || undefined,
          acceptedTerms,
          idempotencyKey: nanoid(),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Sipariş oluşturulamadı')
      if (data.paymentPageUrl) {
        window.location.assign(data.paymentPageUrl)
        return
      }
      toast.error('Ödeme sayfası şu anda açılamadı. Lütfen tekrar deneyin.')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Hata')
    } finally {
      setSubmitting(false)
    }
  }

  if (bootstrapping) {
    return (
      <div className="container-page py-16">
        <div className="skeleton h-10 w-48" />
        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
            <div className="skeleton h-12 w-full" />
          </div>
          <div className="skeleton h-64 w-full" />
        </div>
      </div>
    )
  }

  if (!itemCount) {
    return (
      <div className="container-page py-20 text-center">
        <h1 className="font-display text-3xl">Checkout için sepetiniz boş</h1>
        <div className="mt-8">
          <Link href="/products">
            <Button>Alışverişe Dön</Button>
          </Link>
        </div>
      </div>
    )
  }

  if (checkoutBlocked || hasStockIssues) {
    return (
      <div className="container-page py-20 text-center">
        <h1 className="font-display text-3xl text-espresso">Stok sorunu</h1>
        <p className="mt-3 text-muted">
          Sepetinizde stokta olmayan ürünler var. Ödemeye devam etmek için sepeti güncelleyin.
        </p>
        <div className="mt-8">
          <Link href="/cart">
            <Button>Sepete Dön</Button>
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="container-page py-10 md:py-14">
      <h1 className="font-display text-4xl text-espresso">Ödeme</h1>
      {!user && (
        <p className="mt-3 text-sm text-muted">
          Misafir olarak devam ediyorsunuz. Sipariş bilgilendirmesi e-posta adresinize gönderilir.{' '}
          <Link href="/auth/login?next=/checkout" className="underline text-espresso">
            Giriş yap
          </Link>
        </p>
      )}
      <ol className="mt-8 flex flex-wrap gap-3 text-[11px] uppercase tracking-[0.16em] text-muted">
        {STEPS.map((s, i) => (
          <li key={s} className={i === step ? 'text-espresso' : ''}>
            {i + 1}. {s}
          </li>
        ))}
      </ol>

      <div className="mt-10 grid gap-12 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {(step === 0 || step === 1) && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Ad" value={form.firstName} onChange={(v) => setForm({ ...form, firstName: v })} />
              <Field label="Soyad" value={form.lastName} onChange={(v) => setForm({ ...form, lastName: v })} />
              <Field label="E-posta" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
              <Field label="Telefon" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />
              <Field label="Şehir" value={form.city} onChange={(v) => setForm({ ...form, city: v })} />
              <Field label="İlçe" value={form.district} onChange={(v) => setForm({ ...form, district: v })} />
              <div className="sm:col-span-2">
                <Field label="Adres" value={form.addressLine} onChange={(v) => setForm({ ...form, addressLine: v })} />
              </div>
              <fieldset className="space-y-4 border-t border-border pt-5 sm:col-span-2">
                <legend className="text-sm text-espresso">Fatura bilgileri</legend>
                <div className="flex gap-6 text-sm">
                  {(
                    [
                      ['individual', 'Bireysel'],
                      ['corporate', 'Kurumsal'],
                    ] as const
                  ).map(([value, text]) => (
                    <label key={value} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="invoiceType"
                        checked={billing.invoiceType === value}
                        onChange={() => setBilling({ ...billing, invoiceType: value })}
                      />
                      {text}
                    </label>
                  ))}
                </div>
                {billing.invoiceType === 'individual' ? (
                  <div className="sm:max-w-xs">
                    <Field
                      label="T.C. kimlik no (isteğe bağlı)"
                      value={billing.identityNumber}
                      inputMode="numeric"
                      maxLength={11}
                      onChange={(v) => setBilling({ ...billing, identityNumber: v.replace(/\D/g, '') })}
                    />
                    <p className="mt-1 text-xs text-muted">
                      Fatura bu adres ve ad-soyad ile kesilir. Kimlik no yalnızca fatura için kullanılır.
                    </p>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <Field
                        label="Firma ünvanı"
                        value={billing.companyName}
                        onChange={(v) => setBilling({ ...billing, companyName: v })}
                      />
                    </div>
                    <Field
                      label="Vergi dairesi"
                      value={billing.taxOffice}
                      onChange={(v) => setBilling({ ...billing, taxOffice: v })}
                    />
                    <Field
                      label="Vergi no"
                      value={billing.taxNumber}
                      inputMode="numeric"
                      maxLength={11}
                      onChange={(v) => setBilling({ ...billing, taxNumber: v.replace(/\D/g, '') })}
                    />
                  </div>
                )}
              </fieldset>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="flex w-full items-center justify-between border border-espresso bg-ivory px-4 py-4">
                <span>
                  <span className="block text-sm text-espresso">{selectedShipping.label}</span>
                  <span className="text-xs text-muted">{selectedShipping.eta}</span>
                </span>
                <span className="text-sm">
                  {selectedShipping.cost === 0 ? 'Ücretsiz' : formatPrice(selectedShipping.cost)}
                </span>
              </div>
              <p className="text-xs text-muted">
                {formatPrice(FREE_SHIPPING_THRESHOLD)} ve üzeri siparişlerde kargo ücretsizdir.
              </p>
            </div>
          )}

          {step >= 3 && (
            <div className="space-y-3 border border-border bg-ivory p-6 text-sm text-muted">
              <img
                src="/payments/iyzico-ile-ode.svg"
                alt="iyzico ile Öde"
                className="h-8 w-auto"
              />
              <p>
                Kart bilgileri iyzico’nun ödeme sayfasında alınır. Bu sitede kart bilgisi
                saklanmaz.
              </p>
            </div>
          )}

          {step === STEPS.length - 1 && (
            <label className="flex items-start gap-3 text-sm text-espresso">
              <input
                type="checkbox"
                className="mt-1"
                checked={acceptedTerms}
                onChange={(e) => setAcceptedTerms(e.target.checked)}
              />
              <span>
                <Link href="/pages/on-bilgilendirme-formu" target="_blank" className="underline">
                  Ön Bilgilendirme Formu
                </Link>
                ’nu ve{' '}
                <Link href="/pages/mesafeli-satis-sozlesmesi" target="_blank" className="underline">
                  Mesafeli Satış Sözleşmesi
                </Link>
                ’ni okudum, kabul ediyorum.
              </span>
            </label>
          )}

          <div className="flex gap-3">
            {step > 0 && (
              <Button type="button" variant="secondary" onClick={() => setStep((s) => s - 1)}>
                Geri
              </Button>
            )}
            {step < STEPS.length - 1 ? (
              <Button type="button" onClick={nextStep}>
                Devam
              </Button>
            ) : (
              <Button
                type="button"
                onClick={placeOrder}
                disabled={submitting || checkoutBlocked || hasStockIssues || !acceptedTerms}
              >
                {submitting ? 'İşleniyor…' : 'Ödemeye Geç'}
              </Button>
            )}
          </div>
        </div>

        <aside className="h-fit border border-border p-6">
          <h2 className="font-display text-2xl">Sipariş özeti</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {items.map((row) => (
              <li key={row.id} className="flex justify-between gap-3">
                <span>
                  {row.name} × {row.quantity}
                  {row.stockStatus !== 'ok' && (
                    <span className="ml-2 text-danger">
                      {row.stockStatus === 'out_of_stock' ? '(Stokta Yok)' : '(Yetersiz)'}
                    </span>
                  )}
                </span>
                <span>{formatPrice(row.lineTotal ?? row.unitPrice * row.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
            <div className="flex justify-between">
              <span>Ara toplam</span>
              <span>{formatPrice(subtotal)}</span>
            </div>
            {discount > 0 && (
              <div className="flex justify-between text-muted">
                <span>İndirim{couponCode ? ` (${couponCode})` : ''}</span>
                <span>−{formatPrice(discount)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Kargo</span>
              <span>{shippingCost === 0 ? 'Ücretsiz' : formatPrice(shippingCost)}</span>
            </div>
            <div className="flex justify-between text-base text-espresso">
              <span>Toplam</span>
              <span>{formatPrice(total)}</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  )
}

function Field({
  label,
  value,
  onChange,
  inputMode,
  maxLength,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  inputMode?: 'numeric'
  maxLength?: number
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Input
        value={value}
        inputMode={inputMode}
        maxLength={maxLength}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
