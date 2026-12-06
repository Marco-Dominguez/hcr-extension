/* Verificaciones de samples/html: página con <script src> local, manejadores en línea y Alpine.js */
import { Graph, check as ok, expectEdge, expectNoEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, '▶ index.html', 'initCart', 'call');
  expectEdge(g, '▶ index.html', 'addToCart', 'call');
  expectEdge(g, '▶ index.html', 'validateOrder', 'call');
  expectEdge(g, '▶ index.html', 'applyCoupon', 'call');
  expectEdge(g, '▶ index.html', 'couponBox', 'call');
  expectEdge(g, '▶ index.html', 'index.html · <script>', 'call');
  expectNoEdge(g, '▶ index.html', 'unusedHelper', 'call');
  // el script en línea ve las funciones globales de js/cart.js
  expectEdge(g, 'validateOrder', 'cartTotal', 'call');
  expectEdge(g, 'index.html · <script>', 'renderTotal', 'call');
  expectEdge(g, 'addToCart', 'renderTotal', 'call');
  const page = g.nodes.find((n) => n.label === '▶ index.html');
  ok(!!page && page.line === 0, 'la página empieza en la línea 1');
}
