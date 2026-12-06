/* Verificaciones de samples/r */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'LoggedInventory', 'Inventory', 'extends');
  expectEdge(g, 'GiftReceipt', 'Receipt', 'extends');
  expectEdge(g, 'Inventory.reserve', 'Inventory.get_product', 'call');
  expectEdge(g, 'LoggedInventory.reserve', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.calculate_total', 'line.total', 'call');
  expectEdge(g, 'OrderService.process_order', 'OrderService.calculate_total', 'call');
  expectEdge(g, 'OrderService.constructor', 'Inventory.constructor', 'call');
  expectEdge(g, 'Receipt.describe', 'money', 'call');
  expectEdge(g, 'money', 'money.default', 'call');
  expectEdge(g, '▶ shop.R', 'OrderService.constructor', 'call');
  expectEdge(g, '▶ shop.R', 'OrderService.process_order', 'call');
  expectEdge(g, '▶ shop.R', 'Receipt.describe', 'call');
  expectEdge(g, '▶ shop.R', 'GiftReceipt.describe', 'call');
}
