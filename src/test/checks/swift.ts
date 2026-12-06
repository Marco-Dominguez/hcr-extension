/* Verificaciones de samples/swift */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
  expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderItem.lineTotal', 'call');
  expectEdge(g, 'OrderService.reserveOrderStock', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
  expectEdge(g, 'runShop', 'MemoryInventory.constructor', 'call');
  expectEdge(g, 'runShop', 'OrderService.constructor', 'call');
  expectEdge(g, 'runShop', 'OrderService.processOrder', 'call');
}
