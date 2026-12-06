/* Verificaciones de samples/scala */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'Inventory', 'extends');
  expectEdge(g, 'Pending', 'OrderStatus', 'extends');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
  expectEdge(g, 'OrderService.reserveOrderStock', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
  expectEdge(g, 'Main.main', 'OrderService.create', 'call');
  expectEdge(g, 'Main.main', 'OrderService.processOrder', 'call');
  expectEdge(g, 'OrderService.create', 'MemoryInventory.constructor', 'call');
}
