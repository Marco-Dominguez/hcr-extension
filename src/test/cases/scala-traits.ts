/* Caso en línea: Scala: traits con implementación */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'Scala: un trait con implementación no se dibuja como interfaz';

export function run() {
  const g = analyze([
    {
      path: 'Shapes.scala',
      text: `trait Shape {
  def area(): Double
  def name: String
}
trait Describable {
  def label: String
  def describe(prefix: String): String = prefix + label
}
trait Named {
  val kind = "named"
}
class Circle(r: Double) extends Shape with Describable with Named {
  def area(): Double = 3.14 * r * r
  def name: String = "circle"
  def label: String = name
}
`,
    },
  ]);
  const kind = (l: string) => g.nodes.find((n) => n.label === l)?.kind;
  check(kind('Shape') === 'interface', `trait solo abstracto -> interfaz (${kind('Shape')})`);
  check(kind('Describable') === 'class', `trait con un método implementado -> clase (${kind('Describable')})`);
  check(kind('Named') === 'class', `trait con un valor -> clase (${kind('Named')})`);
  check(/^trait\b/.test(g.nodes.find((n) => n.label === 'Describable')?.signature ?? ''), 'la firma sigue diciendo trait');
  expectEdge(g, 'Circle', 'Shape', 'extends');
  expectEdge(g, 'Circle', 'Describable', 'implements');
}
