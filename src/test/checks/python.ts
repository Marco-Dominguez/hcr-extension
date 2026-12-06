/* Verificaciones de samples/python */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'process_order', 'calculate_order_total', 'call');
  expectEdge(g, 'process_order', 'reserve_order_stock', 'call');
  expectEdge(g, 'process_order', 'Inventory.constructor', 'call');
  expectEdge(g, 'reserve_order_stock', 'Inventory.get_product', 'call');
  expectEdge(g, 'reserve_order_stock', 'Inventory.reserve', 'call');
  expectEdge(g, 'Inventory.reserve', 'Inventory.get_product', 'call');
  expectEdge(g, 'calculate_order_total', 'calculate_line_total', 'call');
  expectEdge(g, '▶ orders.py', 'process_order', 'call');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'Order', 'OrderStatus', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
}
