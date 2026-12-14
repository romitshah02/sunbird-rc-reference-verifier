// QR reading with the browser's native BarcodeDetector. No library is bundled: where the browser
// has no detector (Firefox, desktop Safari) the QR tab falls back to pasting the QR content.

export interface QrDetector {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue: string }>>
}

export function createDetector(): QrDetector | null {
  const Ctor = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => QrDetector }).BarcodeDetector
  if (!Ctor) return null
  try {
    return new Ctor({ formats: ['qr_code'] })
  } catch {
    return null
  }
}

// First QR code found in an uploaded image, or null.
export async function decodeImage(file: File, detector: QrDetector): Promise<string | null> {
  const bitmap = await createImageBitmap(file)
  try {
    const codes = await detector.detect(bitmap)
    return codes[0]?.rawValue ?? null
  } finally {
    bitmap.close()
  }
}

export const cameraSupported = () => !!navigator.mediaDevices?.getUserMedia
