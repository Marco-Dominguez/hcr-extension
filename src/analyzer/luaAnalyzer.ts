/**
 * Lua: funciones (`function f()`, `local function f()`, `f = function()`), tablas usadas como clases
 * (`function Cuenta:depositar()` / `function Cuenta.new()` / `Cuenta.x = function()`), herencia con
 * `setmetatable(Hija, { __index = Base })`, `Base:extend()` o `class(Base)`, y llamadas `obj:metodo()`, `M.f()`.
 * Usa el motor común (simpleEngine.ts).
 */
import { FileText } from './graphBuilder';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, keywordBlocks, maskWith, sameLength } from './simpleEngine';

export const maskLua = (src: string) =>
  maskWith(src, {
    block: [['--[==[', ']==]'], ['--[=[', ']=]'], ['--[[', ']]'], ['[==[', ']==]'], ['[=[', ']=]'], ['[[', ']]']],
    line: ['--'],
    quotes: ['"', "'"],
  });

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const blocks = keywordBlocks(m, { openers: ['function', 'if', 'do', 'repeat'], closer: 'end' })
    // `repeat … until` no usa `end`: se cierra en el `until`
    .filter((b) => b.kw !== 'repeat');
  const funcs: SFunc[] = [];
  const owners = new Map<string, { first: number; last: number }>();
  for (const b of blocks.filter((x) => x.kw === 'function')) {
    const after = m.slice(b.start + 8, b.start + 200);
    const lineStart = m.lastIndexOf('\n', b.start - 1) + 1;
    const before = m.slice(lineStart, b.start);
    let full: string | undefined;
    let sep = '.';
    const named = /^\s+([A-Za-z_][\w.]*?)(?:([.:])([A-Za-z_]\w*))?\s*\(/.exec(after);
    if (named) {
      full = named[2] ? `${named[1]}${named[2]}${named[3]}` : named[1];
      sep = named[2] ?? '.';
    } else {
      // `f = function(…)` / `local f = function(…)` / `M.f = function(…)` / `f = function` dentro de una tabla
      const asg = /(?:^|[\s,{;])(?:local\s+)?([A-Za-z_][\w.]*)\s*=\s*$/.exec(before);
      if (!asg) continue;
      full = asg[1];
    }
    const segs = full.split(/[.:]/);
    const name = segs.pop()!;
    const owner = segs.length ? segs[segs.length - 1] : undefined;
    const open = m.indexOf('(', b.start);
    const close = m.indexOf(')', open);
    const isLocalFunc = /^\s*local\s+$/.test(before);
    funcs.push({
      name,
      owner: owner ?? (isLocalFunc ? null : undefined),
      start: named ? (isLocalFunc ? lineStart + before.search(/\S/) : b.start) : lineStart + before.search(/\S/),
      end: b.end,
      bodyStart: close + 1,
      header: ft.src.slice(named ? b.start : lineStart, ft.src.indexOf('\n', b.start) < 0 ? undefined : ft.src.indexOf('\n', b.start)).trim(),
      params: m.slice(open + 1, close),
      self: sep === ':' ? 'self' : undefined,
    });
    if (owner) {
      const o = owners.get(owner) ?? { first: b.start, last: b.end };
      o.first = Math.min(o.first, b.start);
      o.last = Math.max(o.last, b.end);
      owners.set(owner, o);
    }
  }
  // dentro de `M = { f = function() … end }` las funciones son de M
  for (const t of m.matchAll(/(?:^|\n)[ \t]*(?:local\s+)?([A-Za-z_]\w*)\s*=\s*\{/g)) {
    const open = (t.index ?? 0) + t[0].length - 1;
    let depth = 0;
    let close = open;
    for (; close < m.length; close++) {
      if (m[close] === '{') depth++;
      else if (m[close] === '}' && --depth === 0) break;
    }
    const inside = funcs.filter((f) => f.owner === undefined && f.start > open && f.end < close);
    if (!inside.length) continue;
    for (const f of inside) f.owner = t[1];
    const o = owners.get(t[1]) ?? { first: open, last: close };
    o.last = Math.max(o.last, close);
    owners.set(t[1], o);
  }
  for (const f of funcs) if (f.owner === undefined) f.owner = null;

  const types: SType[] = [];
  for (const [name, o] of owners) {
    const decl = new RegExp(`(?:^|\\n)[ \\t]*(?:local\\s+)?${name}\\s*=\\s*([^\\n]*)`).exec(m);
    // módulos sin tabla declarada en el archivo (`function M.f` con M de otro lado): no se crea un tipo
    if (!decl) continue;
    const start = Math.min(o.first, decl.index + decl[0].indexOf(name));
    const src = ft.src;
    const bases: SType['bases'] = [];
    const base =
      new RegExp(`setmetatable\\(\\s*${name}\\s*,\\s*\\{\\s*__index\\s*=\\s*([A-Za-z_]\\w*)`).exec(m)?.[1] ??
      /setmetatable\(\s*\{\s*\}\s*,\s*\{\s*__index\s*=\s*([A-Za-z_]\w*)/.exec(decl[1])?.[1] ??
      /^([A-Za-z_]\w*)\s*[:.]\s*(?:new|extend|subclass)\s*\(/.exec(decl[1])?.[1] ??
      /^class\s*\(\s*([A-Za-z_]\w*)/.exec(decl[1])?.[1];
    if (base && base !== name) bases.push({ name: base, kind: 'extends' });
    types.push({
      name,
      kind: 'class',
      start,
      end: o.last,
      header: src.slice(decl.index, decl.index + decl[0].length).trim(),
      bases,
    });
  }
  return { types, funcs };
}

export const LUA: SDialect = {
  lang: 'lua',
  mask: maskLua,
  declare,
  // obj:metodo(…) -> obj.metodo(…); también obj:metodo "texto" / obj:metodo { … }
  normalize: (body) => sameLength(body, /([\w\])])\s*:\s*(?=[A-Za-z_]\w*\s*[("{])/g, (m) => m[1] + '.'),
  selfWords: ['self'],
};

export function analyzeLua(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, LUA);
}
