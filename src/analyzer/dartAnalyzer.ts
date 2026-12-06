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
  return analyzeBraces(files, DART);
}
