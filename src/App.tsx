import { useEffect, useRef, useState } from 'react'
import ArcadeApp from './arcade/ArcadeApp'
import arcadeCss from './arcade/arcade.css?inline'
import CounterApp from './counter/CounterApp'
import counterCss from './counter/counter.css?inline'
import type { View } from './Flow'
import ShopApp from './shop/ShopApp'
import shopCss from './shop/shop.css?inline'

const VIEWS: { id: View; label: string }[] = [
  { id: 'ecommerce', label: 'E-commerce' },
  { id: 'retail', label: 'Retail Shop' },
  { id: 'service', label: 'Age Verification Service' },
]

// One top bar, one use case at a time. E-commerce (the online checkout) opens first. Each view has
// its own look, so its stylesheet is mounted only while the view is open; nothing is kept when you
// switch, and a reload starts at the E-commerce bag again.
export default function App() {
  const [view, setView] = useState<View>('ecommerce')
  const first = useRef(true)

  // A new view begins at the top with its heading focused, so the change is announced.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    window.scrollTo(0, 0)
    document.getElementById('page-title')?.focus()
  }, [view])

  return (
    <div className="uc">
      <header className="uc-bar">
        <nav aria-label="Use cases">
          <ul>
            {VIEWS.map((v) => (
              <li key={v.id}>
                <button type="button" aria-current={view === v.id ? 'page' : undefined} onClick={() => setView(v.id)}>
                  {v.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      {view === 'ecommerce' && (
        <>
          <style>{shopCss}</style>
          <ShopApp />
        </>
      )}
      {view === 'retail' && (
        <>
          <style>{counterCss}</style>
          <CounterApp />
        </>
      )}
      {view === 'service' && (
        <>
          <style>{arcadeCss}</style>
          <ArcadeApp />
        </>
      )}
    </div>
  )
}
