import Bottle from './Bottle'
import { deliveryOf, linesOf, money, requiredAge, subtotalOf, type Bag as BagContents } from './products'

// The order total, shown beside the bag and after the order is placed.
export function Summary({ bag }: { bag: BagContents }) {
  const lines = linesOf(bag)
  const subtotal = subtotalOf(bag)
  const delivery = deliveryOf(subtotal)
  const age = requiredAge(bag)
  return (
    <aside className="summary" aria-labelledby="summary-title">
      <h2 id="summary-title">Your order</h2>
      <ul className="summary-lines">
        {lines.map((l) => (
          <li key={l.product.id}>
            <span>{l.product.name}</span>
            <span className="price">{money(l.qty * l.product.cents)}</span>
          </li>
        ))}
      </ul>
      <dl className="totals">
        <div>
          <dt>Subtotal</dt>
          <dd>{money(subtotal)}</dd>
        </div>
        <div>
          <dt>Delivery</dt>
          <dd>{delivery === 0 ? 'Free' : money(delivery)}</dd>
        </div>
        <div className="grand">
          <dt>Total</dt>
          <dd>{money(subtotal + delivery)}</dd>
        </div>
      </dl>
      {age > 0 && <p className="age-note">This order includes an item for people {age} or over. You will confirm your age before it is placed.</p>}
    </aside>
  )
}

// The bag: the items, the total, and the way into the age check.
export default function BagPage({ bag, onCheckout, onRestore }: { bag: BagContents; onCheckout: () => void; onRestore: () => void }) {
  const lines = linesOf(bag)
  const age = requiredAge(bag)

  if (lines.length === 0) {
    return (
      <section className="empty" aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Your bag is empty
        </h1>
        <p className="lede">This is a demo with two sample items.</p>
        <button type="button" className="btn btn-primary" onClick={onRestore}>
          Put the sample items back
        </button>
      </section>
    )
  }

  return (
    <div className="two-col">
      <section aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Your bag
        </h1>
        <ul className="bag-lines">
          {lines.map(({ product: p, qty }) => (
            <li key={p.id} className="bag-line">
              <div className="thumb" style={{ background: p.tint }}>
                <Bottle kind={p.kind} />
              </div>
              <div className="bag-line-body">
                <h2 className="bag-name">
                  {p.name}
                  {p.minAge > 0 && (
                    <span className="cap-inline">
                      <span aria-hidden="true">{p.minAge}+</span>
                      <span className="visually-hidden">, age {p.minAge} or over</span>
                    </span>
                  )}
                </h2>
                <p className="muted">{p.note}</p>
              </div>
              <span className="price">{money(qty * p.cents)}</span>
            </li>
          ))}
        </ul>
      </section>
      <div>
        <Summary bag={bag} />
        <div className="actions">
          <button type="button" className="btn btn-primary btn-wide" onClick={onCheckout}>
            {age > 0 ? 'Checkout and confirm age' : 'Place order'}
          </button>
        </div>
      </div>
    </div>
  )
}
