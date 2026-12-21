import { Suspense, lazy } from 'react'

const BarcodeScannerModal = lazy(() =>
  import('../pos/BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
)

interface BarcodeCaptureModalProps {
  isOpen: boolean
  onClose: () => void
  onBarcodeCaptured: (barcode: string) => void
  title?: string
}

/** Catalog capture uses the same camera, decoder and viewport as the POS. */
export function BarcodeCaptureModal({
  title = 'Escanear Código de Barras',
  ...props
}: BarcodeCaptureModalProps) {
  if (!props.isOpen) return null
  return (
    <Suspense fallback={null}>
      <BarcodeScannerModal {...props} title={title} />
    </Suspense>
  )
}
