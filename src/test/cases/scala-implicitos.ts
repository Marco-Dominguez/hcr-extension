/* Caso en línea: Scala: extension methods, implicit class, given/using */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Scala: extension methods, implicit class y given/using';

export function run() {
  const g = analyze([
    {
      path: 'Shapes.scala',
      text: `case class Circle(r: Double):
  def area: Double = 3.14 * r * r

case class Order(total: Double)

extension (c: Circle)
  def circumference: Double = 2 * 3.14 * c.r
  def describe(): String = "area " + c.area

extension (o: Order) def label: String = "order"

implicit class RichOrder(o: Order) {
  def summary(): String = o.label
}

given orderOrdering: Ordering[Order] with
  def compare(a: Order, b: Order): Int = 0

object Report:
  def show(c: Circle, o: Order): Unit =
    println(c.circumference)
    println(c.describe())
    println(o.summary())
    println(o.label)

  def sortOrders(xs: List[Order])(using ord: Ordering[Order]): Int =
    ord.compare(xs.head, xs.last)
`,
    },
  ]);
  expectEdge(g, 'Circle.describe', 'Circle.area', 'call');
  expectEdge(g, 'Report.show', 'Circle.circumference', 'call');
  expectEdge(g, 'Report.show', 'Circle.describe', 'call');
  expectEdge(g, 'Report.show', 'RichOrder.summary', 'call');
  expectEdge(g, 'Report.show', 'Order.label', 'call');
  expectEdge(g, 'RichOrder.summary', 'Order.label', 'call');
  expectEdge(g, 'Report.sortOrders', 'orderOrdering.compare', 'call');
  expectNoEdge(g, 'Report.show', 'Report.describe', 'call');
}
