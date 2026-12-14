import { useEffect, useRef, useState } from 'react'
import ArcadeApp from './arcade/ArcadeApp'
import arcadeCss from './arcade/arcade.css?inline'
import CounterApp from './counter/CounterApp'
import counterCss from './counter/counter.css?inline'
import Intro, { type View } from './Intro'
import ShopApp from './shop/ShopApp'
import shopCss from './shop/shop.css?inline'

const VIEWS: { id: View; label: string }[] = [
  { id: 'ecommerce', label: 'E-commerce' },
  { id: 'retail', label: 'Retail Shop' },
  { id: 'service', label: 'Age Verification Service' },
]

// One top bar, one use case at a time. E-commerce (the online checkout) opens first. Each use case
// starts with a page that shows its flow and a Start button. Each view has its own look, so its
// stylesheet is mounted only while the view is open; nothing is kept when you switch (the intro
// comes back too), and a reload starts at the E-commerce intro again.
export default function App() {
  const [view, setView] = useState<View>('ecommerce')
  const [started, setStarted] = useState(false)
  const first = useRef(true)

  const choose = (next: View) => {
    setView(next)
    setStarted(false)
  }

  // A new view, or Start, begins at the top with its heading focused, so the change is announced.
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    window.scrollTo(0, 0)
    document.getElementById('page-title')?.focus()
  }, [view, started])

  return (
    <div className="uc">
      <header className="uc-bar">
        <nav aria-label="Use cases">
          <ul>
            {VIEWS.map((v) => (
              <li key={v.id}>
                <button type="button" aria-current={view === v.id ? 'page' : undefined} onClick={() => choose(v.id)}>
                  {v.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      {!started && <Intro view={view} onStart={() => setStarted(true)} />}
      {started && view === 'ecommerce' && (
        <>
          <style>{shopCss}</style>
          <ShopApp />
        </>
      )}
      {started && view === 'retail' && (
        <>
          <style>{counterCss}</style>
          <CounterApp />
        </>
      )}
      {started && view === 'service' && (
        <>
          <style>{arcadeCss}</style>
          <ArcadeApp />
        </>
      )}
    </div>
  )
}
