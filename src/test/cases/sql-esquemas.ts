/* Caso en línea: SQL: sinónimos, search_path y nombres con base de datos */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'SQL: sinónimos, search_path y db.schema.tabla';

export function run() {
  const g = analyze([
    {
      path: 'schema.sql',
      text: `CREATE TABLE archive.orders (id INT);
CREATE TABLE sales.orders (id INT);
CREATE TABLE dbo.customers (id INT);
CREATE SYNONYM clients FOR shop.dbo.customers;
`,
    },
    {
      path: 'report.sql',
      text: `SET search_path TO sales, public;
CREATE VIEW recent AS SELECT * FROM orders;
CREATE VIEW old AS SELECT * FROM archive.orders;
CREATE VIEW people AS SELECT * FROM clients;
CREATE VIEW people2 AS SELECT * FROM shop.dbo.customers;
`,
    },
  ]);
  const uses = (from: string, to: string) =>
    g.edges.some((e) => e.kind === 'uses' && g.nodes.find((n) => n.id === e.from)?.label === from && g.nodes.find((n) => n.id === e.to)?.label === to);
  check(uses('recent', 'sales.orders') && !uses('recent', 'archive.orders'), 'orders con search_path sales -> sales.orders');
  check(uses('old', 'archive.orders'), 'archive.orders -> archive.orders');
  check(uses('people', 'dbo.customers'), 'sinónimo clients -> dbo.customers');
  check(uses('people2', 'dbo.customers'), 'shop.dbo.customers -> dbo.customers');
  check(!g.nodes.some((n) => /tabla externa/.test(n.signature)), 'sin tablas externas');
}
