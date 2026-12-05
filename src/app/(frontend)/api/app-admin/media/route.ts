import { NextResponse } from 'next/server'
import { requireAppAdmin } from '@/lib/admin'
import { PublicError, publicErrorMessage } from '@/lib/errors'
import { uploadProductImage } from '@/services/products/admin-edit'

/** Storefront admin editor: upload one photo into the Media library. */
export async function POST(request: Request) {
  const admin = await requireAppAdmin()
  if (!admin) return NextResponse.json({ error: 'Bu işlem için yetkiniz yok.' }, { status: 403 })

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Fotoğraf bulunamadı' }, { status: 400 })
  }

  try {
    return NextResponse.json(await uploadProductImage(file))
  } catch (error) {
    if (!(error instanceof PublicError)) {
      console.error('[app-admin/media] upload failed:', error instanceof Error ? error.message : 'unknown')
    }
    return NextResponse.json(
      { error: publicErrorMessage(error, 'Fotoğraf yüklenemedi') },
      { status: error instanceof PublicError ? 400 : 500 },
    )
  }
}
