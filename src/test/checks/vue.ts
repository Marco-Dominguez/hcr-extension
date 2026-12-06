/* Verificaciones de samples/vue */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderList · template', 'countPending', 'call');
  expectEdge(g, 'OrderList · template', 'cancelOrder', 'call');
  expectEdge(g, 'OrderList · template', 'refresh', 'call');
  expectEdge(g, 'OrderList · template', 'OrderRow · template', 'call');
  expectEdge(g, 'cancelOrder', 'refresh', 'call');
  expectEdge(g, 'refresh', 'fetchOrders', 'call');
  expectEdge(g, 'fetchOrders', 'parseOrders', 'call');
  expectEdge(g, 'OrderRow · template', 'OrderRow.formatTotal', 'call');
  expectEdge(g, 'OrderRow · template', 'OrderRow.cancel', 'call');
  expectEdge(g, 'OrderRow.cancel', 'OrderRow.canCancel', 'call');
}
