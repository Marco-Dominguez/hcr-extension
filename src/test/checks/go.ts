/* Verificaciones de samples/go */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.CalculateOrderTotal', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.ReserveOrderStock', 'call');
  expectEdge(g, 'OrderService.CalculateOrderTotal', 'calculateLineTotal', 'call');
  expectEdge(g, 'OrderService.ReserveOrderStock', 'MemoryInventory.Reserve', 'call');
  expectEdge(g, 'MemoryInventory.Reserve', 'MemoryInventory.GetProduct', 'call');
  expectEdge(g, 'Run', 'NewMemoryInventory', 'call');
  expectEdge(g, 'Run', 'OrderService.ProcessOrder', 'call');
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
}
