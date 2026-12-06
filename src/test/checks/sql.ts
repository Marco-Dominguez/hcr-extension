/* Verificaciones de samples/sql */
import { Graph, expectEdge, expectNoEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'inventory', 'products', 'uses');
  expectEdge(g, 'order_items', 'orders', 'uses');
  expectEdge(g, 'order_totals', 'order_items', 'uses');
  expectEdge(g, 'calculate_order_total', 'order_totals', 'uses');
  expectEdge(g, 'reserve_order_stock', 'inventory', 'uses');
  expectEdge(g, 'process_order', 'calculate_order_total', 'call');
  expectEdge(g, 'process_order', 'reserve_order_stock', 'call');
  expectEdge(g, 'process_order', 'orders', 'uses');
  expectEdge(g, 'orders_audit', 'orders', 'uses');
  expectEdge(g, 'orders_audit', 'log_order_change', 'call');
  expectEdge(g, 'log_order_change', 'order_audit', 'uses');
  expectEdge(g, '▶ schema.sql', 'process_order', 'call');
  expectEdge(g, 'dbo.usp_CustomerOrders', 'dbo.Customers', 'uses');
  expectEdge(g, 'dbo.usp_CustomerOrders', 'orders', 'uses');
  expectEdge(g, 'dbo.usp_DailyReport', 'dbo.usp_CustomerOrders', 'call');
  expectEdge(g, '▶ procs.sql', 'dbo.usp_DailyReport', 'call');
  expectNoEdge(g, '▶ schema.sql', 'log_order_change', 'call');
}
