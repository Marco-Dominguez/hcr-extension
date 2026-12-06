/* Verificaciones de samples/graphql */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Order', 'OrderItem', 'uses');
  expectEdge(g, 'Order', 'OrderStatus', 'uses');
  expectEdge(g, 'OrderItem', 'Product', 'uses');
  expectEdge(g, 'Product', 'Node', 'implements');
  expectEdge(g, 'SearchResult', 'Order', 'uses');
  expectEdge(g, 'Query', 'SearchResult', 'uses');
  expectEdge(g, 'Mutation', 'OrderInput', 'uses');
  expectEdge(g, 'query GetOrder', 'Order', 'uses');
  expectEdge(g, 'query GetOrder', 'OrderItem', 'uses');
  expectEdge(g, 'query GetOrder', 'fragment ProductFields', 'call');
  expectEdge(g, 'fragment ProductFields', 'Product', 'uses');
  expectEdge(g, 'mutation CreateOrder', 'Order', 'uses');
}
