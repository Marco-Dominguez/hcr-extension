/* Caso en línea: Dart: getters y setters */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Dart: getters, setters y setState';

export function run() {
  const g = analyze([
    {
      path: 'c.dart',
      text: `class Cart {
  final List<double> items = [];
  double get subtotal {
    var s = 0.0;
    for (final i in items) { s += i; }
    return s;
  }
  double get total => subtotal * 1.16;
  set discount(double d) {
    _apply(d);
  }
  void _apply(double d) {}
  void refresh() {
    setState(() {
      _apply(total);
    });
  }
  void setState(void Function() f) {}
}
class Checkout {
  final Cart cart = Cart();
  double pay() { cart.discount = 5; return cart.total; }
}`,
    },
  ]);
  expectEdge(g, 'Cart.total', 'Cart.subtotal', 'call');
  expectEdge(g, 'Cart.refresh', 'Cart.total', 'call');
  expectEdge(g, 'Cart.refresh', 'Cart._apply', 'call');
  expectEdge(g, 'Checkout.pay', 'Cart.total', 'call');
  expectEdge(g, 'Checkout.pay', 'Cart.discount', 'call');
  expectEdge(g, 'Cart.discount', 'Cart._apply', 'call');
}
