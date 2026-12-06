/**
 * Zig: `const X = struct { … }` (también `enum`, `union`, `opaque`) con sus campos `nombre: Tipo` y sus funciones
 * (`pub fn init(…) X`, `fn reservar(self: *Self, …)`), funciones sueltas, bloques `test "…" { }` y llamadas
 * `X.init(…)`, `self.campo.metodo(…)`, `try obj.metodo(…)`. `Self` es el tipo que lo contiene. Usa el motor común.
 */
import { maskBraces } from './declScanner';
import { FileText } from './graphBuilder';
import { blank } from './heuristic';
import { CodeGraph, NodeKind, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, braceBlock, closeParen } from './simpleEngine';

const typeName = (t: string) => /([A-Za-z_][\w]*)\s*$/.exec(t.replace(/[*?!\[\]]|\bconst\b/g, ' ').split('.').pop()!.trim())?.[1] ?? '';

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  for (const t of m.matchAll(/(?:^|\n)[ \t]*(?:pub\s+)?const\s+([A-Za-z_]\w*)\s*=\s*(?:extern\s+|packed\s+)?(struct|enum|union|opaque)\b[^{;]*\{/g)) {
    const start = (t.index ?? 0) + t[0].search(/\S/);
    const blk = braceBlock(m, start, false)!;
    // campos a nivel del struct (sin entrar en los cuerpos de las funciones)
    let body = m.slice(blk.open + 1, blk.close);
    for (let i = 0; i < 4; i++) body = body.replace(/\{[^{}]*\}/g, (s) => blank(s));
    const fields = [...body.matchAll(/(?:^|\n)[ \t]*([a-z_]\w*)\s*:\s*([^,=\n]+)/g)].map((f): [string, string] => [f[1], typeName(f[2])]).filter((f) => f[1]);
    const kind: NodeKind = t[2] === 'enum' ? 'enum' : t[2] === 'union' ? 'type' : 'struct';
    types.push({ name: t[1], kind, start, end: blk.close + 1, header: ft.src.slice(start, blk.open).trim(), fields });
  }
  for (const f of m.matchAll(/(?:^|\n)[ \t]*(?:pub\s+)?(?:(?:export|inline|extern|noinline)\s+)*fn\s+([A-Za-z_]\w*)\s*\(/g)) {
    const start = (f.index ?? 0) + f[0].search(/\S/);
    const open = (f.index ?? 0) + f[0].length - 1;
    const close = closeParen(m, open);
    const blk = braceBlock(m, close + 1);
    if (!blk) continue;
    funcs.push({
      name: f[1],
      start,
      end: blk.close + 1,
      bodyStart: blk.open + 1,
      header: ft.src.slice(start, blk.open).trim(),
      params: m.slice(open + 1, close),
      types: m.slice(open + 1, blk.open),
    });
  }
  for (const t of m.matchAll(/(?:^|\n)[ \t]*test\s+"[^"\n]*"\s*\{/g)) {
    const start = (t.index ?? 0) + t[0].search(/\S/);
    const blk = braceBlock(m, start, false)!;
    const name = /test\s+("[^"\n]*")/.exec(ft.src.slice(start, blk.open))?.[1] ?? '"test"';
    funcs.push({ name: `test ${name}`, owner: null, start, end: blk.close + 1, bodyStart: blk.open + 1, header: `test ${name}` });
  }
  return { types, funcs };
}

export const ZIG: SDialect = {
  lang: 'zig',
  mask: (s) => maskBraces(s, { charLiterals: true }),
  declare,
  selfWords: ['self'],
  selfType: 'Self',
  paramTypes: (p) => [...p.matchAll(/\b([a-z_]\w*)\s*:\s*([^,)]+)/g)].map((x): [string, string] => [x[1], typeName(x[2])]),
  localTypes: (body) => [
    ...[...body.matchAll(/\b(?:var|const)\s+([a-z_]\w*)\s*:\s*([^=;]+)=/g)].map((x): [string, string] => [x[1], typeName(x[2])]),
    // const s = Servicio{ .campo = … }
    ...[...body.matchAll(/\b(?:var|const)\s+([a-z_]\w*)\s*=\s*([A-Z]\w*)\s*\{/g)].map((x): [string, string] => [x[1], x[2]]),
  ],
};

export function analyzeZig(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, ZIG);
}
