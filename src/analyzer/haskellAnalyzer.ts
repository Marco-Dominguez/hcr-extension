/**
 * Haskell: `data` / `newtype` (records con sus campos), `type`, clases de tipos (`class Inventario a where` es una
 * interfaz con sus firmas), instancias (`instance Inventario Memoria where` añade los métodos al tipo y la marca como
 * implementación) y funciones (firma `f :: T` más todas sus cláusulas). Las llamadas no llevan paréntesis: una palabra
 * cuenta como llamada si es una función conocida; una llamada a un método de clase va a todas sus instancias.
 * Usa el motor común.
 */
import { FileText } from './graphBuilder';
import { CodeGraph, NodeKind, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, indentBlockEnd, maskWith } from './simpleEngine';

export const maskHaskell = (src: string) => maskWith(src, { block: [['{-', '-}', true]], line: ['--'], quotes: ['"'], shortChar: true });

const KEYWORDS = new Set(['module', 'import', 'where', 'let', 'in', 'if', 'then', 'else', 'case', 'of', 'do', 'deriving', 'infixl', 'infixr', 'infix', 'default', 'foreign']);

/** Variables que la cabecera de una cláusula o el cuerpo ligan (no son llamadas). */
function boundNames(text: string): string[] {
  return [
    ...[...text.matchAll(/\blet\s+([a-z_][\w']*)/g)].map((m) => m[1]),
    ...[...text.matchAll(/([a-z_][\w']*)\s*<-/g)].map((m) => m[1]),
    ...[...text.matchAll(/\\([^->]*)->/g)].flatMap((m) => m[1].match(/[a-z_][\w']*/g) ?? []),
    ...[...text.matchAll(/(?:^|\n)[ \t]+(?:where\s+)?([a-z_][\w']*)\b[^=\n]*=(?!=)/g)].map((m) => m[1]),
  ];
}

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const lines = ft.masked.split('\n');
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const nameOf = (s: string) => /^([a-z_][\w']*)\b/.exec(s)?.[1];
  /** Funciones (firma + cláusulas) desde la línea `l` con la sangría `indent`; devuelve la última línea usada. */
  const functionsIn = (from: number, to: number, indent: number, owner?: string, global = false) => {
    let l = from;
    while (l <= to) {
      const s = lines[l];
      const name = s.trim() && /^[ \t]*/.exec(s)![0].length === indent ? nameOf(s.trim()) : undefined;
      if (!name || KEYWORDS.has(name)) {
        l++;
        continue;
      }
      let last = l;
      let sig = '';
      const heads: string[] = [];
      const skip: Array<[number, number]> = [];
      for (let k = l; k <= to; k++) {
        const t = lines[k];
        if (!t.trim()) continue;
        const tIndent = /^[ \t]*/.exec(t)![0].length;
        if (tIndent < indent) break;
        if (tIndent === indent && nameOf(t.trim()) !== name) break;
        if (tIndent === indent) {
          // la firma y la cabecera de cada cláusula (`f x (y:ys)` hasta el `=` o la primera guarda) no son llamadas
          const isSig = /^\s*[a-z_][\w']*\s*::/.test(t);
          const head = isSig ? t : t.split(/=|\|/)[0];
          if (isSig) sig += t;
          else heads.push(head);
          skip.push([ft.starts[k], ft.starts[k] + head.length]);
        }
        last = k;
      }
      if (heads.length) {
        const start = ft.starts[l] + indent;
        const end = indentBlockEnd(ft, last, indent);
        const params = heads.map((h) => h.trim().slice(name.length)).join(' ');
        funcs.push({
          name,
          owner,
          start,
          end,
          bodyStart: start,
          header: ft.src.slice(start, ft.src.indexOf('\n', start) < 0 ? undefined : ft.src.indexOf('\n', start)).trim(),
          params,
          types: sig.replace(/^[^:]*::/, ''),
          global,
          skip,
          bound: [...(params.match(/[a-z_][\w']*/g) ?? []), ...boundNames(ft.masked.slice(start, end))],
        });
      } else if (sig && owner) {
        // firma sola dentro de una clase de tipos: método abstracto
        const start = ft.starts[l] + indent;
        funcs.push({ name, owner, start, end: ft.starts[last] + lines[last].length, bodyStart: ft.starts[last] + lines[last].length, header: sig.trim(), types: sig.replace(/^[^:]*::/, ''), global: true });
      }
      l = last + 1;
    }
  };

  for (let l = 0; l < lines.length; l++) {
    const s = lines[l];
    if (!s.trim() || /^[ \t]/.test(s)) continue;
    const end = indentBlockEnd(ft, l);
    const lastLine = ft.starts.findIndex((p) => p > end) - 1;
    const block = ft.masked.slice(ft.starts[l], end);
    const data = /^(data|newtype)\s+([A-Z]\w*)/.exec(s);
    if (data) {
      const fields = [...block.matchAll(/([a-z_][\w']*)\s*::\s*!?\[?([A-Z]\w*)/g)].map((m): [string, string] => [m[1], m[2]]);
      const rhs = block.slice(block.indexOf('=') + 1).replace(/\bderiving[\s\S]*/, '');
      const kind: NodeKind = fields.length ? 'struct' : /^\s*[A-Z]\w*(\s*\|\s*[A-Z]\w*)*\s*$/.test(rhs) ? 'enum' : 'type';
      types.push({ name: data[2], kind, start: ft.starts[l], end, header: s.trim(), fields });
      continue;
    }
    const ty = /^type\s+([A-Z]\w*)/.exec(s);
    if (ty) {
      types.push({ name: ty[1], kind: 'type', start: ft.starts[l], end, header: s.trim() });
      continue;
    }
    const cls = /^class\s+(?:\([^)]*\)\s*=>\s*|[A-Z][\w\s]*=>\s*)?([A-Z]\w*)\b[^\n]*\bwhere\b/.exec(s);
    if (cls) {
      const supers = /^class\s+\(?([^)=]*)\)?\s*=>/.exec(s)?.[1].split(',').map((x) => /([A-Z]\w*)/.exec(x)?.[1]).filter((x): x is string => !!x) ?? [];
      types.push({ name: cls[1], kind: 'interface', start: ft.starts[l], end, header: s.trim(), bases: supers.map((name) => ({ name, kind: 'implements' as const })) });
      const inner = lines.slice(l + 1, lastLine + 1).find((x) => x.trim());
      if (inner) functionsIn(l + 1, lastLine, /^[ \t]*/.exec(inner)![0].length, cls[1], true);
      l = lastLine;
      continue;
    }
    const inst = /^instance\s+(?:\([^)]*\)\s*=>\s*|[A-Z][\w\s]*=>\s*)?([A-Z]\w*)\s+\(?([A-Z]\w*)[^\n]*\bwhere\b/.exec(s);
    if (inst) {
      types.push({ name: inst[2], kind: 'type', start: ft.starts[l], end, header: s.trim(), bases: [{ name: inst[1], kind: 'implements' }], merge: true });
      const inner = lines.slice(l + 1, lastLine + 1).find((x) => x.trim());
      if (inner) functionsIn(l + 1, lastLine, /^[ \t]*/.exec(inner)![0].length, inst[2], true);
      l = lastLine;
      continue;
    }
    const name = nameOf(s);
    if (name && !KEYWORDS.has(name)) {
      const before = funcs.length;
      // todas las líneas de columna 0 seguidas con el mismo nombre
      let to = l;
      for (let k = l + 1; k < lines.length; k++) {
        if (!lines[k].trim() || /^[ \t]/.test(lines[k])) continue;
        if (nameOf(lines[k]) !== name) break;
        to = k;
      }
      const lastTo = ft.starts.findIndex((p) => p > indentBlockEnd(ft, to)) - 1;
      functionsIn(l, lastTo < 0 ? lines.length - 1 : lastTo, 0, undefined);
      if (funcs.length > before) l = Math.max(l, (lastTo < 0 ? lines.length : lastTo + 1) - 1);
    }
  }
  return { types, funcs };
}

export const HASKELL: SDialect = {
  lang: 'haskell',
  mask: maskHaskell,
  declare,
  selfWords: [],
  bareCalls: true,
  dispatchAll: true,
};

export function analyzeHaskell(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, HASKELL);
}
