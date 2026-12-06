/* Verificaciones de samples/rust */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.get_product', 'call');
  expectEdge(g, 'OrderService.calculate_order_total', 'OrderItem.line_total', 'call');
  expectEdge(g, 'OrderService.reserve_order_stock', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.reserve_order_stock', 'MemoryInventory.reserve', 'call');
  expectEdge(g, 'OrderService.process_order', 'OrderService.reserve_order_stock', 'call');
  expectEdge(g, 'main', 'MemoryInventory.new', 'call');
  expectEdge(g, 'main', 'OrderService.new', 'call');
  expectEdge(g, 'main', 'OrderService.process_order', 'call');
}
