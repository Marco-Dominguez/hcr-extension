/* Verificaciones de samples/julia */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'AbstractInventory', 'implements');
  expectEdge(g, 'reserve!(::MemoryInventory)', 'available(::MemoryInventory)', 'call');
  expectEdge(g, 'reserve!(::LoggedInventory)', 'reserve!(::MemoryInventory)', 'call');
  expectEdge(g, 'calculate_total(::Order)', 'line_total(::OrderItem)', 'call');
  expectEdge(g, 'process_order!(::OrderService)', 'calculate_total(::Order)', 'call');
  expectEdge(g, 'process_order!(::OrderService)', 'reserve!(::MemoryInventory)', 'call');
  expectEdge(g, 'process_order!(::OrderService)', 'reserve!(::LoggedInventory)', 'call');
  expectEdge(g, 'Shop.main', 'Order.constructor', 'call');
  expectEdge(g, 'Shop.main', 'process_order!(::OrderService)', 'call');
  expectEdge(g, 'Shop.main', 'OrderService', 'uses');
}
