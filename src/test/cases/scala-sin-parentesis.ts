/* Caso en línea: Scala: llamadas sin paréntesis y operadores */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Scala: llamadas sin paréntesis, _.x y operadores como métodos';

export function run() {
  const g = analyze([
    {
      path: 'Billing.scala',
      text: `case class Money(cents: Long) {
  def +(o: Money): Money = Money(cents + o.cents)
  def combine(o: Money): Money = this + o
}
case class Line(price: Money, qty: Int) {
  def lineTotal: Money = price
}
class Order(lines: List[Line]) {
  def total: Money = lines.map(_.lineTotal).reduce(_ + _)
  def first: Money = lines.headOption.map(l => l.lineTotal).getOrElse(Money(0))
}
class Parcel {
  def total: Money = Money(1)
  def lineTotal: Money = Money(2)
}
object Report {
  def print(o: Order, a: Money, b: Money): Unit = {
    val t = o.total
    val sum = a + b
    val both = a combine b
  }
}
`,
    },
  ]);
  expectEdge(g, 'Order.total', 'Line.lineTotal', 'call');
  expectNoEdge(g, 'Order.total', 'Parcel.lineTotal', 'call');
  expectEdge(g, 'Report.print', 'Order.total', 'call');
  expectNoEdge(g, 'Report.print', 'Parcel.total', 'call');
  expectEdge(g, 'Report.print', 'Money.+', 'call');
  expectEdge(g, 'Report.print', 'Money.combine', 'call');
  expectEdge(g, 'Money.combine', 'Money.+', 'call');
}
