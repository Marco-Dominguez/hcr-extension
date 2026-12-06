/* Verificaciones de samples/haskell */
import { Graph, check, expectEdge, expectNoEdge } from '../expect';

export default function run(g: Graph) {
  check(g.nodes.filter((n) => n.label === 'MemoryInventory').length === 1, 'la instancia se une al newtype MemoryInventory');
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'MemoryInventory.reserve', 'available', 'call');
  expectEdge(g, 'orderTotal', 'lineTotal', 'call');
  expectEdge(g, 'reserveAll', 'Inventory.reserve', 'call');
  expectEdge(g, 'reserveAll', 'MemoryInventory.reserve', 'call');
  expectEdge(g, 'reserveAll', 'reserveAll', 'call');
  expectEdge(g, 'processOrder', 'reserveAll', 'call');
  expectEdge(g, 'main', 'processOrder', 'call');
  expectEdge(g, 'main', 'orderTotal', 'call');
  expectEdge(g, 'lineTotal', 'OrderItem', 'uses');
  // `left` es una variable del where, no una llamada; `price` es un campo
  expectNoEdge(g, 'orderTotal', 'orderTotal', 'call');
}
