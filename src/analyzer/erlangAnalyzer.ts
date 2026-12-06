/**
 * Erlang: cada `-module(x).` es un contenedor; las funciones (todas sus cláusulas, hasta el `.` final) son sus
 * miembros; `-record(r, {…})` es una estructura (y `#r{}` la usa); `-callback` en un módulo lo vuelve interfaz y
 * `-behaviour(x).` lo implementa. Llamadas `f(…)`, `mod:f(…)`, `?MODULE:f(…)` y referencias `fun f/1`, `fun m:f/2`.
 * Usa el motor común.
 */
import { FileText, baseName } from './graphBuilder';
import { CallSite } from './heuristic';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, maskWith, sameLength } from './simpleEngine';

export const maskErlang = (src: string) =>
  maskWith(src, {
    line: ['%'],
    quotes: ['"'],
    // `$x` es un carácter (también `$"` y `$%`)
    keep: (s, i) => (s[i] === '$' && i + 1 < s.length ? 2 : 0),
  });

/** Fin de una forma: el `.` seguido de espacio o fin de texto (no `1.5` ni `R#r.campo`). */
function formEnd(m: string, from: number): number {
  const re = /\.(?=\s|$)/g;
  re.lastIndex = from;
  const e = re.exec(m);
  return e ? e.index + 1 : m.length;
}

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const modName = /^-module\(\s*([a-z]\w*)\s*\)/m.exec(m)?.[1] ?? baseName(ft.file).replace(/\.\w+$/, '');
  const behaviours = [...m.matchAll(/^-behaviou?r\(\s*([a-z]\w*)\s*\)/gm)].map((b) => ({ name: b[1], kind: 'implements' as const }));
  const callbacks = [...m.matchAll(/^-callback\s+([a-z]\w*)\s*\(/gm)];
  types.push({ name: modName, kind: callbacks.length ? 'interface' : 'class', start: 0, end: m.length, header: `-module(${modName}).`, bases: behaviours });
  // -record(order, {id, items = [] :: [item()], total = 0}).
  for (const r of m.matchAll(/^-record\(\s*([a-z]\w*)\s*,/gm)) {
    const end = formEnd(m, r.index ?? 0);
    const body = m.slice(r.index ?? 0, end);
    const fields = [...body.matchAll(/[{,]\s*([a-z]\w*)\s*(?:=[^,:}]*)?(?:::\s*#?([a-z]\w*)\b)?/g)].filter((f) => f[2]).map((f): [string, string] => [f[1], f[2]]);
    types.push({ name: r[1], label: `#${r[1]}`, kind: 'struct', start: r.index ?? 0, end, header: ft.src.slice(r.index ?? 0, ft.src.indexOf('\n', r.index ?? 0)).trim(), fields });
  }
  // callbacks de un behaviour propio: métodos sin cuerpo
  for (const c of callbacks) {
    const end = formEnd(m, c.index ?? 0);
    funcs.push({ name: c[1], owner: modName, start: c.index ?? 0, end, bodyStart: end, header: ft.src.slice(c.index ?? 0, end).replace(/\s+/g, ' ') });
  }
  // funciones: cláusulas `nombre(Args) [when …] ->` en columna 0, unidas mientras siga el mismo nombre
  let last: SFunc | undefined;
  for (const f of m.matchAll(/^([a-z]\w*|'[^']*')\s*\(/gm)) {
    const start = f.index ?? 0;
    if (last && start < last.end) continue;
    const end = formEnd(m, start);
    const name = f[1];
    if (last && last.name === name && /;\s*$/.test(m.slice(last.start, start).trimEnd())) {
      last.end = end;
      continue;
    }
    const head = m.slice(start, m.indexOf('->', start) < 0 ? end : m.indexOf('->', start));
    last = {
      name,
      owner: modName,
      start,
      end,
      bodyStart: start + head.length,
      header: ft.src.slice(start, start + head.length).replace(/\s+/g, ' ').trim(),
      params: head.slice(head.indexOf('(') + 1, head.lastIndexOf(')')),
      // records en los patrones de la cabecera: `f(#item{price = P})` usa #item
      types: (head.match(/#[a-z]\w*/g) ?? []).map((r) => r.slice(1)).join(' '),
    };
    funcs.push(last);
  }
  return { types, funcs };
}

/** `fun f/1` y `fun m:f/2`: referencias a funciones. */
function funRefs(body: string, offset: number): CallSite[] {
  return [...body.matchAll(/\bfun\s+(?:([a-z]\w*)\s*\.\s*)?([a-z]\w*)\s*\/\s*\d/g)].map((r) => ({
    chain: r[1] ? [r[1]] : [],
    name: r[2],
    isNew: false,
    pos: offset + (r.index ?? 0),
  }));
}

export const ERLANG: SDialect = {
  lang: 'erlang',
  mask: maskErlang,
  declare,
  // mod:f(…) -> mod.f(…); ?MODULE:f(…) -> llamada local
  normalize: (body) => sameLength(sameLength(body, /\?MODULE\s*:/g, () => ''), /([A-Za-z_]\w*)\s*:\s*(?=[a-z]\w*\s*[(/])/g, (x) => x[1] + '.'),
  selfWords: [],
  extraCalls: funRefs,
  usesTypes: (body) => [...body.matchAll(/#([a-z]\w*)\s*[{.]/g)].map((r) => r[1]),
};

export function analyzeErlang(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, ERLANG);
}
