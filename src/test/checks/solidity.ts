/* Verificaciones de samples/solidity */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'IInventory', 'implements');
  expectEdge(g, 'MemoryInventory', 'Owned', 'extends');
  expectEdge(g, 'MemoryInventory.addProduct', 'Owned.onlyOwner', 'call');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.available', 'call');
  expectEdge(g, 'OrderService.lineTotal', 'IInventory.priceOf', 'call');
  expectEdge(g, 'OrderService.calculateTotal', 'OrderService.lineTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'IInventory.reserve', 'call');
  expectEdge(g, 'OrderService.processOrder', 'MemoryInventory.reserve', 'call');
  expectEdge(g, 'OrderService.processOrder', 'Owned.onlyOwner', 'call');
  expectEdge(g, 'OrderService.processOrder', 'Money.format', 'call');
  expectEdge(g, 'ShopFactory.open', 'OrderService.constructor', 'call');
  expectEdge(g, 'OrderService.lineTotal', 'OrderItem', 'uses');
}
