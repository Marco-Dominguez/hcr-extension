/**
 * Rust: usa el motor de declaraciones (declScanner.ts).
 * Particularidades: `struct`, `enum`, `trait`; los métodos viven en bloques `impl Tipo`
 * e `impl Trait for Tipo` (que además marca que Tipo implementa Trait); `Tipo::new()` y
 * `Self::…` son llamadas a funciones asociadas; las llamadas sin receptor nunca son
 * métodos; lifetimes (`'a`), raw strings y macros (`println!`) no confunden al análisis.
 */
import { DeclDialect, analyzeDecls, maskBraces } from './declScanner';
import { mainTypeName, matchClose } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

const lastSegment = (s: string) => s.split('::').pop()!.replace(/<[\s\S]*$/, '');

export const RUST: DeclDialect = {
  lang: 'rust',
  mask: (s) => maskBraces(s, { rustRaw: true, charLiterals: true, nestedComments: true }),
  typeRe: /(?:^|\n)[ \t]*(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?(struct|enum|trait|impl|union|mod)\b(?:\s*<[^>{]*>)?(?:\s+([A-Za-z_][\w:]*))?/g,
  typeKind: (kw) => (kw === 'impl' || kw === 'mod' ? 'members' : kw === 'enum' ? 'enum' : kw === 'trait' ? 'interface' : 'struct'),
  membersTarget: (kw, name, header) => {
    if (kw !== 'impl' || !name) return { bases: [] };
    const forType = /\bfor\s+&?(?:dyn\s+)?([A-Za-z_][\w:]*)/.exec(header);
    return forType ? { target: lastSegment(forType[1]), bases: [lastSegment(name)] } : { target: lastSegment(name), bases: [] };
  },
  basesOf: (header) => {
    const h = header.trim();
    if (!h.startsWith(':')) return [];
    return h
      .slice(1)
      .split(/\bwhere\b|\{/)[0]
      .split('+')
      .map((b) => mainTypeName(b) ?? '')
      .filter((b) => b && b !== 'Sized' && !b.startsWith("'"))
      .map((name) => ({ name, kind: 'extends' as const }));
  },
  funcRe: /(?<![\w.])(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*fn\s+()([A-Za-z_]\w*)/g,
  fieldRe: /(?:^|[\n{,])[ \t]*(?:pub(?:\([^)]*\))?\s+)?([a-z_]\w*)\s*:\s*([^,\n}]+)/g,
  localRe: /\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\s*(?::\s*([^=;]+?))?\s*=\s*([^;\n]*)/g,
  selfWords: ['self'],
  selfType: 'Self',
  bareCallsAreMethods: false,
  exprBodies: false,
  normalize: (body) => body.replace(/::/g, ' .'),
  isPublic: (h) => /\bpub\b/.test(h),
};

export function analyzeRust(files: SourceFile[]): CodeGraph {
  // módulos del proyecto: archivos (`billing.rs`, `billing/mod.rs`) y `mod x { … }` / `mod x;`
  const mods = new Set(['crate', 'self', 'super']);
  for (const f of files) {
    const parts = f.path.replace(/\\/g, '/').split('/');
    const base = parts.pop()!.replace(/\.rs$/, '');
    mods.add(base === 'mod' || base === 'lib' || base === 'main' ? (parts.pop() ?? base) : base);
    for (const m of f.text.matchAll(/\bmod\s+([a-z_]\w*)\s*[;{]/g)) mods.add(m[1]);
  }
  const dialect: DeclDialect = {
    ...RUST,
    // `crate::billing::compute(` -> `compute(`; `billing::Invoice::new(` -> `Invoice .new(` (mismas posiciones).
    // Rutas de crates externos (`std::fs::read`) se dejan: no deben caer en una función propia del mismo nombre.
    normalize: (body) =>
      body
        .replace(/\b(?:[a-z_]\w*\s*::\s*)+/g, (path) => (mods.has(path.split('::')[0].trim()) ? ' '.repeat(path.length) : path))
        .replace(/::/g, ' .'),
    useAliases: (masked) =>
      [...masked.matchAll(/\buse\s+[\w:]*?(?:::)?([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)\s*;/g)].map((m) => [m[2], m[1]] as [string, string]),
  };
  return rustMacros(analyzeDecls(files, dialect), files);
}

/**
 * Macros declarativas propias: cada `macro_rules! nombre { … }` es un bloque y `nombre!(…)` / `nombre![…]` /
 * `nombre! { … }` es una llamada; las funciones que se llaman dentro de las reglas de la macro cuentan desde ella.
 * Las macros de la biblioteca (`vec!`, `println!`…) no se dibujan; lo que va en sus argumentos sí cuenta.
 */
function rustMacros(g: CodeGraph, files: SourceFile[]): CodeGraph {
  const macros = new Map<string, CodeNode>();
  const extra: CodeNode[] = [];
  for (const f of files) {
    const src = f.text.replace(/\r\n?/g, '\n');
    const masked = RUST.mask(src);
    for (const m of masked.matchAll(/(?:^|\n)([ \t]*(?:#\[macro_export\]\s*)?)macro_rules!\s*([A-Za-z_]\w*)\s*\{/g)) {
      const start = (m.index ?? 0) + (m[0].length - m[0].trimStart().length);
      const open = (m.index ?? 0) + m[0].length - 1;
      const close = matchClose(masked, open);
      const line = src.slice(0, start).split('\n').length - 1;
      const endLine = src.slice(0, close).split('\n').length - 1;
      let id = `${f.path}#${m[2]}!`;
      for (let i = 2; g.nodes.some((n) => n.id === id); i++) id = `${f.path}#${m[2]}!~${i}`;
      const node: CodeNode = {
        id,
        name: `${m[2]}!`,
        label: `${m[2]}!`,
        kind: 'function',
        file: f.path,
        language: 'rust',
        line,
        endLine,
        code: src.slice(src.lastIndexOf('\n', start - 1) + 1, close + 1),
        signature: `macro_rules! ${m[2]}`,
        exported: /#\[macro_export\]/.test(src.slice(Math.max(0, start - 40), start + 20)),
      };
      if (!macros.has(m[2])) macros.set(m[2], node);
      extra.push(node);
    }
  }
  if (!macros.size) return g;
  const fns = g.nodes.filter((n) => n.kind === 'function' || n.kind === 'method');
  const byName = new Map<string, CodeNode[]>();
  for (const n of fns) byName.set(n.name, [...(byName.get(n.name) ?? []), n]);
  const edges = [...g.edges];
  const has = new Set(edges.map((e) => `${e.from}|${e.to}|${e.kind}`));
  const add = (from: string, to: string, line: number) => {
    const k = `${from}|${to}|call`;
    if (from === to || has.has(k)) return;
    has.add(k);
    edges.push({ from, to, kind: 'call', count: 1, line });
  };
  for (const n of [...fns, ...extra]) {
    const code = RUST.mask(n.code);
    code.split('\n').forEach((text, i) => {
      for (const m of text.matchAll(/(?<![\w:])([A-Za-z_]\w*)!\s*[([{]/g)) {
        const target = macros.get(m[1]);
        if (target && !(n === target && i === 0)) add(n.id, target.id, n.line + i);
      }
    });
  }
  // funciones del proyecto usadas dentro de las reglas de cada macro (solo nombres únicos)
  for (const mac of extra) {
    const code = RUST.mask(mac.code);
    for (const m of code.matchAll(/(?<![\w.$])(?:[A-Za-z_]\w*::)*([a-z_]\w*)\s*\(/g)) {
      const ts = byName.get(m[1]);
      if (ts?.length === 1) add(mac.id, ts[0].id, mac.line + code.slice(0, m.index).split('\n').length - 1);
    }
  }
  return { ...g, nodes: [...g.nodes, ...extra], edges };
}
