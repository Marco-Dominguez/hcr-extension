/**
 * Objective-C: `@interface` / `@implementation` / `@protocol` (el .h y el .m se unen por nombre, igual que las
 * categorías), métodos `- (T)reserva:(id)x cantidad:(int)n`, propiedades e ivars como campos, funciones de C y mensajes
 * `[obj reserva:x cantidad:2]`, `[[Tipo alloc] initCon:…]`, `[super …]`, `self.campo`. Usa el motor común.
 */
import { maskBraces } from './declScanner';
import { FileText } from './graphBuilder';
import { CallSite } from './heuristic';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, braceBlock } from './simpleEngine';

const C_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'sizeof', 'else', 'do', 'case', 'catch', '@catch', 'synchronized']);

/** Selector de una cabecera de método a partir del nombre: `reserve:quantity:` o `total`. */
function selectorOf(rest: string, first: string): string {
  if (!/^\s*:/.test(rest)) return first;
  const parts = [first];
  for (const m of rest.matchAll(/\)\s*\w+\s+(\w+)\s*:/g)) parts.push(m[1]);
  return parts.join(':') + ':';
}

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const containers: Array<{ start: number; end: number }> = [];
  const re = /@(interface|implementation|protocol)\s+([A-Za-z_]\w*)\s*(?:\(\s*(\w*)\s*\))?\s*(?::\s*([A-Za-z_]\w*))?\s*(?:<([^>]*)>)?/g;
  for (const c of m.matchAll(re)) {
    const start = c.index ?? 0;
    const after = m.slice(start + c[0].length).trimStart();
    if (c[1] === 'protocol' && after.startsWith(';')) continue; // declaración adelantada
    const endAt = m.indexOf('@end', start);
    const end = endAt < 0 ? m.length : endAt + 4;
    containers.push({ start, end });
    const name = c[2];
    const bases: SType['bases'] = [];
    if (c[4]) bases.push({ name: c[4], kind: 'extends' });
    for (const p of (c[5] ?? '').split(',').map((s) => s.trim()).filter(Boolean)) bases.push({ name: p, kind: 'implements' });
    const body = m.slice(start, end);
    const fields: Array<[string, string]> = [];
    for (const p of body.matchAll(/@property\s*(?:\([^)]*\))?\s*(?:id\s*<\s*(\w+)\s*>|(\w+))[^;]*?\b(\w+)\s*;/g)) {
      const t = p[1] ?? p[2];
      fields.push([p[3], t], [`_${p[3]}`, t]);
    }
    // ivars: `{ Inventory *_inventory; }` justo después de la cabecera
    const ivars = /^\s*\{([^}]*)\}/.exec(m.slice(start + c[0].length));
    if (ivars) for (const v of ivars[1].matchAll(/(?:id\s*<\s*(\w+)\s*>|\b([A-Z]\w*)\s*\*)\s*(\w+)\s*;/g)) fields.push([v[3], v[1] ?? v[2]]);
    types.push({
      name,
      kind: c[1] === 'protocol' ? 'interface' : 'class',
      start,
      end,
      header: ft.src.slice(start, start + c[0].length).trim(),
      bases,
      fields,
      merge: true,
    });
    // métodos: con cuerpo en @implementation; en @protocol, solo la declaración
    for (const mm of body.matchAll(/(?:^|\n)[ \t]*([-+])\s*\(([^)]*)\)\s*([A-Za-z_]\w*)([^{;]*)/g)) {
      const at = start + (mm.index ?? 0) + mm[0].indexOf(mm[1]);
      const headerEnd = start + (mm.index ?? 0) + mm[0].length;
      const sel = selectorOf(mm[4], mm[3]);
      const blk = c[1] === 'implementation' ? braceBlock(m, headerEnd) : undefined;
      if (c[1] === 'implementation' && !blk) continue;
      if (c[1] === 'interface') continue; // la implementación aporta el bloque
      funcs.push({
        name: sel,
        owner: name,
        start: at,
        end: blk ? blk.close + 1 : headerEnd,
        bodyStart: blk ? blk.open + 1 : headerEnd,
        header: ft.src.slice(at, headerEnd).replace(/\s+/g, ' ').trim(),
        params: mm[4],
        types: `${mm[2]} ${mm[4].replace(/\)\s*\w+/g, ')')}`,
      });
    }
  }
  // funciones de C fuera de los contenedores
  for (const f of m.matchAll(/(?:^|\n)[ \t]*(?:(?:static|inline|extern)\s+)*[A-Za-z_][\w\s*]*?[\s*]([A-Za-z_]\w*)\s*\(([^;{)]*)\)\s*\{/g)) {
    const at = (f.index ?? 0) + (f[0].startsWith('\n') ? 1 : 0);
    if (C_KEYWORDS.has(f[1]) || containers.some((c) => at > c.start && at < c.end)) continue;
    const blk = braceBlock(m, at + f[0].length - 1 - (f[0].startsWith('\n') ? 1 : 0));
    if (!blk) continue;
    funcs.push({
      name: f[1],
      owner: null,
      start: at + /\S/.exec(f[0].replace(/^\n/, ''))!.index,
      end: blk.close + 1,
      bodyStart: blk.open + 1,
      params: f[2],
      types: f[2],
    });
  }
  return { types, funcs };
}

/** Mensajes `[receptor selector:arg otro:arg]`. */
function messages(body: string, offset: number): CallSite[] {
  const out: CallSite[] = [];
  const closeOf = (open: number) => {
    let depth = 0;
    for (let i = open; i < body.length; i++) {
      if (body[i] === '[' || body[i] === '(') depth++;
      else if ((body[i] === ']' || body[i] === ')') && --depth === 0) return i;
    }
    return -1;
  };
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '[') continue;
    // subíndices (a[i], f()[0]) y literales @[…] no son mensajes
    let k = i - 1;
    while (k >= 0 && /\s/.test(body[k])) k--;
    if (k >= 0 && (body[k] === '@' || body[k] === ')' || body[k] === ']')) continue;
    if (k >= 0 && /\w/.test(body[k])) {
      const w = /(\w+)$/.exec(body.slice(Math.max(0, k - 20), k + 1))?.[1] ?? '';
      if (!/^(return|case|else|in|do)$/.test(w)) continue;
    }
    const close = closeOf(i);
    if (close < 0) continue;
    const inner = body.slice(i + 1, close);
    let chain: string[] = [];
    let opaque = false;
    let rest: string;
    if (/^\s*\[/.test(inner)) {
      const nOpen = i + 1 + inner.indexOf('[');
      const nClose = closeOf(nOpen);
      const nested = body.slice(nOpen + 1, nClose);
      const alloc = /^\s*([A-Za-z_]\w*)\s+(alloc|new)\s*$/.exec(nested);
      if (alloc) chain = [alloc[1]];
      else opaque = true;
      rest = body.slice(nClose + 1, close);
    } else {
      const r = /^\s*([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s+/.exec(inner);
      if (!r) continue;
      chain = r[1].split(/\s*\.\s*/);
      rest = inner.slice(r[0].length);
    }
    // selector a nivel superior (sin entrar en corchetes o paréntesis anidados)
    let flat = '';
    let depth = 0;
    for (const ch of rest) {
      if (ch === '[' || ch === '(' || ch === '{') depth++;
      else if (ch === ']' || ch === ')' || ch === '}') depth--;
      else if (depth === 0) flat += ch;
      if (depth > 0) flat += ' ';
    }
    const unary = /^\s*([A-Za-z_]\w*)\s*$/.exec(flat);
    const parts = unary ? [] : [...flat.matchAll(/([A-Za-z_]\w*)\s*:/g)].map((p) => p[1]);
    const name = unary ? unary[1] : parts.length ? parts.join(':') + ':' : undefined;
    if (!name) continue;
    const pos = offset + i + 1 + inner.search(/\S/);
    out.push({ chain: opaque ? [] : chain, name, isNew: false, pos, opaqueReceiver: opaque });
  }
  return out;
}

export const OBJC: SDialect = {
  lang: 'objc',
  mask: (s) => maskBraces(s, { charLiterals: true }),
  declare,
  selfWords: ['self'],
  dottedCalls: true,
  paramTypes: (p) => [...p.matchAll(/:\s*\(\s*(?:id\s*<\s*(\w+)\s*>|(\w+))[^)]*\)\s*(\w+)/g)].map((m) => [m[3], m[1] ?? m[2]]),
  localTypes: (body) => [
    ...[...body.matchAll(/\b([A-Z]\w*)\s*\*\s*(\w+)\s*(?:=|\bin\b)/g)].map((m): [string, string] => [m[2], m[1]]),
    ...[...body.matchAll(/\bid\s*<\s*(\w+)\s*>\s*(\w+)/g)].map((m): [string, string] => [m[2], m[1]]),
  ],
  extraCalls: messages,
};

export function analyzeObjc(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, OBJC);
}

/** ¿Un .h es de Objective-C? */
export function isObjcHeader(text: string): boolean {
  return /^\s*(@interface|@protocol|@implementation|#import\s*<Foundation)/m.test(text);
}
