/* Verificaciones de samples/vb */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'IInventory', 'implements');
  expectEdge(g, 'LoggedInventory', 'MemoryInventory', 'extends');
  expectEdge(g, 'MemoryInventory.Reserve', 'MemoryInventory.GetProduct', 'call');
  expectEdge(g, 'LoggedInventory.Reserve', 'MemoryInventory.Reserve', 'call');
  expectEdge(g, 'OrderService.CalculateTotal', 'OrderItem.LineTotal', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.CalculateTotal', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'IInventory.Reserve', 'call');
  expectEdge(g, 'OrderService.ProcessOrder', 'MemoryInventory.Reserve', 'call');
  expectEdge(g, 'Program.Main', 'OrderService.constructor', 'call');
  expectEdge(g, 'Program.Main', 'LoggedInventory.constructor', 'call');
  expectEdge(g, 'Program.Main', 'OrderService.ProcessOrder', 'call');
  expectEdge(g, 'Program.Main', 'Program.Money', 'call');
}
