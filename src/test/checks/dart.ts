/* Verificaciones de samples/dart */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
  expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderService.calculateLineTotal', 'call');
  expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
  expectEdge(g, 'MemoryInventory.empty', 'MemoryInventory.constructor', 'call');
  expectEdge(g, 'main', 'MemoryInventory.constructor', 'call');
  expectEdge(g, 'main', 'OrderService.constructor', 'call');
  expectEdge(g, 'main', 'OrderService.processOrder', 'call');
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
}
