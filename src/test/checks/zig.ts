/* Verificaciones de samples/zig */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Inventory.reserve', 'Inventory.available', 'call');
  expectEdge(g, 'OrderService.calculateTotal', 'OrderItem.lineTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'Inventory.reserve', 'call');
  expectEdge(g, 'main', 'Inventory.init', 'call');
  expectEdge(g, 'main', 'OrderService.processOrder', 'call');
  expectEdge(g, 'test "reservar descuenta existencias"', 'Inventory.reserve', 'call');
  expectEdge(g, 'OrderService.processOrder', 'Order', 'uses');
}
