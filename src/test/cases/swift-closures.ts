/* Caso en línea: Swift: trailing closures con $0 y parámetros con nombre */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Swift: closures con $0';

export function run() {
  const g = analyze([
    {
      path: 'Shop.swift',
      text: `struct OrderLine {
    func lineTotal() -> Double { return 1 }
    func ship() {}
}
struct Invoice {
    func lineTotal() -> Double { return 0 }
    func ship() {}
}
class Order {
    let lines: [OrderLine]
    init(lines: [OrderLine]) { self.lines = lines }
    func total() -> Double {
        return lines.map { $0.lineTotal() }.reduce(0, +)
    }
    func shipAll(extra: [OrderLine]) {
        extra.forEach { line in line.ship() }
    }
}
`,
    },
  ]);
  expectEdge(g, 'Order.total', 'OrderLine.lineTotal', 'call');
  expectNoEdge(g, 'Order.total', 'Invoice.lineTotal', 'call');
  expectEdge(g, 'Order.shipAll', 'OrderLine.ship', 'call');
  expectNoEdge(g, 'Order.shipAll', 'Invoice.ship', 'call');
}
