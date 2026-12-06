/* Verificaciones de samples/perl */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'LoggedInventory', 'Inventory', 'extends');
  expectEdge(g, 'Inventory.reserve', 'Inventory.get_product', 'call');
  expectEdge(g, 'LoggedInventory.reserve', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.new', 'Inventory.new', 'call');
  expectEdge(g, 'OrderService.calculate_total', 'OrderService.line_total', 'call');
  expectEdge(g, 'OrderService.process_order', 'OrderService.calculate_total', 'call');
  expectEdge(g, 'OrderService.process_order', 'LoggedInventory.reserve', 'call');
  expectEdge(g, '▶ shop.pl', 'OrderService.new', 'call');
  expectEdge(g, '▶ shop.pl', 'OrderService.process_order', 'call');
  expectEdge(g, '▶ shop.pl', 'money', 'call');
}
