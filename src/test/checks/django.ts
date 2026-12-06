/* Verificaciones de samples/django: render(), template_name, {% url %}, filtros, tags, macros, extends/import */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'cart', '▶ cart.html', 'call');
  expectEdge(g, 'checkout', '▶ done.html', 'call');
  expectEdge(g, 'OrderListView', '▶ orders.html', 'uses');
  expectEdge(g, '▶ cart.html', '▶ base.html', 'call');
  expectEdge(g, '▶ cart.html', '▶ macros.html', 'call');
  expectEdge(g, '▶ cart.html', 'money', 'call');
  expectEdge(g, '▶ cart.html', 'cart_badge', 'call');
  expectEdge(g, '▶ cart.html', 'macro line', 'call');
  expectEdge(g, '▶ cart.html', 'checkout', 'call');
  expectEdge(g, '▶ cart.html', 'OrderListView', 'uses');
  expectEdge(g, 'macro line', 'macro price', 'call');
  expectEdge(g, 'macro price', 'money', 'call');
}
