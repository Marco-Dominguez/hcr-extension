/* Verificaciones de samples/lua */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'LoggedInventory', 'Inventory', 'extends');
  expectEdge(g, 'Inventory.reserve', 'Inventory.getProduct', 'call');
  expectEdge(g, 'LoggedInventory.new', 'Inventory.new', 'call');
  expectEdge(g, 'LoggedInventory.reserve', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.calculateTotal', 'lineTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateTotal', 'call');
  expectEdge(g, '▶ shop.lua', 'Inventory.getProduct', 'call');
  expectEdge(g, '▶ shop.lua', 'LoggedInventory.new', 'call');
  expectEdge(g, '▶ shop.lua', 'OrderService.processOrder', 'call');
  expectEdge(g, '▶ shop.lua', 'format.money', 'call');
}
