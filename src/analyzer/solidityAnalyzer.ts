/**
 * Solidity: `contract` / `abstract contract` / `library` (clases), `interface`, `struct` y `enum`; herencia `is A, B`;
 * funciones, `constructor`, `modifier` (una función que lo usa en su cabecera lo «llama»), `fallback` / `receive`;
 * variables de estado como campos (`IInventory public inventory;`) y llamadas `inventory.reserve(…)`,
 * `IInventory(addr).reserve(…)`, `new Shop(…)`, `super.f()`, `Lib.f()`. Usa el motor común.
 */
import { maskBraces } from './declScanner';
import { FileText } from './graphBuilder';
import { blank } from './heuristic';
import { CodeGraph, NodeKind, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, braceBlock, closeParen } from './simpleEngine';

const VISIBILITY = /\b(public|private|internal|external|view|pure|payable|virtual|override(?:\([^)]*\))?|returns\s*\([^)]*\)|memory|storage|calldata|immutable|constant)\b/g;

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  for (const t of m.matchAll(/(?:^|\n)[ \t]*(?:abstract\s+)?(contract|interface|library|struct|enum)\s+([A-Za-z_]\w*)([^{;]*)\{/g)) {
    const start = (t.index ?? 0) + t[0].search(/\S/);
    const blk = braceBlock(m, start, false)!;
    const kind: NodeKind = t[1] === 'interface' ? 'interface' : t[1] === 'struct' ? 'struct' : t[1] === 'enum' ? 'enum' : 'class';
    const bases = (/\bis\s+([\s\S]+)$/.exec(t[3])?.[1] ?? '')
      .split(',')
      .map((b) => /([A-Za-z_]\w*)/.exec(b)?.[1])
      .filter((b): b is string => !!b)
      .map((name) => ({ name, kind: 'extends' as const }));
    // variables de estado y campos de structs: `Tipo [visibilidad] nombre [= …];` (sin los cuerpos de las funciones)
    let body = m.slice(blk.open + 1, blk.close);
    for (let i = 0; i < 4; i++) body = body.replace(/\{[^{}]*\}/g, (s) => blank(s));
    const fields = [...body.matchAll(/(?:^|[;\n])[ \t]*([A-Za-z_]\w*)(?:\[\])?\s+(?:(?:public|private|internal|immutable|constant|override)\s+)*([a-z_]\w*)\s*(?:=[^;]*)?;/g)]
      .filter((f) => !/^(return|emit|delete|using|event|error|uint\d*|int\d*|address|bool|string|bytes\d*|mapping)$/.test(f[1]))
      .map((f): [string, string] => [f[2], f[1]]);
    types.push({ name: t[2], kind, start, end: blk.close + 1, header: ft.src.slice(start, blk.open).replace(/\s+/g, ' ').trim(), bases, fields });
  }
  for (const f of m.matchAll(/(?:^|[\n;{}])[ \t]*(function\s+([A-Za-z_]\w*)|constructor|modifier\s+([A-Za-z_]\w*)|fallback|receive)\s*\(/g)) {
    const start = (f.index ?? 0) + f[0].indexOf(f[1]);
    const open = (f.index ?? 0) + f[0].length - 1;
    const close = closeParen(m, open);
    const blk = braceBlock(m, close + 1);
    const isCtor = f[1] === 'constructor';
    const name = f[2] ?? f[3] ?? f[1];
    const headerEnd = blk ? blk.open : m.indexOf(';', close) + 1;
    funcs.push({
      name,
      kind: isCtor ? 'constructor' : undefined,
      start,
      end: blk ? blk.close + 1 : headerEnd,
      // la cabecera entra en el cuerpo: sus modificadores (`onlyOwner`) cuentan como llamadas
      bodyStart: close + 1,
      header: ft.src.slice(start, headerEnd).replace(/\s+/g, ' ').trim(),
      params: m.slice(open + 1, close),
      types: m.slice(open + 1, headerEnd).replace(VISIBILITY, (s) => (s.startsWith('returns') ? s : blank(s))),
      bound: [...m.slice(open + 1, close).matchAll(/\b([a-z_]\w*)\s*(?:,|$)/g)].map((p) => p[1]),
    });
  }
  return { types, funcs };
}

export const SOLIDITY: SDialect = {
  lang: 'solidity',
  mask: (s) => maskBraces(s, { singleQuoteStrings: true }),
  declare,
  selfWords: ['this'],
  newKeyword: true,
  bareCalls: true,
  paramTypes: (p) => [...p.matchAll(/\b([A-Za-z_]\w*)(?:\[\])?\s+(?:(?:memory|storage|calldata|payable)\s+)?([a-z_]\w*)\s*(?=,|$)/g)].map((x): [string, string] => [x[2], x[1]]),
  localTypes: (body) => [...body.matchAll(/\b([A-Z]\w*)(?:\[\])?\s+(?:(?:memory|storage|calldata)\s+)?([a-z_]\w*)\s*=/g)].map((x): [string, string] => [x[2], x[1]]),
};

export function analyzeSolidity(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, SOLIDITY);
}
