/* Caso en línea: SQL: SQL dinámico */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'SQL: SQL dinámico en EXEC, sp_executesql y EXECUTE format';

export function run() {
  const g = analyze([
    {
      path: 'db.sql',
      text: `CREATE TABLE orders (id INT);
CREATE TABLE audit_log (id INT);
CREATE TABLE archive (id INT);
CREATE PROCEDURE log_it AS BEGIN SELECT 1; END;
GO
CREATE PROCEDURE purge AS
BEGIN
  EXEC('DELETE FROM orders WHERE id < 10');
  EXEC sp_executesql N'INSERT INTO audit_log VALUES (1); EXEC log_it';
  DECLARE @t NVARCHAR(50) = 'archive';
  EXEC('SELECT * FROM ' + @t);
END;
GO
CREATE FUNCTION pg_purge() RETURNS void AS $$
BEGIN
  EXECUTE format('TRUNCATE TABLE %I', 'orders');
  EXECUTE 'UPDATE audit_log SET id = 0';
END;
$$ LANGUAGE plpgsql;
`,
    },
  ]);
  expectEdge(g, 'purge', 'orders', 'uses');
  expectEdge(g, 'purge', 'audit_log', 'uses');
  expectEdge(g, 'purge', 'log_it', 'call');
  expectNoEdge(g, 'purge', 'archive', 'uses');
  expectEdge(g, 'pg_purge', 'audit_log', 'uses');
}
