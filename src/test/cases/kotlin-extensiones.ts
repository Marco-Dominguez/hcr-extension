/* Caso en línea: Kotlin: extensiones con el mismo nombre y receptores implícitos */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Kotlin: extensiones homónimas y DSL con receptor';

export function run() {
  const g = analyze([
    {
      path: 'Ext.kt',
      text: `class Order { fun ship() {} }
class Invoice { fun send() {} }

fun Order.describe(): String = "order"
fun Invoice.describe(): String = "invoice"
fun Order.archive() { ship() }

fun report(order: Order, invoice: Invoice) {
    order.describe()
    invoice.describe()
}
fun dsl(order: Order) {
    order.run {
        archive()
    }
}
`,
    },
  ]);
  expectEdge(g, 'report', 'Order.describe', 'call');
  expectEdge(g, 'report', 'Invoice.describe', 'call');
  expectEdge(g, 'Order.archive', 'Order.ship', 'call');
  expectEdge(g, 'dsl', 'Order.archive', 'call');
  expectNoEdge(g, 'dsl', 'Order.describe', 'call');
}
