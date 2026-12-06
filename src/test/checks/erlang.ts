/* Verificaciones de samples/erlang */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'memory_inventory', 'inventory', 'implements');
  expectEdge(g, 'memory_inventory.reserve', 'memory_inventory.find_product', 'call');
  expectEdge(g, 'memory_inventory.reserve', 'memory_inventory.available', 'call');
  expectEdge(g, 'shop.order_total', 'shop.line_total', 'call');
  expectEdge(g, 'shop.reserve_all', 'shop.reserve_all', 'call');
  expectEdge(g, 'shop.reserve_all', 'inventory.reserve', 'call');
  expectEdge(g, 'shop.reserve_all', 'memory_inventory.reserve', 'call');
  expectEdge(g, 'shop.process_order', 'shop.order_total', 'call');
  expectEdge(g, 'shop.main', 'memory_inventory.new', 'call');
  expectEdge(g, 'shop.main', 'shop.process_order', 'call');
  expectEdge(g, 'shop.line_total', '#item', 'uses');
}
