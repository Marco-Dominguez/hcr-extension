/* Verificaciones de samples/cpp */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
  expectEdge(g, 'MemoryInventory::reserve', 'MemoryInventory::getProduct', 'call');
  expectEdge(g, 'OrderService::calculateOrderTotal', 'OrderItem::lineTotal', 'call');
  expectEdge(g, 'OrderService::reserveOrderStock', 'Inventory::reserve', 'call');
  expectEdge(g, 'OrderService::reserveOrderStock', 'MemoryInventory::reserve', 'call');
  expectEdge(g, 'OrderService::processOrder', 'OrderService::calculateOrderTotal', 'call');
  expectEdge(g, 'OrderService::processOrder', 'OrderService::reserveOrderStock', 'call');
  expectEdge(g, 'OrderService::create', 'MemoryInventory::constructor', 'call');
  expectEdge(g, 'OrderService::create', 'OrderService::constructor', 'call');
  expectEdge(g, 'main', 'OrderService::create', 'call');
  expectEdge(g, 'main', 'Order::constructor', 'call');
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'print_report', 'sum_sales', 'call');
  expectEdge(g, 'sum_sales', 'sale', 'uses');
}
