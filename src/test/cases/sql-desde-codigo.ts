/* Caso en línea: SQL usado desde C# y Python */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'SQL: enlazado con el código que lo ejecuta';

export function run() {
  const g = analyze([
    { path: 'db/schema.sql', text: 'CREATE TABLE orders (id INT);\nCREATE TABLE customers (id INT);\nCREATE PROCEDURE usp_close_month AS BEGIN SELECT 1; END;\n' },
    {
      path: 'OrderRepo.cs',
      text: `public class OrderRepo {
    public int Count() {
        var cmd = new SqlCommand(@"SELECT COUNT(*)
                                   FROM dbo.orders o
                                   JOIN customers c ON c.id = o.id", cn);
        return 0;
    }
    public void Close() {
        var cmd = new SqlCommand("usp_close_month", cn) { CommandType = CommandType.StoredProcedure };
    }
    public void Log() { Console.WriteLine("orders were counted"); }
}
`,
    },
    {
      path: 'jobs.py',
      text: `def purge(cur):
    cur.execute("""
        DELETE FROM orders WHERE id < %s
    """, (10,))
    cur.execute("CALL usp_close_month()")
`,
    },
  ]);
  expectEdge(g, 'OrderRepo.Count', 'orders', 'uses');
  expectEdge(g, 'OrderRepo.Count', 'customers', 'uses');
  expectEdge(g, 'OrderRepo.Close', 'usp_close_month', 'call');
  expectNoEdge(g, 'OrderRepo.Log', 'orders', 'uses');
  expectEdge(g, 'purge', 'orders', 'uses');
  expectEdge(g, 'purge', 'usp_close_month', 'call');
}
