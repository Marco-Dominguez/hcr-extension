/* Caso en línea: Dart: métodos de extensión */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = "Dart: métodos de extensión";

export function run() {
  const g = analyze([
    {
      path: 'e.dart',
      text: `class Order {
  List<int> items = [];
}

class Cart {
  double grandTotal() => 0;
}

extension OrderTotals on Order {
  double grandTotal() => items.length * 1.0;
}

class Checkout {
  final Order order;
  Checkout(this.order);
  double pay() => order.grandTotal();
}`,
    },
  ]);
  expectEdge(g, 'Checkout.pay', 'OrderTotals.grandTotal', 'call');
  expectNoEdge(g, 'Checkout.pay', 'Cart.grandTotal', 'call');
}
