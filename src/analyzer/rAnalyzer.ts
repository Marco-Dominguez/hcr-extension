/**
 * R: funciones (`f <- function(x) …`), clases R6 (`R6Class("X", inherit = Base, public = list(m = function() …))`,
 * `X$new()` va a `initialize`, `self$m()`), S4 (`setClass`, `setGeneric`, `setMethod`: una llamada a la genérica va a
 * todos sus métodos) y S3 (`area <- function(x) UseMethod("area")` enlaza con `area.circulo`). Las funciones pasadas por
 * nombre (`sapply(items, line_total)`) cuentan como llamadas. Usa el motor común.
 */
import { FileText } from './graphBuilder';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, braceBlock, closeParen, maskWith, sameLength } from './simpleEngine';

const maskR = (src: string) => maskWith(src, { line: ['#'], quotes: ['"', "'"] });
/** Texto de un string enmascarado en la misma posición del original. */
const strAt = (ft: FileText, from: number) => /^\s*["']([^"']*)["']/.exec(ft.src.slice(from))?.[1];

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const params = (p: string) => [...p.matchAll(/(?:^|,)\s*([A-Za-z_.][\w.]*)/g)].map((x) => x[1]);
  const assigned = (body: string) => [...body.matchAll(/(?<![\w.$@])([A-Za-z_.][\w.]*)\s*(?:<<?-|=(?!=))/g)].map((x) => x[1]);
  // clases R6
  for (const c of m.matchAll(/(?:^|\n)[ \t]*([A-Za-z_.][\w.]*)\s*(?:<-|=)\s*R6Class\s*\(/g)) {
    const start = (c.index ?? 0) + c[0].search(/\S/);
    const open = (c.index ?? 0) + c[0].length - 1;
    const close = closeParen(m, open);
    const inherit = /\binherit\s*=\s*([A-Za-z_.][\w.]*)/.exec(m.slice(open, close))?.[1];
    types.push({ name: c[1], kind: 'class', start, end: close + 1, header: ft.src.slice(start, open + 1) + '…)', bases: inherit ? [{ name: inherit, kind: 'extends' }] : [] });
  }
  // S4: setClass("X", representation(a = "T"), contains = "Base")
  for (const c of m.matchAll(/\bsetClass\s*\(/g)) {
    const open = (c.index ?? 0) + c[0].length - 1;
    const close = closeParen(m, open);
    const name = strAt(ft, open + 1);
    if (!name) continue;
    const text = ft.src.slice(open, close);
    const base = /\bcontains\s*=\s*["']([\w.]+)["']/.exec(text)?.[1];
    const fields = [...text.matchAll(/\b([A-Za-z_.][\w.]*)\s*=\s*["']([\w.]+)["']/g)].filter((f) => f[1] !== 'contains').map((f): [string, string] => [f[1], f[2]]);
    types.push({ name, kind: 'class', start: c.index ?? 0, end: close + 1, header: `setClass("${name}")`, bases: base ? [{ name: base, kind: 'extends' }] : [], fields });
  }
  // S4: setGeneric("f", …) y setMethod("f", "Clase", function(x) …)
  for (const c of m.matchAll(/\b(setGeneric|setMethod)\s*\(/g)) {
    const open = (c.index ?? 0) + c[0].length - 1;
    const close = closeParen(m, open);
    const name = strAt(ft, open + 1);
    if (!name) continue;
    const cls = c[1] === 'setMethod' ? strAt(ft, m.indexOf(',', open) + 1) : undefined;
    const fn = m.indexOf('function', open);
    const pOpen = fn >= 0 && fn < close ? m.indexOf('(', fn) : -1;
    const pClose = pOpen >= 0 ? closeParen(m, pOpen) : open;
    funcs.push({
      name,
      owner: cls ?? null,
      label: cls ? `${cls}.${name}` : `${name} (genérica)`,
      start: c.index ?? 0,
      end: close + 1,
      bodyStart: pClose + 1,
      header: ft.src.slice(c.index ?? 0, ft.src.indexOf('\n', c.index ?? 0)).trim(),
      params: pOpen >= 0 ? m.slice(pOpen + 1, pClose) : '',
      global: true,
      bound: pOpen >= 0 ? params(m.slice(pOpen + 1, pClose)) : [],
    });
  }
  // f <- function(x) { … }  /  m = function(x) …  (también dentro de las listas de R6)
  for (const f of m.matchAll(/(?:^|[\n;{(,])[ \t]*([A-Za-z_.][\w.]*)\s*(?:<<?-|=)\s*function\s*\(/g)) {
    const start = (f.index ?? 0) + f[0].search(/[A-Za-z_.]/);
    const open = (f.index ?? 0) + f[0].length - 1;
    const close = closeParen(m, open);
    const after = m.slice(close + 1);
    let end: number;
    let bodyStart = close + 1;
    if (/^\s*\{/.test(after)) {
      const blk = braceBlock(m, close + 1, false)!;
      end = blk.close + 1;
      bodyStart = blk.open + 1;
    } else {
      const nl = m.indexOf('\n', close);
      end = nl < 0 ? m.length : nl;
    }
    const owner = types.find((t) => t.start < start && t.end > end);
    funcs.push({
      name: f[1],
      kind: owner && f[1] === 'initialize' ? 'constructor' : undefined,
      start,
      end,
      bodyStart,
      header: ft.src.slice(start, close + 1).replace(/\s+/g, ' '),
      params: m.slice(open + 1, close),
      bound: [...params(m.slice(open + 1, close)), ...assigned(m.slice(bodyStart, end))],
    });
  }
  return { types, funcs };
}

export const R: SDialect = {
  lang: 'r',
  mask: maskR,
  declare,
  // los puntos son parte de los nombres (`line.total`): para el índice, `line_total`
  key: (s) => s.replace(/(?<=[\w])\.(?=[\w])/g, '_'),
  // obj$m() / obj@slot -> obj.m(); pkg::f() -> f()
  normalize: (body) => sameLength(sameLength(body, /[A-Za-z_][\w.]*:::?/g, () => ''), /\$|@/g, () => '.'),
  selfWords: ['self', 'private'],
  bareCalls: true,
  dispatchAll: true,
  // S3: una genérica con UseMethod("f") llama a f.clase
  post: ({ g, idx, key }) => {
    for (const n of g.nodes) {
      if (n.kind !== 'function' || !/\bUseMethod\s*\(/.test(n.code)) continue;
      for (const [k, ids] of idx.functions) if (k.startsWith(key(n.name) + '_')) for (const id of ids) g.edge(n.id, id, 'call', n.line);
    }
  },
};

export function analyzeR(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, R);
}
