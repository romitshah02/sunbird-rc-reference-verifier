import type { ReactNode } from 'react'
import type { Kind } from './products'

// Flat product drawings. Decorative: the product name always sits next to them.
const SHAPES: Record<Kind, ReactNode> = {
  retail: (
    <>
      <path d="M54 8h12v36c0 9 24 17 24 42v62a8 8 0 0 1-8 8H38a8 8 0 0 1-8-8V86c0-25 24-33 24-42z" />
      <rect x="40" y="100" width="40" height="34" rx="3" className="bottle-label" />
    </>
  ),
  spirit: (
    <>
      <rect x="47" y="6" width="26" height="14" rx="3" />
      <path d="M51 20h18v18c0 6 24 10 24 28v80a10 10 0 0 1-10 10H37a10 10 0 0 1-10-10V66c0-18 24-22 24-28z" />
      <rect x="36" y="82" width="48" height="46" rx="3" className="bottle-label" />
    </>
  ),
  beer: (
    <>
      <rect x="32" y="18" width="56" height="130" rx="9" />
      <rect x="32" y="62" width="56" height="48" className="bottle-label" />
    </>
  ),
  glass: (
    <>
      <path d="M20 40h38l-6 100a6 6 0 0 1-6 6H32a6 6 0 0 1-6-6z" />
      <path d="M62 40h38l-6 100a6 6 0 0 1-6 6H74a6 6 0 0 1-6-6z" className="bottle-label" />
    </>
  ),
  food: (
    <>
      <rect x="14" y="56" width="92" height="20" rx="4" />
      <rect x="20" y="76" width="80" height="68" rx="4" />
      <rect x="54" y="56" width="12" height="88" className="bottle-label" />
    </>
  ),
}

export default function Bottle({ kind }: { kind: Kind }) {
  return (
    <svg className="bottle" viewBox="0 0 120 160" aria-hidden="true" focusable="false">
      {SHAPES[kind]}
    </svg>
  )
}
