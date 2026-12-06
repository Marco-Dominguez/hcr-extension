/* Verificaciones de samples/svelte */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Cart · template', 'total', 'call');
  expectEdge(g, 'Cart · template', 'remove', 'call');
  expectEdge(g, 'Cart · template', 'CartItem · template', 'call');
  expectEdge(g, 'total', 'subtotal', 'call');
  expectEdge(g, 'CartItem · template', 'label', 'call');
}
