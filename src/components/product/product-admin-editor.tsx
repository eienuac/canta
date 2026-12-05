'use client'

import Image from 'next/image'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, Check, ImagePlus, Loader2, Plus, Star, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/hooks/use-auth'
import { Button } from '@/components/ui/button'
import { Input, Label } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { buildPalette, sameColorName } from '@/lib/colors'

type EditorImage = { mediaId: number; url: string | null; isPrimary: boolean }
type EditorColor = { name: string; hex: string }
// Numbers are kept as the typed text so a field can be cleared while editing.
type EditorVariant = { id: string; label: string; price: string; stock: string }
type Flags = { isActive: boolean; isFeatured: boolean; isNew: boolean; isBestSeller: boolean }
type EditorState = {
  images: EditorImage[]
  colors: EditorColor[]
  /** Colours to pick from (presets + colours used on any product). */
  palette: EditorColor[]
  price: string
  compareAtPrice: string
  stock: string
  flags: Flags
  variants: EditorVariant[]
}
type ApiState = {
  images: EditorImage[]
  colors: EditorColor[]
  palette?: EditorColor[]
  price: number
  compareAtPrice: number | null
  stock: number
  flags: Flags
  variants: Array<{ id: string; label: string; price: number | null; stock: number }>
}

const FLAG_OPTIONS: Array<{ key: keyof Flags; label: string; hint?: string }> = [
  { key: 'isActive', label: 'Satışta', hint: 'Kapatırsanız ürün sitede görünmez.' },
  { key: 'isFeatured', label: 'Öne çıkan' },
  { key: 'isNew', label: 'Yeni gelen' },
  { key: 'isBestSeller', label: 'Çok satan' },
]

function fromApi(data: ApiState): EditorState {
  const palette = buildPalette(data.palette ?? [], data.colors)
  return {
    images: data.images,
    // A colour saved without a code takes the palette's (e.g. "Siyah" → #1f1f1f).
    colors: data.colors.map((c) => ({
      name: c.name,
      hex: c.hex || palette.find((p) => sameColorName(p.name, c.name))?.hex || '',
    })),
    palette,
    flags: data.flags,
    price: String(data.price ?? ''),
    compareAtPrice: data.compareAtPrice == null ? '' : String(data.compareAtPrice),
    stock: String(data.stock ?? 0),
    variants: data.variants.map((v) => ({
      id: v.id,
      label: v.label,
      price: v.price == null ? '' : String(v.price),
      stock: String(v.stock),
    })),
  }
}

/** "1.250,50" / "1250.5" → 1250.5; empty → null; anything else → NaN. */
function parseAmount(text: string): number | null {
  const t = text.trim().replace(/\s/g, '')
  if (!t) return null
  const normalized = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t
  const n = Number(normalized)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

function parseCount(text: string): number {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return NaN
  return Number(t)
}

const MAX_SIDE = 2000
const UPLOAD_LIMIT = 4 * 1024 * 1024

/** Phone photos are often 5–12 MB; shrink before upload so they fit the server's body limit. */
async function shrinkImage(file: File): Promise<File> {
  if (file.type === 'image/gif') return file
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.86),
    )
    if (!blob) return file
    if (blob.size >= file.size && file.size <= UPLOAD_LIMIT) return file
    const base = file.name.replace(/\.[^.]+$/, '') || 'urun-fotografi'
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg' })
  } catch {
    return file
  }
}

async function readError(res: Response, fallback: string) {
  const data = (await res.json().catch(() => null)) as { error?: string } | null
  return data?.error || fallback
}

/**
 * Shown only to admins on the storefront product page: a "+" button on the photos that opens a
 * panel to edit price and stock, add/remove/reorder photos, pick the cover photo and edit colors.
 */
export function ProductAdminEditor({ productId }: { productId: string }) {
  const { user } = useAuth()
  // Id of the signed-in user the server confirmed as admin; null for everyone else.
  const [adminUserId, setAdminUserId] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const userId = user?.id ?? null

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    fetch('/api/account/admin-status')
      .then((r) => r.json())
      .then((data: { isAdmin?: boolean }) => {
        if (!cancelled) setAdminUserId(data.isAdmin ? userId : null)
      })
      .catch(() => {
        if (!cancelled) setAdminUserId(null)
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  if (!userId || adminUserId !== userId) return null

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="absolute right-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-espresso text-ivory shadow-lg transition hover:bg-brown-deep"
        aria-label="Fotoğraf ve renk düzenle"
        title="Fotoğraf ve renk düzenle"
      >
        <Plus className="h-5 w-5" />
      </button>
      {open && <EditorPanel productId={productId} onClose={() => setOpen(false)} />}
    </>
  )
}

function EditorPanel({ productId, onClose }: { productId: string; onClose: () => void }) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<EditorState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [uploading, setUploading] = useState(0)
  const [saving, setSaving] = useState(false)
  const [newColorName, setNewColorName] = useState('')
  const [newColorHex, setNewColorHex] = useState('#6b4a35')

  useEffect(() => {
    let cancelled = false
    fetch(`/api/app-admin/products/${encodeURIComponent(productId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(await readError(res, 'Ürün bilgisi alınamadı'))
        return res.json() as Promise<ApiState>
      })
      .then((data) => {
        if (!cancelled) setState(fromApi(data))
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Ürün bilgisi alınamadı')
      })
    return () => {
      cancelled = true
    }
  }, [productId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [onClose])

  const uploadFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return
    setUploading((n) => n + files.length)
    let failed = 0
    for (const original of files) {
      try {
        const file = await shrinkImage(original)
        const body = new FormData()
        body.append('file', file)
        const res = await fetch('/api/app-admin/media', { method: 'POST', body })
        if (!res.ok) throw new Error(await readError(res, 'Yüklenemedi'))
        const media = (await res.json()) as { id: number; url: string }
        setState((s) =>
          s
            ? {
                ...s,
                images: [
                  ...s.images,
                  { mediaId: media.id, url: media.url, isPrimary: s.images.length === 0 },
                ],
              }
            : s,
        )
      } catch {
        failed += 1
      } finally {
        setUploading((n) => n - 1)
      }
    }
    if (failed > 0) toast.error(`${failed} fotoğraf yüklenemedi`)
  }, [])

  function updateImages(fn: (images: EditorImage[]) => EditorImage[]) {
    setState((s) => (s ? { ...s, images: fn(s.images) } : s))
  }

  function move(index: number, delta: number) {
    updateImages((images) => {
      const target = index + delta
      if (target < 0 || target >= images.length) return images
      const next = [...images]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  function makePrimary(index: number) {
    updateImages((images) => images.map((img, i) => ({ ...img, isPrimary: i === index })))
  }

  function removeImage(index: number) {
    updateImages((images) => images.filter((_, i) => i !== index))
  }

  /** Ticks a palette colour on or off for this product. */
  function toggleColor(color: EditorColor) {
    setState((s) => {
      if (!s) return s
      const on = s.colors.some((c) => sameColorName(c.name, color.name))
      return {
        ...s,
        colors: on ? s.colors.filter((c) => !sameColorName(c.name, color.name)) : [...s.colors, color],
      }
    })
  }

  /** Adds a new colour (name + picked code) to the palette and ticks it. */
  function addColor() {
    const name = newColorName.trim()
    if (!name) {
      toast.error('Renk adı yazın')
      return
    }
    setState((s) => {
      if (!s) return s
      const color = { name, hex: newColorHex }
      const inPalette = s.palette.some((c) => sameColorName(c.name, name))
      const picked = s.colors.some((c) => sameColorName(c.name, name))
      return {
        ...s,
        palette: inPalette
          ? s.palette.map((c) => (sameColorName(c.name, name) ? { ...c, hex: newColorHex } : c))
          : [...s.palette, color],
        colors: picked
          ? s.colors.map((c) => (sameColorName(c.name, name) ? { ...c, hex: newColorHex } : c))
          : [...s.colors, color],
      }
    })
    setNewColorName('')
  }

  function setField(field: 'price' | 'compareAtPrice' | 'stock', value: string) {
    setState((s) => (s ? { ...s, [field]: value } : s))
  }

  function toggleFlag(key: keyof Flags) {
    setState((s) => (s ? { ...s, flags: { ...s.flags, [key]: !s.flags[key] } } : s))
  }

  function setVariantField(index: number, field: 'price' | 'stock', value: string) {
    setState((s) =>
      s
        ? { ...s, variants: s.variants.map((v, i) => (i === index ? { ...v, [field]: value } : v)) }
        : s,
    )
  }

  async function save() {
    if (!state) return
    if (state.images.length === 0) {
      toast.error('En az bir fotoğraf olmalı')
      return
    }
    const price = parseAmount(state.price)
    if (price == null || Number.isNaN(price)) {
      toast.error('Geçerli bir fiyat yazın')
      return
    }
    const compareAtPrice = parseAmount(state.compareAtPrice)
    if (Number.isNaN(compareAtPrice)) {
      toast.error('İndirim öncesi fiyat geçersiz')
      return
    }
    const stock = parseCount(state.stock)
    if (Number.isNaN(stock)) {
      toast.error('Stok tam sayı olmalı')
      return
    }
    const variants = state.variants.map((v) => ({
      id: v.id,
      price: parseAmount(v.price),
      stock: parseCount(v.stock),
    }))
    const badVariant = variants.findIndex((v) => Number.isNaN(v.price) || Number.isNaN(v.stock))
    if (badVariant >= 0) {
      toast.error(`${state.variants[badVariant].label}: fiyat veya stok geçersiz`)
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/app-admin/products/${encodeURIComponent(productId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: state.images.map(({ mediaId, isPrimary }) => ({ mediaId, isPrimary })),
          colors: state.colors,
          price,
          compareAtPrice,
          stock,
          flags: state.flags,
          variants,
        }),
      })
      if (!res.ok) throw new Error(await readError(res, 'Kaydedilemedi'))
      onClose()
      if (state.flags.isActive) {
        toast.success('Ürün güncellendi')
        router.refresh()
      } else {
        // A product taken off sale has no storefront page any more.
        toast.success('Ürün satıştan kaldırıldı. CMS’ten tekrar açabilirsiniz.')
        router.push('/products')
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kaydedilemedi')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/40" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ürünü düzenle"
        className="flex h-full w-full max-w-lg flex-col bg-ivory shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="font-display text-2xl text-espresso">Ürünü düzenle</h2>
          <button type="button" onClick={onClose} aria-label="Kapat" className="p-2 text-muted hover:text-espresso">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-8 overflow-y-auto px-5 py-6">
          {loadError && <p className="text-sm text-danger">{loadError}</p>}
          {!state && !loadError && (
            <div className="flex justify-center py-10 text-muted">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          )}

          {state && (
            <>
              <section>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="admin-price">Fiyat (₺)</Label>
                    <Input
                      id="admin-price"
                      inputMode="decimal"
                      value={state.price}
                      onChange={(e) => setField('price', e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="admin-compare">İndirim öncesi (₺)</Label>
                    <Input
                      id="admin-compare"
                      inputMode="decimal"
                      placeholder="Boş = indirim yok"
                      value={state.compareAtPrice}
                      onChange={(e) => setField('compareAtPrice', e.target.value)}
                    />
                  </div>
                </div>
                {state.variants.length === 0 ? (
                  <div className="mt-3 w-1/2 pr-1.5">
                    <Label htmlFor="admin-stock">Stok adedi</Label>
                    <Input
                      id="admin-stock"
                      inputMode="numeric"
                      value={state.stock}
                      onChange={(e) => setField('stock', e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="mt-4">
                    <Label>Varyantlar</Label>
                    <p className="mb-2 text-xs text-muted">
                      Bu üründe her varyantın kendi stoğu geçerli. Fiyat boşsa ürün fiyatı kullanılır.
                    </p>
                    <div className="space-y-2">
                      {state.variants.map((v, i) => (
                        <div key={v.id} className="grid grid-cols-[1fr_6rem_5rem] items-center gap-2">
                          <span className="truncate text-sm text-espresso">{v.label}</span>
                          <Input
                            inputMode="decimal"
                            placeholder="Fiyat"
                            aria-label={`${v.label} fiyatı`}
                            value={v.price}
                            onChange={(e) => setVariantField(i, 'price', e.target.value)}
                          />
                          <Input
                            inputMode="numeric"
                            placeholder="Stok"
                            aria-label={`${v.label} stoğu`}
                            value={v.stock}
                            onChange={(e) => setVariantField(i, 'stock', e.target.value)}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>

              <section>
                <Label>İşaretler</Label>
                <div className="grid grid-cols-2 gap-2">
                  {FLAG_OPTIONS.map((opt) => (
                    <label
                      key={opt.key}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 border px-3 py-2.5 text-sm text-espresso',
                        state.flags[opt.key] ? 'border-espresso bg-sand/50' : 'border-border',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={state.flags[opt.key]}
                        onChange={() => toggleFlag(opt.key)}
                        className="h-4 w-4 accent-espresso"
                      />
                      {opt.label}
                    </label>
                  ))}
                </div>
                {!state.flags.isActive && (
                  <p className="mt-2 text-xs text-danger">{FLAG_OPTIONS[0].hint}</p>
                )}
              </section>

              <section>
                <Label>Fotoğraflar</Label>
                <p className="mb-3 text-xs text-muted">
                  Yıldız kapak fotoğrafını seçer. Oklarla sıralayabilirsiniz.
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {state.images.map((img, i) => (
                    <div
                      key={`${img.mediaId}-${i}`}
                      className={cn(
                        'relative aspect-square overflow-hidden border bg-sand',
                        img.isPrimary ? 'border-espresso' : 'border-border',
                      )}
                    >
                      {img.url ? (
                        <Image src={img.url} alt="" fill unoptimized sizes="160px" className="object-cover" />
                      ) : (
                        <span className="flex h-full items-center justify-center pb-6 text-xs text-muted">
                          Görsel yok
                        </span>
                      )}
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-ink/55 px-1 py-1 text-ivory">
                        <button
                          type="button"
                          onClick={() => move(i, -1)}
                          disabled={i === 0}
                          className="p-1 disabled:opacity-30"
                          aria-label="Sola taşı"
                        >
                          <ArrowLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => makePrimary(i)}
                          className="p-1"
                          aria-label="Kapak fotoğrafı yap"
                        >
                          <Star className={cn('h-4 w-4', img.isPrimary && 'fill-current')} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeImage(i)}
                          className="p-1"
                          aria-label="Fotoğrafı kaldır"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => move(i, 1)}
                          disabled={i === state.images.length - 1}
                          className="p-1 disabled:opacity-30"
                          aria-label="Sağa taşı"
                        >
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {Array.from({ length: uploading }).map((_, i) => (
                    <div
                      key={`uploading-${i}`}
                      className="flex aspect-square items-center justify-center border border-dashed border-border text-muted"
                    >
                      <Loader2 className="h-5 w-5 animate-spin" />
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="flex aspect-square flex-col items-center justify-center gap-1 border border-dashed border-espresso/40 text-xs text-espresso hover:bg-sand/60"
                  >
                    <ImagePlus className="h-6 w-6" />
                    Fotoğraf ekle
                  </button>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    e.target.value = ''
                    void uploadFiles(files)
                  }}
                />
              </section>

              <section>
                <Label>Renkler</Label>
                <p className="mb-3 text-xs text-muted">
                  Ürünün renklerini işaretleyin ({state.colors.length} seçili). Müşteri ürün sayfasında
                  bu renklerden seçer.
                </p>
                <ul className="mb-4 flex flex-wrap gap-2">
                  {state.palette.map((c) => {
                    const on = state.colors.some((x) => sameColorName(x.name, c.name))
                    return (
                      <li key={c.name}>
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={on}
                          onClick={() => toggleColor(c)}
                          className={`flex items-center gap-2 border py-1.5 pl-2 pr-3 text-sm transition ${
                            on ? 'border-espresso bg-espresso text-ivory' : 'border-border text-espresso hover:border-espresso'
                          }`}
                        >
                          <span
                            className="flex h-4 w-4 items-center justify-center rounded-full border border-black/15"
                            style={{ backgroundColor: c.hex || 'transparent' }}
                            aria-hidden
                          >
                            {on && <Check className="h-3 w-3 text-white mix-blend-difference" strokeWidth={3} />}
                          </span>
                          {c.name}
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <p className="mb-2 text-xs text-muted">Listede olmayan bir renk mi? Paletten seçip ekleyin:</p>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={newColorHex}
                    onChange={(e) => setNewColorHex(e.target.value)}
                    className="h-11 w-12 shrink-0 cursor-pointer border border-border bg-ivory p-1"
                    aria-label="Renk seç"
                  />
                  <Input
                    value={newColorName}
                    onChange={(e) => setNewColorName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        addColor()
                      }
                    }}
                    placeholder="Renk adı (örn. Petrol yeşili)"
                    maxLength={60}
                  />
                  <Button type="button" variant="secondary" onClick={addColor}>
                    Ekle
                  </Button>
                </div>
              </section>
            </>
          )}
        </div>

        <div className="flex gap-3 border-t border-border px-5 py-4">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose}>
            Vazgeç
          </Button>
          <Button
            type="button"
            className="flex-1"
            onClick={save}
            disabled={!state || saving || uploading > 0}
          >
            {saving ? 'Kaydediliyor…' : uploading > 0 ? 'Yükleniyor…' : 'Kaydet'}
          </Button>
        </div>
      </div>
    </div>
  )
}
