/**
 * Swift: usa el motor de declaraciones (declScanner.ts).
 * Particularidades: `class`, `struct`, `enum`, `protocol`, `actor`; `extension X: P` añade
 * métodos y conformidades a X; `init(…)` es el constructor; `Tipo()` construye;
 * `self.metodo()` y `Self`.
 */
import { DeclDialect, analyzeDecls, maskBraces } from './declScanner';
import { mainTypeName, splitTopLevel } from './heuristic';
import { CodeGraph, SourceFile } from './model';

function swiftBases(header: string): string[] {
  const h = header.trim().replace(/^<[^>]*>/, '').trim();
  if (!h.startsWith(':')) return [];
  return splitTopLevel(h.slice(1).split(/\bwhere\b/)[0])
    .map((b) => mainTypeName(b) ?? '')
    .filter(Boolean);
}

export const SWIFT: DeclDialect = {
  lang: 'swift',
  mask: (s) => maskBraces(s, { triple: true, nestedComments: true }),
  typeRe: /(?:^|\n)[ \t]*(?:(?:public|private|fileprivate|internal|open|final|indirect|@\w+)\s+)*(class|struct|enum|protocol|extension|actor)\s+(?!func\b|var\b|let\b)([A-Za-z_][\w.]*)/g,
  typeKind: (kw) => (kw === 'extension' ? 'members' : kw === 'struct' ? 'struct' : kw === 'enum' ? 'enum' : kw === 'protocol' ? 'interface' : 'class'),
  membersTarget: (_kw, name, header) => ({ target: name?.split('.').pop(), bases: swiftBases(header) }),
  basesOf: (header) => swiftBases(header).map((name) => ({ name, kind: 'implements' as const })),
  funcRe: /(?<![\w.])(?:(?:public|private|fileprivate|internal|open|override|static|class|final|mutating|nonmutating|@\w+)\s+)*func\s+()([A-Za-z_]\w*)/g,
  ctorRe: /(?<![\w.])(?:(?:public|private|fileprivate|internal|convenience|required|override)\s+)*init[?!]?(?=\s*[(<])/g,
  fieldRe: /(?:^|\n)[ \t]*(?:(?:public|private|fileprivate|internal|open|static|lazy|weak|unowned|final|@\w+)\s+)*(?:let|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.<>?!\[\]: ]+?)\s*(?=[={\n]|$)/g,
  localRe: /\b(?:let|var)\s+([A-Za-z_]\w*)\s*(?::\s*([\w.<>?!\[\]]+))?\s*=\s*([^\n]*)/g,
  selfWords: ['self'],
  selfType: 'Self',
  bareCallsAreMethods: true,
  exprBodies: false,
  // closures: `$0` se lee como `it` (mismo largo) para tipar `items.map { $0.total() }` como en Kotlin
  normalize: (body) => body.replace(/\$0(?!\w)/g, 'it'),
  implicitParam: 'it',
  computedProps: /(?:^|\n)[ \t]*(?:(?:public|private|fileprivate|internal|open|static|class|final|override|@\w+)\s+)*var\s+([A-Za-z_]\w*)\s*:\s*[^={}\n]+\{/,
  isPublic: (h) => /\b(public|open)\b/.test(h),
};

export function analyzeSwift(files: SourceFile[]): CodeGraph {
  return analyzeDecls(files, SWIFT);
}
