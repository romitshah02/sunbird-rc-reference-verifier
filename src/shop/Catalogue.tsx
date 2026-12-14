import Bottle from './Bottle'
import { FREE_DELIVERY_CENTS, PRODUCTS, money, type Product } from './products'

// The shelf. Products with an age limit carry a round cap with the limit; the page says up front
// that the check happens at checkout and what it shares.
export default function Catalogue({ onAdd }: { onAdd: (product: Product) => void }) {
  return (
    <>
      <section className="hero" aria-labelledby="page-title">
        <h1 id="page-title" tabIndex={-1}>
          Bottles worth carrying home.
        </h1>
        <p className="lede">
          Free delivery over {money(FREE_DELIVERY_CENTS)}. Bottles marked 18+ or 21+ need a quick age check at checkout. You share that you are old enough and nothing else:
          we never see your date of birth.
        </p>
      </section>

      <ul className="shelf" aria-label="Products">
        {PRODUCTS.map((p) => (
          <li key={p.id} className="item">
            <div className="item-art" style={{ background: p.tint }}>
              <Bottle kind={p.kind} />
              {p.minAge > 0 && (
                <span className="cap">
                  <span aria-hidden="true">{p.minAge}+</span>
                  <span className="visually-hidden">Age {p.minAge} or over</span>
                </span>
              )}
            </div>
            <h2 className="item-name">{p.name}</h2>
            <p className="item-note">{p.note}</p>
            <div className="item-foot">
              <span className="price">{money(p.cents)}</span>
              <button type="button" className="btn btn-primary" onClick={() => onAdd(p)}>
                Add to bag<span className="visually-hidden">: {p.name}</span>
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
