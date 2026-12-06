/* Verificaciones de samples/java */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
  expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
  expectEdge(g, 'OrderService.processOrder', 'Order.setTotal', 'call');
  expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderService.calculateLineTotal', 'call');
  expectEdge(g, 'OrderService.calculateOrderTotal', 'Order.getItems', 'call');
  expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
  expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
  expectEdge(g, 'Shop.main', 'MemoryInventory.constructor', 'call');
  expectEdge(g, 'Shop.main', 'OrderService.processOrder', 'call');
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
}
