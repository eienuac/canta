'use client'

import {
  BulkUploadProvider,
  Button,
  useBulkUpload,
  useForm,
  useFormFields,
  useModal,
} from '@payloadcms/ui'
import { useCallback, useRef } from 'react'

const IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/avif,image/gif'

/**
 * Lets the editor pick many photos at once (phone gallery multi-select) for the product's
 * `images` array. Files go through Payload's own bulk-upload drawer, so they use the same
 * direct-to-storage upload path as a normal upload; every saved photo becomes a new row.
 *
 * A dedicated provider keeps this drawer's success handler separate: each upload field in the
 * rows below registers its own handler on the shared provider and would otherwise replace ours.
 */
export function BulkImagesButton() {
  return (
    <BulkUploadProvider drawerSlugPrefix="product-images">
      <BulkImagesPicker />
    </BulkUploadProvider>
  )
}

function BulkImagesPicker() {
  const inputRef = useRef<HTMLInputElement>(null)
  const { addFieldRow } = useForm()
  const rowCount = useFormFields(([fields]) => Number(fields.images?.value ?? 0))
  const { openModal } = useModal()
  const { drawerSlug, setCollectionSlug, setInitialFiles, setMaxFiles, setOnSuccess, setSelectableCollections } =
    useBulkUpload()

  const onFiles = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return
      const startIndex = rowCount
      const noPrimaryYet = startIndex === 0

      setOnSuccess((uploaded) => {
        uploaded.forEach(({ doc }, i) => {
          if (doc?.id == null) return
          addFieldRow({
            path: 'images',
            schemaPath: 'images',
            rowIndex: startIndex + i,
            subFieldState: {
              image: { initialValue: doc.id, value: doc.id, valid: true },
              isPrimary: {
                initialValue: noPrimaryYet && i === 0,
                value: noPrimaryYet && i === 0,
                valid: true,
              },
            },
          })
        })
      })
      setCollectionSlug('media')
      setSelectableCollections(null)
      setMaxFiles(50)
      setInitialFiles(files)
      openModal(drawerSlug)
    },
    [
      addFieldRow,
      drawerSlug,
      openModal,
      rowCount,
      setCollectionSlug,
      setInitialFiles,
      setMaxFiles,
      setOnSuccess,
      setSelectableCollections,
    ],
  )

  return (
    <div style={{ marginBottom: 'var(--base)' }}>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_TYPES}
        multiple
        hidden
        onChange={(e) => {
          // An input's FileList is live: copy it before clearing the input (so the same photos
          // can be picked again), or the drawer would receive an empty list.
          const copy = new DataTransfer()
          for (const file of Array.from(e.target.files ?? [])) copy.items.add(file)
          e.target.value = ''
          onFiles(copy.files)
        }}
      />
      <Button buttonStyle="secondary" size="medium" margin={false} onClick={() => inputRef.current?.click()}>
        + Fotoğrafları toplu seç
      </Button>
      <p style={{ marginTop: 'calc(var(--base) / 2)', color: 'var(--theme-elevation-500)', fontSize: 13 }}>
        Telefonda galeriden birden fazla fotoğrafı işaretleyip tek seferde ekleyebilirsiniz. Açılan
        pencerede “Kaydet” deyince fotoğraflar aşağıdaki listeye eklenir.
      </p>
    </div>
  )
}

export default BulkImagesButton
