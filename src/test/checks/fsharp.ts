/* Verificaciones de samples/fsharp */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'IInventory', 'implements');
  expectEdge(g, 'MemoryInventory.GetProduct', 'MemoryInventory.Find', 'call');
  expectEdge(g, 'MemoryInventory.Reserve', 'MemoryInventory.Find', 'call');
  expectEdge(g, 'OrderService.CalculateTotal', 'Shop.lineTotal', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.CalculateTotal', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'MemoryInventory.Reserve', 'call');
  expectEdge(g, 'Shop.main', 'OrderService.ProcessOrder', 'call');
  expectEdge(g, 'Shop.main', 'Shop.money', 'call');
  expectEdge(g, 'Shop.main', 'OrderService', 'uses');
  expectEdge(g, 'Shop.lineTotal', 'OrderItem', 'uses');
}
