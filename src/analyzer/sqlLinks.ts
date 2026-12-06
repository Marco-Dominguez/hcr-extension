/**
 * SQL <-> código que lo ejecuta. Cuando se analizan juntos archivos .sql y código de otro lenguaje, los strings
 * literales de cada función que contienen SQL (`"SELECT … FROM orders"`, `"EXEC usp_close"`, `"{call p(?)}"`)
 * apuntan a las tablas y rutinas que nombran; un string que es solo el nombre de un procedimiento
 * (`new SqlCommand("usp_close", cn) { CommandType = StoredProcedure }`) también cuenta como llamada.
 * Los ORMs (Entity Framework, Hibernate, ActiveRecord…) generan el SQL al ejecutar: no se siguen.
 */
import { CodeEdge, CodeGraph, CodeNode } from './model';

const LITERAL = /@"(?:[^"]|"")*"|"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g;

export function addSqlLinks(result: CodeGraph): void {
  const sqlNodes = result.nodes.filter((n) => n.language === 'sql');
  if (!sqlNodes.length) return;
  const tables = new Map<string, CodeNode>();
  const routines = new Map<string, CodeNode>();
  for (const n of sqlNodes) {
    if (n.label.startsWith('▶')) continue;
    const map = n.kind === 'record' ? tables : routines;
    for (const k of [n.label.toLowerCase(), n.name.toLowerCase()]) if (!map.has(k)) map.set(k, n);
  }
  const key = (s: string) => s.replace(/["`\[\]]/g, '').toLowerCase();
  const find = (map: Map<string, CodeNode>, s: string) => map.get(key(s)) ?? map.get(key(s).split('.').pop()!);
  const edges: CodeEdge[] = [];
  const has = new Set(result.edges.map((e) => `${e.from}|${e.to}|${e.kind}`));
  const add = (from: string, to: string, kind: CodeEdge['kind'], line: number) => {
    const k = `${from}|${to}|${kind}`;
    if (has.has(k)) return;
    has.add(k);
    edges.push({ from, to, kind, count: 1, line });
  };
  for (const n of result.nodes) {
    if (n.language === 'sql' || (n.kind !== 'function' && n.kind !== 'method' && n.kind !== 'constructor')) continue;
    for (const lm of n.code.matchAll(LITERAL)) {
      const lit = lm[0];
      const line = n.line + n.code.slice(0, lm.index).split('\n').length - 1;
      const inner = lit.replace(/^@?("""|'''|["'`])|("""|'''|["'`])$/g, '');
      if (/\b(SELECT|INSERT|UPDATE|DELETE|MERGE|EXEC|EXECUTE|CALL|TRUNCATE)\b/i.test(inner)) {
        for (const t of inner.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|MERGE\s+INTO|TRUNCATE\s+TABLE|DELETE\s+FROM)\s+([\w.\[\]"`]+)/gi)) {
          const node = find(tables, t[1]);
          if (node) add(n.id, node.id, 'uses', line);
        }
        for (const r of inner.matchAll(/\b(?:EXEC(?:UTE)?|CALL)\s+([\w.\[\]"`]+)/gi)) {
          const node = find(routines, r[1]);
          if (node) add(n.id, node.id, 'call', line);
        }
      } else if (/^[A-Za-z_][\w.]*$/.test(inner)) {
        // solo el nombre de un procedimiento almacenado
        const node = find(routines, inner);
        if (node && inner.length > 3) add(n.id, node.id, 'call', line);
      }
    }
  }
  result.edges.push(...edges);
}
