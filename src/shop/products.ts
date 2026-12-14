// The demo shop's stock and the arithmetic of a bag. Prices are in cents. Nothing here is stored.

export type Kind = 'retail' | 'spirit' | 'beer' | 'glass' | 'food'

export interface Product {
  id: string
  name: string
  note: string
  cents: number
  // 0 = no age limit.
  minAge: 0 | 18 | 21
  kind: Kind
  // Flat background of the product tile.
  tint: string
}

// Two sample items: one with an age limit, one without.
export const PRODUCTS: readonly Product[] = [
  { id: 'gin', name: 'Coastal dry gin', note: 'Juniper, sea salt and lemon peel.', cents: 3900, minAge: 21, kind: 'spirit', tint: '#F4CDC5' },
  { id: 'glasses', name: 'Tasting glasses, set of four', note: 'Thin rim, sturdy base, dishwasher safe.', cents: 2800, minAge: 0, kind: 'glass', tint: '#B9E6D0' },
]

export type Bag = Readonly<Record<string, number>>

export const SAMPLE_BAG: Bag = { gin: 1, glasses: 1 }

export interface Line {
  product: Product
  qty: number
}

export const FREE_DELIVERY_CENTS = 6000
export const DELIVERY_CENTS = 600

export const linesOf = (bag: Bag): Line[] => PRODUCTS.flatMap((product) => ((bag[product.id] ?? 0) > 0 ? [{ product, qty: bag[product.id] }] : []))
export const countOf = (bag: Bag): number => linesOf(bag).reduce((n, l) => n + l.qty, 0)
export const subtotalOf = (bag: Bag): number => linesOf(bag).reduce((sum, l) => sum + l.qty * l.product.cents, 0)
export const deliveryOf = (subtotal: number): number => (subtotal === 0 || subtotal >= FREE_DELIVERY_CENTS ? 0 : DELIVERY_CENTS)
// The highest age limit in the bag; 0 when nothing in it is age-restricted.
export const requiredAge = (bag: Bag): number => linesOf(bag).reduce((max, l) => Math.max(max, l.product.minAge), 0)

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
export const money = (cents: number): string => usd.format(cents / 100)
