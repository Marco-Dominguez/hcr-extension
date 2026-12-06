/* Verificaciones de samples/groovy */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'MemoryInventory', 'Logging', 'implements');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
  expectEdge(g, 'MemoryInventory.reserve', 'Logging.log', 'call');
  expectEdge(g, 'OrderService.calculateTotal', 'OrderItem.lineTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.processOrder', 'MemoryInventory.reserve', 'call');
  expectEdge(g, '▶ Shop.groovy', 'OrderService.constructor', 'call');
  expectEdge(g, '▶ Shop.groovy', 'MemoryInventory.constructor', 'call');
  expectEdge(g, '▶ Shop.groovy', 'OrderService.processOrder', 'call');
}
