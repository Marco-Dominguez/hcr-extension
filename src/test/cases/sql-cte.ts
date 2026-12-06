/* Caso en línea: SQL: CTE y tablas externas */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'SQL: CTE y tablas externas';

export function run() {
  const g = analyze([
    {
      path: 'report.sql',
      text: `CREATE TABLE orders (id INT, customer_id INT);
CREATE VIEW big_customers AS
WITH totals AS (
  SELECT customer_id, COUNT(*) n FROM orders o GROUP BY customer_id
), ranked (cid, n) AS (
  SELECT customer_id, n FROM totals
)
SELECT c.name FROM ranked r JOIN crm.customers c ON c.id = r.cid;
`,
    },
  ]);
  expectEdge(g, 'big_customers', 'orders', 'uses');
  expectEdge(g, 'big_customers', 'crm.customers', 'uses');
  check(!g.nodes.some((n) => n.label === 'totals' || n.label === 'ranked'), 'las CTE no son tablas');
  const ext = g.nodes.find((n) => n.label === 'crm.customers');
  check(!!ext && /tabla externa/.test(ext.signature) && ext.line === 7, `crm.customers es una tabla externa en la línea 8 (${ext?.line})`);
}
