/* Verificaciones de samples/objc (Shop.h + Shop.m) */
import { Graph, check, expectEdge } from '../expect';

export default function run(g: Graph) {
  check(g.nodes.filter((n) => n.label === 'MemoryInventory').length === 1, 'el .h y el .m se unen en un solo MemoryInventory');
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'MemoryInventory.reserve:quantity:', 'MemoryInventory.productWithId:', 'call');
  expectEdge(g, 'OrderService.calculateTotal:', 'OrderItem.lineTotal', 'call');
  expectEdge(g, 'OrderService.processOrder:', 'OrderService.calculateTotal:', 'call');
  expectEdge(g, 'OrderService.processOrder:', 'Inventory.reserve:quantity:', 'call');
  expectEdge(g, 'OrderService.processOrder:', 'MemoryInventory.reserve:quantity:', 'call');
  expectEdge(g, 'main', 'MemoryInventory.initWithProducts:', 'call');
  expectEdge(g, 'main', 'OrderService.processOrder:', 'call');
  expectEdge(g, 'main', 'printTotal', 'call');
}
