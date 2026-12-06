/* Verificaciones de samples/typescript */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'processOrder', 'calculateOrderTotal', 'call');
  expectEdge(g, 'processOrder', 'reserveOrderStock', 'call');
  expectEdge(g, 'processOrder', 'Inventory.constructor', 'call');
  expectEdge(g, 'reserveOrderStock', 'Inventory.getProduct', 'call');
  expectEdge(g, 'reserveOrderStock', 'Inventory.reserve', 'call');
  expectEdge(g, 'Inventory.reserve', 'Inventory.getProduct', 'call');
  expectEdge(g, 'calculateOrderTotal', 'calculateLineTotal', 'call');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'Order', 'OrderStatus', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
}
