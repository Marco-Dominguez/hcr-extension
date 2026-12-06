/* Caso en línea: Scala: pattern matching, apply y unapply */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Scala: tipos desde patrones, apply y unapply del compañero';

export function run() {
  const g = analyze([
    {
      path: 'Shapes.scala',
      text: `sealed trait Shape
case class Circle(r: Double) extends Shape {
  def area(): Double = 3.14 * r * r
}
case class Square(s: Double) extends Shape {
  def area(): Double = s * s
}
class Line(qty: Int) {
  def price(): Double = 1.0
}
case class Order(id: Long, line: Line)
object Order {
  def apply(id: Long): Order = new Order(id, new Line(1))
  def unapply(o: Order): Option[(Long, Line)] = Some((o.id, o.line))
}
object Geometry {
  def describe(x: Any): Double = x match {
    case c: Circle => c.area()
    case sq @ Square(_) => sq.area()
    case Order(id, line) => line.price()
    case _ => 0
  }
  def make(): Order = Order(7)
}
`,
    },
  ]);
  expectEdge(g, 'Geometry.describe', 'Circle.area', 'call');
  expectEdge(g, 'Geometry.describe', 'Square.area', 'call');
  expectEdge(g, 'Geometry.describe', 'Line.price', 'call');
  expectEdge(g, 'Geometry.describe', 'Order.unapply', 'call');
  expectNoEdge(g, 'Geometry.describe', 'Order.apply', 'call');
  expectEdge(g, 'Geometry.make', 'Order.apply', 'call');
  expectNoEdge(g, 'Order.apply', 'Order.apply', 'call');
}
