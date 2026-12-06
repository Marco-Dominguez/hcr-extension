/* Caso en línea: Kotlin: lambdas con it, parámetros con nombre y funciones de alcance */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Kotlin: lambdas con it, apply y with';

export function run() {
  const g = analyze([
    {
      path: 'Shop.kt',
      text: `class OrderLine(val qty: Int) {
    fun lineTotal(): Double = qty * 1.0
    fun ship() {}
}
class Invoice {
    fun lineTotal(): Double = 0.0
    fun ship() {}
    fun render() {}
}
class Order(val lines: List<OrderLine>) {
    fun total(): Double = lines.sumOf { it.lineTotal() }
    fun shipAll() {
        lines.forEach { line -> line.ship() }
    }
}
class Billing {
    fun bill(invoice: Invoice) {
        invoice.let { it.ship() }
        invoice.apply { render() }
        with(invoice) { lineTotal() }
    }
}
`,
    },
  ]);
  expectEdge(g, 'Order.total', 'OrderLine.lineTotal', 'call');
  expectNoEdge(g, 'Order.total', 'Invoice.lineTotal', 'call');
  expectEdge(g, 'Order.shipAll', 'OrderLine.ship', 'call');
  expectNoEdge(g, 'Order.shipAll', 'Invoice.ship', 'call');
  expectEdge(g, 'Billing.bill', 'Invoice.ship', 'call');
  expectEdge(g, 'Billing.bill', 'Invoice.render', 'call');
  expectEdge(g, 'Billing.bill', 'Invoice.lineTotal', 'call');
  expectNoEdge(g, 'Billing.bill', 'OrderLine.lineTotal', 'call');
}
