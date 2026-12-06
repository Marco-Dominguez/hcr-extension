/* Verificaciones de samples/ruby */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory#reserve', 'MemoryInventory#find_product', 'call');
  expectEdge(g, 'OrderService.build', 'MemoryInventory#constructor', 'call');
  expectEdge(g, 'OrderService#reserve_order_stock', 'MemoryInventory#reserve', 'call');
  expectEdge(g, 'OrderService#process_order', 'OrderService#calculate_order_total', 'call');
  expectEdge(g, 'OrderService#calculate_order_total', 'OrderItem#line_total', 'call');
  expectEdge(g, 'OrderService#process_order', 'OrderService#reserve_order_stock', 'call');
  expectEdge(g, '▶ shop.rb', 'OrderService.build', 'call');
  expectEdge(g, '▶ shop.rb', 'OrderService#process_order', 'call');
}
