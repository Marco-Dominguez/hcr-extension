/* Verificaciones de samples/elixir */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Shop.Inventory.reserve', 'Shop.Inventory.find_product', 'call');
  expectEdge(g, 'Shop.Orders.calculate_total', 'Shop.OrderItem.line_total', 'call');
  expectEdge(g, 'Shop.Orders.reserve_stock', 'Shop.Inventory.reserve', 'call');
  expectEdge(g, 'Shop.Orders.process', 'Shop.Orders.reserve_stock', 'call');
  expectEdge(g, 'Shop.Orders.demo', 'Shop.Inventory.new', 'call');
  expectEdge(g, 'Shop.Orders.demo', 'Shop.Orders.process', 'call');
}
