/* Verificaciones de samples/php */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
  expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderService.calculateLineTotal', 'call');
  expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
  expectEdge(g, 'makeService', 'OrderService.constructor', 'call');
  expectEdge(g, 'makeService', 'MemoryInventory.constructor', 'call');
  expectEdge(g, '▶ OrderService.php', 'makeService', 'call');
  expectEdge(g, '▶ OrderService.php', 'OrderService.processOrder', 'call');
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
}
