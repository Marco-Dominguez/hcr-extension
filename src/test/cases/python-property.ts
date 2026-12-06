/* Caso en línea: Python: @property */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = "Python: @property";

export function run() {
  const g = analyze([
    {
      path: 'p.py',
      text: `class Order:
    def __init__(self, items: list):
        self.items = items

    @property
    def subtotal(self) -> float:
        return sum(self.items)

    @property
    def total(self) -> float:
        return self.subtotal * 1.16


class Invoice:
    def __init__(self, order: Order):
        self.order = order

    def amount(self) -> float:
        return self.order.total
`,
    },
  ]);
  expectEdge(g, 'Order.total', 'Order.subtotal', 'call');
  expectEdge(g, 'Invoice.amount', 'Order.total', 'call');
}
