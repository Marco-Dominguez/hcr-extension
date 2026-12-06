/**
 * GraphQL <-> resolvers de TS/JS al estilo Apollo / graphql-tools / Yoga:
 *
 *   const resolvers = { Query: { orders: (_, a) => findOrders(a), order(_, { id }) { … } }, Mutation: { … } }
 *
 * Cada entrada de `Query` / `Mutation` / `Subscription` se vuelve un bloque «Query.orders» (en su archivo y línea);
 * las operaciones que seleccionan `orders` lo llaman, y el resolver llama a las funciones del proyecto que usa.
 * Otros frameworks (Hot Chocolate, graphql-go, Strawberry, resolvers por decoradores de NestJS/TypeGraphQL) no
 * se reconocen.
 */
import { CodeEdge, CodeGraph, CodeNode, SourceFile } from './model';
import { matchClose } from './heuristic';

const ROOTS = ['Query', 'Mutation', 'Subscription'];

/** Comentarios y strings de TS/JS en blanco (mismo largo). */
function maskJs(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, (m) => m.replace(/[^\n]/g, ' '));
}

export function addGraphqlResolvers(result: CodeGraph, files: SourceFile[]): void {
  const ops = result.nodes.filter((n) => n.language === 'graphql' && n.kind === 'function' && /^(query|mutation|subscription) /.test(n.label));
  if (!ops.length) return;
  const jsFuncs = result.nodes.filter((n) => (n.language === 'typescript' || n.language === 'javascript') && (n.kind === 'function' || n.kind === 'method'));
  const resolvers = new Map<string, CodeNode>(); // `Query.orders` -> bloque
  const edges: CodeEdge[] = [];
  const ids = new Set(result.nodes.map((n) => n.id));

  for (const f of files) {
    if (!/\.(m|c)?[jt]sx?$/i.test(f.path)) continue;
    const src = f.text.replace(/\r\n?/g, '\n');
    const masked = maskJs(src);
    const starts = [0];
    for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1);
    const lineOf = (pos: number) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= pos) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    for (const rm of masked.matchAll(/\b(Query|Mutation|Subscription)\s*:\s*\{/g)) {
      const root = rm[1];
      const open = (rm.index ?? 0) + rm[0].length - 1;
      const close = matchClose(masked, open);
      // entradas de primer nivel: `orders: …,` / `order(…) { … }` / `async orders(…) { … }`
      let i = open + 1;
      while (i < close) {
        const km = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*(:|\()/.exec(masked.slice(i, close));
        if (!km) break;
        const start = i + km[0].length - km[0].trimStart().length;
        // fin de la entrada: la coma de primer nivel (o el cierre del bloque)
        let j = i + km[0].length - (km[2] === '(' ? 1 : 0);
        let depth = 0;
        for (; j < close; j++) {
          const c = masked[j];
          if (c === '(' || c === '{' || c === '[') depth++;
          else if (c === ')' || c === '}' || c === ']') depth--;
          else if (c === ',' && depth === 0) break;
        }
        const field = km[1];
        const label = `${root}.${field}`;
        if (!resolvers.has(label)) {
          let id = `${f.path}#${label}`;
          for (let n = 2; ids.has(id); n++) id = `${f.path}#${label}~${n}`;
          ids.add(id);
          const line = lineOf(start);
          const endLine = lineOf(j);
          const node: CodeNode = {
            id,
            name: field,
            label,
            kind: 'function',
            file: f.path,
            language: /\.(m|c)?jsx?$/i.test(f.path) ? 'javascript' : 'typescript',
            line,
            endLine,
            code: src.slice(starts[line], j).replace(/,\s*$/, ''),
            signature: `resolver ${label}`,
            exported: true,
          };
          resolvers.set(label, node);
          result.nodes.push(node);
          // funciones del proyecto que usa el resolver
          const body = masked.slice(start, j);
          for (const fn of jsFuncs)
            if (fn.name !== field && new RegExp(`(?<![\\w$.])${fn.name.replace(/[$]/g, '\\$')}\\s*\\(`).test(body))
              edges.push({ from: id, to: fn.id, kind: 'call', count: 1, line: lineOf(start) });
        }
        i = j + 1;
      }
    }
  }
  if (!resolvers.size) return;

  // operación -> resolver de cada campo raíz que selecciona
  for (const op of ops) {
    const root = ROOTS.find((r) => op.label.toLowerCase().startsWith(r.toLowerCase()));
    const code = op.code.replace(/#[^\n]*/g, '');
    const open = code.indexOf('{');
    if (!root || open < 0) continue;
    const close = matchClose(code, open);
    let depth = 0;
    for (let k = open + 1; k < close; k++) {
      const c = code[k];
      if (c === '{' || c === '(') depth++;
      else if (c === '}' || c === ')') depth--;
      else if (depth === 0 && /[A-Za-z_]/.test(c) && !/[\w.$@]/.test(code[k - 1])) {
        const fm = /^(?:([A-Za-z_]\w*)\s*:\s*)?([A-Za-z_]\w*)/.exec(code.slice(k));
        if (!fm) continue;
        const r = resolvers.get(`${root}.${fm[2]}`);
        if (r) edges.push({ from: op.id, to: r.id, kind: 'call', count: 1, line: op.line + code.slice(0, k).split('\n').length - 1 });
        k += fm[0].length - 1;
      }
    }
  }
  result.edges.push(...edges);
}
