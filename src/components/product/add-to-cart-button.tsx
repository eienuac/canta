'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button, type ButtonProps } from '@/components/ui/button'
import { useCart } from '@/hooks/use-cart'

export function AddToCartButton({
  productId,
  sku,
  variantId,
  color,
  missingChoice,
  quantity = 1,
  disabled,
  className,
  size = 'default',
  variant,
  label = 'Sepete Ekle',
  onAdded,
}: {
  productId: string
  sku: string
  variantId?: string
  /** Colour picked from the product's colour list. */
  color?: string | null
  /** When set, a required choice (e.g. colour) is missing: show this instead of adding. */
  missingChoice?: string | null
  quantity?: number
  disabled?: boolean
  className?: string
  size?: ButtonProps['size']
  variant?: ButtonProps['variant']
  label?: string
  /** Runs after a successful add (e.g. "Hemen Al" goes on to checkout). */
  onAdded?: () => void
}) {
  const { addItem } = useCart()
  const [loading, setLoading] = useState(false)

  async function onClick() {
    if (disabled || loading) return
    if (missingChoice) {
      toast.error(missingChoice)
      return
    }
    setLoading(true)
    try {
      await addItem({ productId, sku, variantId, color, quantity })
      if (onAdded) onAdded()
      else toast.success('Ürün sepete eklendi')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sepete eklenemedi')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      className={className}
      disabled={disabled || loading}
      onClick={onClick}
    >
      {loading ? 'Ekleniyor…' : label}
    </Button>
  )
}
