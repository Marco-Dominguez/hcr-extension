/**
 * Java: usa el motor común de lenguajes de llaves (braceParser.ts).
 * Particularidades: `extends` / `implements`, records, anotaciones `@Foo(...)`,
 * text blocks `"""` y llamadas a `super(...)` / `this(...)` dentro del constructor.
 */
import { BraceDialect, KEYWORD_TYPE_RE, analyzeBraces, blankAnnotations, maskCStyle } from './braceParser';
import { CodeGraph, SourceFile } from './model';

export function maskJava(src: string): string {
  return blankAnnotations(maskCStyle(src, {}));
}

export const JAVA: BraceDialect = {
  methodRefs: true,
  lang: 'java',
  mask: maskJava,
  typeRe: KEYWORD_TYPE_RE,
  keywordBases: true,
  topLevelFunctions: false,
  moduleNode: false,
  selfWords: ['this'],
  isPublic: (h) => /\bpublic\b/.test(h),
  ctorCallsInBody: true,
};

export function analyzeJava(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, JAVA);
}
