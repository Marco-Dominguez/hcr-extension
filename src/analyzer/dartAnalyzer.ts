/**
 * Dart: usa el motor común de lenguajes de llaves (braceParser.ts).
 * Particularidades: `extends` / `with` / `implements` / `on`, funciones de nivel superior
 * (`main`), constructores con nombre (`Inventory.empty()`), constructores sin cuerpo
 * (`Inventory(this.items);`), getters `get x`, strings `'''` y privacidad con `_`.
 */
import { BraceDialect, KEYWORD_TYPE_RE, analyzeBraces, blankAnnotations, maskCStyle } from './braceParser';
import { CodeGraph, SourceFile } from './model';

export function maskDart(src: string): string {
  return blankAnnotations(maskCStyle(src, { tripleSingle: true }));
}

export const DART: BraceDialect = {
  lang: 'dart',
  mask: maskDart,
  typeRe: KEYWORD_TYPE_RE,
  keywordBases: true,
  topLevelFunctions: true,
  moduleNode: false,
  selfWords: ['this'],
  // en Dart lo privado empieza con `_`
  isPublic: (h) => !/\b_\w*\s*(\(|$)/.test(h),
  getterRe: /^([\s\S]*?)\bget\s+([A-Za-z_]\w*)\s*$/,
  ctorKind: (name, prefix, className) => {
    if (name === className) return 'main';
    if (new RegExp(`(^|\\s)${className}\\s*\\.\\s*$`).test(prefix)) return 'named';
    return undefined;
  },
  isBodylessCtor: (before, className) => {
    const b = before.replace(/\b(const|factory|external)\b/g, '').trim();
    return b === className || b.startsWith(className + '.');
  },
};

export function analyzeDart(files: SourceFile[]): CodeGraph {
  return flutterLinks(analyzeBraces(files, DART));
}

/**
 * Flutter: el árbol de widgets de `build()` se enlaza como el template de Vue:
 * - `Hijo(...)` dentro de un build -> llamada al `build` del widget hijo (o de su State `_HijoState`).
 * - callbacks pasados sin paréntesis (`onPressed: _increment`, `builder: _row`) -> llamada al método.
 */
function flutterLinks(g: CodeGraph): CodeGraph {
  const byLabel = new Map(g.nodes.map((n) => [n.label, n]));
  const edges = [...g.edges];
  const has = new Set(edges.map((e) => `${e.from}|${e.to}|${e.kind}`));
  const add = (from: string, to: string, line: number) => {
    const k = `${from}|${to}|call`;
    if (from === to || has.has(k)) return;
    has.add(k);
    edges.push({ from, to, kind: 'call', count: 1, line });
  };
  for (const n of g.nodes) {
    if (n.kind !== 'method' && n.kind !== 'function') continue;
    const owner = n.label.includes('.') ? n.label.slice(0, n.label.lastIndexOf('.')) : undefined;
    const lines = n.code.split('\n');
    lines.forEach((text, i) => {
      const line = n.line + i;
      const code = text.replace(/\/\/.*$/, '');
      if (n.name === 'build')
        for (const m of code.matchAll(/(?<![\w.])([A-Z]\w*)\s*(?:<[^>()]*>)?\s*\(/g)) {
          const child = byLabel.get(`${m[1]}.build`) ?? byLabel.get(`_${m[1]}State.build`);
          if (child) add(n.id, child.id, line);
        }
      if (owner)
        for (const m of code.matchAll(/\b(?:on[A-Z]\w*|builder|itemBuilder|callback|validator|listener)\s*:\s*(?:widget\.)?(_?[a-z]\w*)\s*(?=[,)\n]|$)/g)) {
          const target = byLabel.get(`${owner}.${m[1]}`);
          if (target && (target.kind === 'method' || target.kind === 'function')) add(n.id, target.id, line);
        }
    });
  }
  return { ...g, edges };
}
