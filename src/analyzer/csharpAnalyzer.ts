/**
 * C#: usa el motor común de lenguajes de llaves (braceParser.ts).
 * Particularidades: bases con `: Base, IInterfaz`, records con constructor primario,
 * atributos `[Foo]`, strings verbatim/interpoladas y directivas `#if`.
 */
import { BraceDialect, analyzeBraces } from './braceParser';
import { blank } from './heuristic';
import { CodeGraph, SourceFile } from './model';

/** Enmascara comentarios, strings, chars y directivas del preprocesador. */
export function maskCSharp(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '/' && c2 === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '#' && /(^|\n)[ \t]*$/.test(src.slice(Math.max(0, i - 200), i))) {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '"' && src.startsWith('"""', i)) {
      const e = src.indexOf('"""', i + 3);
      const end = e < 0 ? n : e + 3;
      out += '"' + blank(src.slice(i + 1, end - 1)) + '"';
      i = end;
    } else if (c === '"' || ((c === '@' || c === '$') && (c2 === '"' || ((c2 === '@' || c2 === '$') && src[i + 2] === '"')))) {
      // string normal, verbatim (@), interpolado ($) o combinaciones
      let j = i;
      let verbatim = false;
      while (src[j] !== '"') {
        if (src[j] === '@') verbatim = true;
        j++;
      }
      j++;
      while (j < n) {
        if (verbatim) {
          if (src[j] === '"' && src[j + 1] === '"') j += 2;
          else if (src[j] === '"') break;
          else j++;
        } else {
          if (src[j] === '\\') j += 2;
          else if (src[j] === '"' || src[j] === '\n') break;
          else j++;
        }
      }
      const end = Math.min(n, j + 1);
      out += src.slice(i, i + 1) + blank(src.slice(i + 1, end - 1)) + (end > i + 1 ? '"' : '');
      i = end;
    } else if (c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== "'" && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += "'" + blank(src.slice(i + 1, end - 1)) + "'";
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

export const CSHARP: BraceDialect = {
  lang: 'csharp',
  mask: maskCSharp,
  typeRe: /(?:^|\s)(class|interface|struct|enum|record(?:\s+class|\s+struct)?)\s+([A-Za-z_]\w*)\s*(<[^>]*>)?\s*(\(([\s\S]*?)\))?\s*(?::\s*([\s\S]*?))?\s*(\bwhere\b[\s\S]*)?$/,
  keywordBases: false,
  topLevelFunctions: false,
  moduleNode: false,
  selfWords: ['this'],
  isPublic: (h) => /\bpublic\b/.test(h),
  leadingAttributes: /^\s*(\[[^\]]*\]\s*)+/,
};

export function analyzeCSharp(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, CSHARP);
}
