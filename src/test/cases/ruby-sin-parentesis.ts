/* Caso en línea: Ruby: llamadas sin paréntesis frente a parámetros con el mismo nombre */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Ruby: llamadas sin paréntesis y parámetros homónimos';

export function run() {
  const g = analyze([
    {
      path: 'cart.rb',
      text: `class Cart
  def total
    subtotal * 1.16
  end
  def subtotal
    10
  end
  def scaled(total)
    total * 2
  end
  def each_total(items)
    items.map { |subtotal| subtotal + 1 }
  end
end
`,
    },
  ]);
  expectEdge(g, 'Cart#total', 'Cart#subtotal', 'call');
  expectNoEdge(g, 'Cart#scaled', 'Cart#total', 'call');
  expectNoEdge(g, 'Cart#each_total', 'Cart#subtotal', 'call');
}
