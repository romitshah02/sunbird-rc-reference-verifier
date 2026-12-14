import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import type { VerifyResult } from '../../server/src/types'
import { resolveQr, verifyCredential } from '../api'
import { isAbort, toFlowError, type FlowError } from '../errors'
import { useI18n } from '../i18n/i18n'
import { classifyQr } from '../qrPayload'
import { cameraSupported, createDetector, decodeImage } from '../qrScan'

// Reads the QR code the customer's wallet shows (camera, or a photo of it) and has the age check
// service verify the credential in it. Only the finished result goes up; the credential itself is
// never kept. What the QR holds decides what happens: a credential is verified, a web link is
// fetched first (when the verifier allows it), a wallet request link is explained and refused.
export default function Scanner({ qrUrlEnabled, onResult }: { qrUrlEnabled: boolean; onResult: (result: VerifyResult) => void }) {
  const { errorText } = useI18n()
  const detector = useMemo(() => createDetector(), [])
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<FlowError | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const ctrl = useRef<AbortController | null>(null)

  useEffect(() => () => ctrl.current?.abort(), [])

  const check = async (raw: string) => {
    const payload = classifyQr(raw)
    setNotice(null)
    setError(null)
    if (payload.kind === 'walletLink') return setNotice('That QR code is a wallet request, not an age proof. Ask the customer to show the QR code that holds their age proof.')
    if (payload.kind === 'url' && !qrUrlEnabled) return setNotice('That QR code holds a web link, and this counter is not set up to follow links.')
    ctrl.current?.abort()
    const mine = new AbortController()
    ctrl.current = mine
    setBusy(true)
    try {
      const text = payload.kind === 'url' ? await resolveQr(payload.url, mine.signal) : payload.text
      const result = await verifyCredential(text, mine.signal)
      if (!mine.signal.aborted) onResult(result)
    } catch (err) {
      if (!isAbort(err) && !mine.signal.aborted) setError(toFlowError(err))
    } finally {
      if (!mine.signal.aborted) setBusy(false)
    }
  }

  // The camera loop outlives a render, so it calls the latest handler through a ref.
  const checkRef = useRef(check)
  useEffect(() => {
    checkRef.current = check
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
              void checkRef.current(codes[0].rawValue)
            }
          } catch {
            // a frame that cannot be decoded is just skipped
          }
        }, 300)
      } catch {
        setScanning(false)
        setNotice('The camera is not available. Upload a photo of the QR code instead.')
      }
    })().catch(() => undefined)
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
    if (raw) void check(raw)
    else setNotice('No QR code was found in that photo. Try again, closer and in better light.')
  }

  if (!detector) return <p className="notice">This browser cannot read QR codes. Open the counter in Chrome or Edge, or on a phone.</p>

  return (
    <div className="scanner">
      {cameraSupported() && (
        <button type="button" className="btn btn-amber btn-wide" onClick={() => setScanning((s) => !s)} disabled={busy}>
          {scanning ? 'Stop camera' : 'Scan with camera'}
        </button>
      )}
      {scanning && <video ref={videoRef} className="camera" muted playsInline aria-label="Camera view. Hold the customer’s QR code in front of it." />}
      <input id="qr-photo" className="visually-hidden" type="file" accept="image/*" onChange={onImage} disabled={busy} />
      <label htmlFor="qr-photo" className="btn btn-quiet btn-wide">
        Upload a photo of the QR code
      </label>
      <div aria-live="polite">
        {busy && <p className="status">Checking with the age check service…</p>}
        {notice && <p className="notice">{notice}</p>}
        {error && (
          <p className="notice notice-bad" role="alert">
            {errorText(error)}
          </p>
        )}
      </div>
    </div>
  )
}
