/* Caso en línea: Scala 3 sin llaves */
import { analyze } from '../../analyzer';
import { check, expectEdge, expectNoEdge } from '../expect';

export const title = 'Scala 3: bloques por indentación';

export function run() {
  const g = analyze([
    {
      path: 'Geometry.scala',
      text: `trait Shape:
  def area: Double

class Circle(r: Double) extends Shape:
  def area: Double = 3.14 * r * r
  def describe(): String =
    val a = area
    s"circle $a"

object Geometry:
  def total(shapes: List[Shape]): Double =
    shapes.map(_.area).sum

  def biggest(c: Circle): String =
    c.describe()
end Geometry

class Square(s: Double) extends Shape:
  def area: Double = s * s
  def describe(): String = "square"
def run(): Unit =
  val c = Circle(2)
  println(Geometry.biggest(c))
`,
    },
  ]);
  const labels = new Set(g.nodes.map((n) => n.label));
  for (const l of ['Circle.area', 'Circle.describe', 'Geometry.total', 'Geometry.biggest', 'Square.describe', 'run'])
    check(labels.has(l), `existe ${l}`);
  check(!labels.has('Circle.total') && !labels.has('Circle.biggest'), 'los métodos de Geometry no caen dentro de Circle');
  expectEdge(g, 'Circle', 'Shape', 'extends');
  expectEdge(g, 'Geometry.biggest', 'Circle.describe', 'call');
  expectNoEdge(g, 'Geometry.biggest', 'Square.describe', 'call');
  expectEdge(g, 'run', 'Geometry.biggest', 'call');
  expectEdge(g, 'run', 'Circle.constructor', 'call');
}
