/**
 * Julia: `struct` / `mutable struct` (campos `x::T`, `<: Base`), `abstract type` (como interfaz), `module`, funciones
 * `function f(…) … end` y de una línea `f(x) = …`, constructores (funciones con el nombre del struct). Como Julia usa
 * despacho múltiple, cada método se muestra como `f(::Tipo)` y una llamada a `f` va a todos sus métodos. Las funciones
 * pasadas por nombre (`sum(subtotal, items)`) y `f.(x)` también cuentan. Usa el motor común.
 */
import { FileText } from './graphBuilder';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, closeParen, keywordBlocks, maskWith, sameLength } from './simpleEngine';

export const maskJulia = (src: string) =>
  maskWith(src, { block: [['#=', '=#', true]], line: ['#'], triple: ['"""'], quotes: ['"'], shortChar: true });

const OPENERS = ['function', 'macro', 'module', 'baremodule', 'mutable struct', 'struct', 'abstract type', 'primitive type', 'if', 'for', 'while', 'let', 'begin', 'quote', 'try', 'do'];

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const blocks = keywordBlocks(m, {
    openers: OPENERS,
    closer: 'end',
    // `a[end]`, comprensiones `[x for x in xs]` y `(if … end)` en línea
    ignore: (kw, _pos, depth) => (kw === 'end' && depth.square > 0) || ((kw === 'for' || kw === 'if') && (depth.paren > 0 || depth.square > 0)),
  });
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const structs = new Set<string>();
  for (const b of blocks) {
    const header = m.slice(b.start, m.indexOf('\n', b.start) < 0 ? m.length : m.indexOf('\n', b.start));
    if (b.kw === 'module' || b.kw === 'baremodule') {
      const name = /^\w+\s+([A-Za-z_]\w*)/.exec(header)?.[1];
      if (name) types.push({ name, kind: 'class', start: b.start, end: b.end, header: header.trim() });
    } else if (b.kw === 'struct' || b.kw === 'mutable struct' || b.kw === 'abstract type' || b.kw === 'primitive type') {
      const h = /^(?:mutable\s+)?(?:struct|abstract\s+type|primitive\s+type)\s+([A-Za-z_]\w*)(?:\{[^}]*\})?(?:\s*<:\s*([A-Za-z_][\w.]*))?/.exec(header);
      if (!h) continue;
      const abstract = b.kw === 'abstract type';
      const body = m.slice(b.start + header.length, b.end - 3);
      const fields = [...body.matchAll(/(?:^|\n)[ \t]*([a-z_]\w*)\s*::\s*([A-Za-z_][\w.]*)/g)].map((f): [string, string] => [f[1], f[2].split('.').pop()!]);
      if (!abstract) structs.add(h[1]);
      types.push({
        name: h[1],
        kind: abstract ? 'interface' : 'struct',
        start: b.start,
        end: b.end,
        header: header.trim(),
        bases: h[2] ? [{ name: h[2].split('.').pop()!, kind: 'implements' }] : [],
        fields,
      });
    }
  }
  const fnBlocks = blocks.filter((b) => b.kw === 'function');
  const add = (start: number, end: number, rawName: string, open: number, close: number, bodyStart: number) => {
    const name = rawName.split('.').pop()!;
    const params = m.slice(open + 1, close);
    const first = /^\s*[a-z_]?\w*\s*::\s*([A-Za-z_][\w.]*)/.exec(params.split(/[,;]/)[0])?.[1];
    const isCtor = structs.has(name);
    const mod = types.find((t) => t.kind === 'class' && t.start < start && t.end > end);
    funcs.push({
      name,
      label: !isCtor && first ? `${name}(::${first.split('.').pop()})` : undefined,
      kind: isCtor ? 'constructor' : 'function',
      owner: isCtor ? name : mod ? mod.name : null,
      global: true,
      start,
      end,
      bodyStart,
      header: ft.src.slice(start, close + 1).replace(/\s+/g, ' '),
      params,
      types: params,
      bound: [
        ...[...params.matchAll(/(?:^|[,;(])\s*([a-z_]\w*)/g)].map((p) => p[1]),
        ...[...m.slice(bodyStart, end).matchAll(/(?<![\w.])([a-z_]\w*)\s*=(?!=)|\bfor\s+([a-z_]\w*)\s+in\b|\b([a-z_]\w*)\s*->/g)].map((p) => p[1] ?? p[2] ?? p[3]),
      ],
    });
  };
  for (const b of fnBlocks) {
    const h = /^function\s+([A-Za-z_][\w.!]*)\s*(?:\{[^}]*\})?\s*\(/.exec(m.slice(b.start, b.start + 300));
    if (!h) continue; // anónima: function (x) … end
    const open = b.start + h[0].length - 1;
    const close = closeParen(m, open);
    add(b.start, b.end, h[1], open, close, close + 1);
  }
  // f(x) = …  (de una línea, fuera de otras funciones)
  for (const f of m.matchAll(/(?:^|\n)[ \t]*([A-Za-z_][\w.!]*)\s*(?:\{[^}]*\})?\s*\(/g)) {
    const start = (f.index ?? 0) + f[0].search(/\S/);
    if (fnBlocks.some((b) => b.start <= start && b.end > start)) continue;
    const open = (f.index ?? 0) + f[0].length - 1;
    const close = closeParen(m, open);
    const after = /^\s*(?:::\s*[\w{}.]+\s*)?(?:where\s+(?:\{[^}]*\}|\w+(?:\s*<:\s*[\w.]+)?)\s*)?=(?![=>])/.exec(m.slice(close + 1, close + 200));
    if (!after || /^(if|for|while|return|elseif)$/.test(f[1])) continue;
    const nl = m.indexOf('\n', close);
    add(start, nl < 0 ? m.length : nl, f[1], open, close, close + 1 + after[0].length);
  }
  return { types, funcs };
}

export const JULIA: SDialect = {
  lang: 'julia',
  mask: maskJulia,
  declare,
  // `reserve!` -> `reserve_` para el índice y el texto
  key: (s) => s.replace(/(?<=\w)!/g, '_'),
  // f.(x) -> f (x)
  normalize: (body) => sameLength(body, /(\w)\.\(/g, (x) => x[1] + ' ('),
  selfWords: [],
  bareCalls: true,
  dispatchAll: true,
  paramTypes: (p) => [...p.matchAll(/\b([a-z_]\w*)\s*::\s*([A-Za-z_][\w.]*)/g)].map((x): [string, string] => [x[1], x[2].split('.').pop()!]),
  localTypes: (body) => [...body.matchAll(/\b([a-z_]\w*)\s*::\s*([A-Z]\w*)\s*=/g)].map((x): [string, string] => [x[1], x[2]]),
};

export function analyzeJulia(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, JULIA);
}
