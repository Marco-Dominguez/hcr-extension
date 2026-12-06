/* Caso en línea: Swift: propiedades calculadas */
import { analyze } from '../../analyzer';
import { check, expectEdge, expectNoEdge } from '../expect';

export const title = 'Swift: propiedades calculadas como funciones';

export function run() {
  const g = analyze([
    {
      path: 'Cart.swift',
      text: `struct Cart {
    var items: [Double] = []
    var count: Int = 0 {
        didSet { log() }
    }
    var subtotal: Double {
        return items.reduce(0, +)
    }
    var total: Double {
        get { subtotal * 1.16 }
    }
    func log() {}
}
class Checkout {
    let cart: Cart
    init(cart: Cart) { self.cart = cart }
    func pay() -> Double { return cart.total }
}
`,
    },
  ]);
  check(g.nodes.some((n) => n.label === 'Cart.subtotal' && n.kind === 'method'), 'Cart.subtotal es un bloque');
  check(!g.nodes.some((n) => n.label === 'Cart.count'), 'count (con didSet) no es un bloque');
  expectEdge(g, 'Cart.total', 'Cart.subtotal', 'call');
  expectEdge(g, 'Checkout.pay', 'Cart.total', 'call');
  expectNoEdge(g, 'Checkout.pay', 'Cart.subtotal', 'call');
}
