/* Verificaciones de samples/astro */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Products · template', 'ProductCard · template', 'call');
  expectEdge(g, 'loadProducts', 'sortByPrice', 'call');
  expectEdge(g, 'ProductCard · template', 'price', 'call');
}
