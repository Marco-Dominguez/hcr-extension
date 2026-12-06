/* Caso en línea: SQL: paquetes de Oracle y DELIMITER de MySQL */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'SQL: PACKAGE BODY de Oracle y DELIMITER de MySQL';

export function run() {
  const g = analyze([
    {
      path: 'billing_pkg.sql',
      text: `CREATE TABLE invoices (id NUMBER);
CREATE OR REPLACE PACKAGE BODY billing AS
  FUNCTION total(p_id NUMBER) RETURN NUMBER IS
    v NUMBER;
  BEGIN
    SELECT COUNT(*) INTO v FROM invoices WHERE id = p_id;
    IF v > 0 THEN
      v := v + 1;
    END IF;
    RETURN v;
  END total;

  PROCEDURE close_month IS
  BEGIN
    UPDATE invoices SET id = billing.total(id);
  END close_month;
END billing;
/
`,
    },
    {
      path: 'mysql.sql',
      text: `DELIMITER $$
CREATE PROCEDURE refresh()
BEGIN
  CALL billing_sync();
END$$
CREATE PROCEDURE billing_sync()
BEGIN
  DELETE FROM invoices;
END$$
DELIMITER ;
`,
    },
  ]);
  check(g.nodes.some((n) => n.label === 'billing.total') && g.nodes.some((n) => n.label === 'billing.close_month'), 'rutinas del paquete como bloques');
  expectEdge(g, 'billing.total', 'invoices', 'uses');
  expectEdge(g, 'billing.close_month', 'billing.total', 'call');
  expectEdge(g, 'billing.close_month', 'invoices', 'uses');
  expectEdge(g, 'refresh', 'billing_sync', 'call');
  expectEdge(g, 'billing_sync', 'invoices', 'uses');
}
