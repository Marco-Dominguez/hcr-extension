/* Verificaciones de samples/angular (el .html entra como plantilla de cart.component.ts) */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'CartComponent · template', 'CartComponent.checkout', 'call');
  expectEdge(g, 'CartComponent · template', 'CartComponent.isEmpty', 'call');
  expectEdge(g, 'CartComponent · template', 'CartItemComponent · template', 'call');
  expectEdge(g, 'CartComponent · template', 'MoneyPipe.transform', 'call');
  expectEdge(g, 'CartComponent · template', 'HighlightDirective', 'uses');
  expectEdge(g, 'CartItemComponent · template', 'CartItemComponent.onRemove', 'call');
  expectEdge(g, 'CartComponent.checkout', 'CartService.clear', 'call');
}
