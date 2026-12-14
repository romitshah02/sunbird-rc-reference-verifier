import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { resolveQr, verifyCredential } from './api'
import { useI18n } from './i18n/i18n'
import { classifyQr } from './qrPayload'
import { cameraSupported, createDetector, decodeImage } from './qrScan'
import StatusRegion from './StatusRegion'
import { useAsyncResult } from './useAsyncResult'

type Notice = 'walletLink' | 'urlDisabled' | 'notFound' | 'cameraError'
const NOTICE_KEY = {
  walletLink: 'qr.walletLink',
  urlDisabled: 'qr.urlDisabled',
  notFound: 'qr.notFound',
  cameraError: 'qr.cameraError',
} as const

// Mode 2: the QR is decoded in the browser (native BarcodeDetector, camera or uploaded image).
// What it holds decides what happens next:
//  - a credential (VC, JWT, SD-JWT) -> /api/verify
//  - an https link                  -> /api/resolve-qr (SSRF-guarded fetch) -> /api/verify
//  - an openid4vp:// wallet link    -> explained, not verifiable here
export default function QrTab({ qrUrlEnabled, ageThreshold }: { qrUrlEnabled: boolean; ageThreshold: number }) {
  const { t } = useI18n()
  const { state, run, reset } = useAsyncResult()
  const detector = useMemo(() => createDetector(), [])
  const [notice, setNotice] = useState<Notice | null>(null)
  const [resolving, setResolving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)

  const handle = (raw: string) => {
    const payload = classifyQr(raw)
    setNotice(null)
    if (payload.kind === 'walletLink') {
      reset()
      return setNotice('walletLink')
    }
    if (payload.kind === 'url') {
      if (!qrUrlEnabled) {
        reset()
        return setNotice('urlDisabled')
      }
      return void run(async (signal) => {
        setResolving(true)
        try {
          const text = await resolveQr(payload.url, signal)
          setResolving(false)
          return await verifyCredential(text, signal)
        } finally {
          setResolving(false)
        }
      })
    }
    void run((signal) => verifyCredential(payload.text, signal))
  }

  // The camera loop outlives a render, so it calls the latest handler through a ref.
  const handleRef = useRef(handle)
  useEffect(() => {
    handleRef.current = handle
  })

  useEffect(() => {
    if (!scanning || !detector) return
    let stream: MediaStream | undefined
    let timer: number | undefined
    let stopped = false
    ;(async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (stopped) return stream.getTracks().forEach((track) => track.stop())
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        await video.play()
        timer = window.setInterval(async () => {
          try {
            const codes = await detector.detect(video)
            if (codes[0]) {
              setScanning(false)
              handleRef.current(codes[0].rawValue)
            }
          } catch {
            // a frame that cannot be decoded is just skipped
          }
        }, 300)
      } catch {
        setScanning(false)
        setNotice('cameraError')
      }
    })().catch(() => undefined) // errors are handled inside; this only marks the promise as handled
    return () => {
      stopped = true
      window.clearInterval(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [scanning, detector])

  const onImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !detector) return
    let raw: string | null = null
    try {
      raw = await decodeImage(file, detector)
    } catch {
      // not an image the browser can open
    }
    if (raw) handle(raw)
    else {
      reset()
      setNotice('notFound')
    }
  }

  return (
    <div className="panel">
      <p className="muted">{t('qr.hint')}</p>

      {detector ? (
        <>
          {cameraSupported() && (
            <div className="row">
              <button type="button" className="button" onClick={() => setScanning((s) => !s)}>
                {scanning ? t('qr.stopCamera') : t('qr.camera')}
              </button>
            </div>
          )}
          {scanning && <video ref={videoRef} className="camera" muted playsInline />}
          <label htmlFor="qr-image">{t('qr.upload')}</label>
          <input id="qr-image" type="file" accept="image/*" onChange={onImage} />
        </>
      ) : (
        <p className="notice">{t('qr.noDetector')}</p>
      )}

      <StatusRegion state={state} busyText={resolving ? t('qr.resolving') : undefined} ageThreshold={ageThreshold}>
        {notice && <p className="notice">{t(NOTICE_KEY[notice])}</p>}
      </StatusRegion>
    </div>
  )
}
