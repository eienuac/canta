'use client'

import { useState } from 'react'
import { nanoid } from 'nanoid'
import { toast } from 'sonner'
import Link from 'next/link'
import { useCart } from '@/hooks/use-cart'
import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import { formatPrice } from '@/lib/utils'
import { calculateShipping, FREE_SHIPPING_THRESHOLD } from '@/services/shipping'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import {
  isValidName,
  isValidPhone,
  isValidTaxNumber,
  isValidTckn,
  sanitizeDigits,
  sanitizeName,
  sanitizePhone,
} from '@/lib/validation'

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
    type: 'individual' as 'individual' | 'corporate',
    identityNumber: '',
    companyName: '',
    taxNumber: '',
    taxOffice: '',
    sameAsShipping: true,
    city: '',
    district: '',
    addressLine: '',
  })

  // Prefill the e-mail once the session is known (auth loads after the first render).
  const [prefilledFor, setPrefilledFor] = useState<string | null>(null)
  if (user?.email && prefilledFor !== user.email) {
    setPrefilledFor(user.email)
    if (!form.email) setForm((f) => ({ ...f, email: user.email || '' }))
  }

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
      if (!isValidName(form.firstName)) return 'Ad yalnızca harf içermeli (en az 2 harf)'
      if (!isValidName(form.lastName)) return 'Soyad yalnızca harf içermeli (en az 2 harf)'
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) return 'Geçerli e-posta girin'
      if (!isValidPhone(form.phone)) return 'Geçerli bir telefon numarası girin (örn. 0555 111 22 33)'
      if (form.city.trim().length < 2) return 'Şehir gerekli'
      if (form.addressLine.trim().length < 5) return 'Adres gerekli'
    }
    if (current === 1) {
      if (billing.type === 'individual') {
        if (billing.identityNumber && !isValidTckn(billing.identityNumber)) {
          return 'Geçerli bir TC kimlik no girin (veya boş bırakın)'
        }
      } else {
        if (billing.companyName.trim().length < 2) return 'Firma unvanı gerekli'
        if (!isValidTaxNumber(billing.taxNumber)) return 'Geçerli bir vergi no girin (10 hane)'
        if (billing.taxOffice.trim().length < 2) return 'Vergi dairesi gerekli'
      }
      if (!billing.sameAsShipping) {
        if (billing.city.trim().length < 2) return 'Fatura adresi için şehir gerekli'
        if (billing.addressLine.trim().length < 5) return 'Fatura adresi gerekli'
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
              <Field label="Ad" value={form.firstName} onChange={(v) => setForm({ ...form, firstName: sanitizeName(v) })} />
              <Field label="Soyad" value={form.lastName} onChange={(v) => setForm({ ...form, lastName: sanitizeName(v) })} />
              <Field label="E-posta" value={form.email} onChange={(v) => setForm({ ...form, email: v })} />
              <Field label="Telefon" type="tel" value={form.phone} onChange={(v) => setForm({ ...form, phone: sanitizePhone(v) })} />
              <Field label="Şehir" value={form.city} onChange={(v) => setForm({ ...form, city: v })} />
              <Field label="İlçe" value={form.district} onChange={(v) => setForm({ ...form, district: v })} />
              <div className="sm:col-span-2">
                <Field label="Adres" value={form.addressLine} onChange={(v) => setForm({ ...form, addressLine: v })} />
              </div>
            </div>
          )}

          {step === 1 && (
            <fieldset className="space-y-4 border border-border p-5">
              <legend className="px-2 font-display text-xl text-espresso">Fatura bilgileri</legend>
              <div className="flex gap-6 text-sm text-espresso">
                {(
                  [
                    ['individual', 'Bireysel'],
                    ['corporate', 'Kurumsal'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="billing-type"
                      checked={billing.type === value}
                      onChange={() => setBilling({ ...billing, type: value })}
                    />
                    {label}
                  </label>
                ))}
              </div>

              {billing.type === 'individual' ? (
                <div>
                  <Field
                    label="TC kimlik no (isteğe bağlı)"
                    inputMode="numeric"
                    value={billing.identityNumber}
                    onChange={(v) => setBilling({ ...billing, identityNumber: sanitizeDigits(v, 11) })}
                  />
                  <p className="mt-1 text-xs text-muted">
                    Boş bırakırsanız fatura TC kimlik no olmadan düzenlenir.
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field
                      label="Firma unvanı"
                      value={billing.companyName}
                      onChange={(v) => setBilling({ ...billing, companyName: v })}
                    />
                  </div>
                  <Field
                    label="Vergi no"
                    inputMode="numeric"
                    value={billing.taxNumber}
                    onChange={(v) => setBilling({ ...billing, taxNumber: sanitizeDigits(v, 11) })}
                  />
                  <Field
                    label="Vergi dairesi"
                    value={billing.taxOffice}
                    onChange={(v) => setBilling({ ...billing, taxOffice: v })}
                  />
                </div>
              )}

              <label className="flex items-center gap-2 text-sm text-espresso">
                <input
                  type="checkbox"
                  checked={billing.sameAsShipping}
                  onChange={(e) => setBilling({ ...billing, sameAsShipping: e.target.checked })}
                />
                Fatura adresim teslimat adresiyle aynı
              </label>

              {!billing.sameAsShipping && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Şehir" value={billing.city} onChange={(v) => setBilling({ ...billing, city: v })} />
                  <Field label="İlçe" value={billing.district} onChange={(v) => setBilling({ ...billing, district: v })} />
                  <div className="sm:col-span-2">
                    <Field
                      label="Fatura adresi"
                      value={billing.addressLine}
                      onChange={(v) => setBilling({ ...billing, addressLine: v })}
                    />
                  </div>
                </div>
              )}

              <p className="text-xs text-muted">
                Bu bilgiler yalnızca faturanızı düzenlemek için kullanılır. Faturanız e-posta
                adresinize gönderilir.
              </p>
            </fieldset>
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
              {/* Static SVG logo: next/image does not optimize SVGs, so a plain <img> is intended. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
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
  type = 'text',
  inputMode,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  type?: 'text' | 'tel'
  inputMode?: 'numeric'
}) {
  return (
    <div>
      <Label>{label}</Label>
      <Input
        type={type}
        inputMode={inputMode ?? (type === 'tel' ? 'tel' : undefined)}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}
