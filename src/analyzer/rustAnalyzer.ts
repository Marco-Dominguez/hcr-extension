/**
 * Rust: usa el motor de declaraciones (declScanner.ts).
 * Particularidades: `struct`, `enum`, `trait`; los métodos viven en bloques `impl Tipo`
 * e `impl Trait for Tipo` (que además marca que Tipo implementa Trait); `Tipo::new()` y
 * `Self::…` son llamadas a funciones asociadas; las llamadas sin receptor nunca son
 * métodos; lifetimes (`'a`), raw strings y macros (`println!`) no confunden al análisis.
 */
import { DeclDialect, analyzeDecls, maskBraces } from './declScanner';
import { mainTypeName } from './heuristic';
import { CodeGraph, SourceFile } from './model';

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
  return analyzeDecls(files, RUST);
}
