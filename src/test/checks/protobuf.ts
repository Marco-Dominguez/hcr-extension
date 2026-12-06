/* Verificaciones de samples/protobuf */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Order', 'Order.Item', 'uses');
  expectEdge(g, 'Order', 'Order.Status', 'uses');
  expectEdge(g, 'Order', 'Card', 'uses');
  expectEdge(g, 'Order.Item', 'Product', 'uses');
  expectEdge(g, 'Order', 'Product', 'uses');
  expectEdge(g, 'CreateOrderRequest', 'Order.Item', 'uses');
  expectEdge(g, 'OrderService.GetOrder', 'GetOrderRequest', 'uses');
  expectEdge(g, 'OrderService.GetOrder', 'Order', 'uses');
  expectEdge(g, 'OrderService.CreateOrder', 'CreateOrderRequest', 'uses');
}
