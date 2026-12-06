/* Caso en línea: Swift: extensiones de protocolo con implementación por defecto */
import { analyze } from '../../analyzer';
import { check, expectEdge, expectNoEdge } from '../expect';

export const title = 'Swift: implementación por defecto en extensiones de protocolo';

export function run() {
  const g = analyze([
    {
      path: 'P.swift',
      text: `protocol Describable {
    func describe() -> String
}
extension Describable {
    func describe() -> String { return "item" }
    func log() { print(describe()) }
}
extension Describable where Self: Pricing {
    func summary() -> String { return describe() + price() }
}
protocol Pricing {
    func price() -> String
}
struct Order: Describable, Pricing {
    func price() -> String { return "1" }
}
struct Invoice: Describable {
    func describe() -> String { return "invoice" }
}
func show(o: Order, i: Invoice) {
    o.log()
    o.summary()
    i.describe()
}
`,
    },
  ]);
  expectEdge(g, 'show', 'Describable.log', 'call');
  expectEdge(g, 'show', 'Describable.summary', 'call');
  expectEdge(g, 'show', 'Invoice.describe', 'call');
  expectNoEdge(g, 'show', 'Describable.describe', 'call');
  const s = g.nodes.find((n) => n.label === 'Describable.summary');
  check(!!s && /where Self: Pricing/.test(s.signature), `la firma de summary indica «where Self: Pricing» (${s?.signature})`);
}
