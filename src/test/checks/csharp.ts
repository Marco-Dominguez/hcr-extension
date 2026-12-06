/* Verificaciones de samples/csharp */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.CalculateOrderTotal', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.ReserveOrderStock', 'call');
  expectEdge(g, 'OrderService.ReserveOrderStock', 'Inventory.GetProduct', 'call');
  expectEdge(g, 'OrderService.ReserveOrderStock', 'Inventory.Reserve', 'call');
  expectEdge(g, 'OrderService.CalculateOrderTotal', 'OrderService.CalculateLineTotal', 'call');
  expectEdge(g, 'Inventory.Reserve', 'Inventory.GetProduct', 'call');
  expectEdge(g, 'Program.Main', 'Inventory.constructor', 'call');
  expectEdge(g, 'Program.Main', 'OrderService.ProcessOrder', 'call');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'Order', 'OrderStatus', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
  expectEdge(g, 'Inventory', 'IInventory', 'implements');
}
