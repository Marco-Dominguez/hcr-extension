/**
 * F#: módulos (`module Tienda` / `module X =`), tipos (clases con constructor primario `type S(inv: IInventario) =`,
 * records, uniones, interfaces de solo `abstract member`), `let` (funciones; los valores van al código suelto),
 * `member this.X`, `override`, `static member`, `new(…)`, `inherit` e `interface X with`. Los cuerpos se delimitan por
 * sangría. Las llamadas sin paréntesis (`calcular pedido`, `|> List.sumBy subtotal`) cuentan si el nombre es de una
 * función conocida. Usa el motor común.
 */
import { FileText } from './graphBuilder';
import { CodeGraph, NodeKind, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, indentBlockEnd, maskWith } from './simpleEngine';

export const maskFsharp = (src: string) =>
  maskWith(src, { block: [['(*', '*)', true]], line: ['//'], triple: ['"""'], quotes: ['"'], shortChar: true });

const ind = (s: string) => /^[ \t]*/.exec(s)![0].length;
const typedPairs = (text: string): Array<[string, string]> => [...text.matchAll(/\b([a-z_]\w*)\s*:\s*([A-Za-z_][\w.]*)/g)].map((m) => [m[1], m[2].split('.').pop()!]);
const boundIn = (text: string) => [
  ...[...text.matchAll(/\b(?:let|use|let!|use!)\s+(?:mutable\s+)?([a-z_][\w']*)/g)].map((m) => m[1]),
  ...[...text.matchAll(/\bfun\s+([^-]*)->/g)].flatMap((m) => m[1].match(/[a-z_][\w']*/g) ?? []),
  ...[...text.matchAll(/\bfor\s+([a-z_][\w']*)\s+in\b/g)].map((m) => m[1]),
  ...[...text.matchAll(/\|\s*(?:[A-Z]\w*\s+)?\(?([a-z_][\w']*)/g)].map((m) => m[1]),
];

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const lines = ft.masked.split('\n');
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const fnRanges: Array<[number, number]> = [];
  const lineOf = (pos: number) => {
    let l = 0;
    while (l + 1 < ft.starts.length && ft.starts[l + 1] <= pos) l++;
    return l;
  };
  const at = (l: number) => ft.starts[l] + ind(lines[l]);
  const inFunction = (l: number) => fnRanges.some(([a, b]) => l > a && l <= b);
  const typeAt = (l: number) => types.filter((t) => t.start <= at(l) && t.end >= at(l) && lineOf(t.start) < l).sort((a, b) => b.start - a.start)[0];
  const addFn = (l: number, f: Omit<SFunc, 'start' | 'end' | 'bodyStart'>, eqCol: number) => {
    const end = indentBlockEnd(ft, l);
    const body = ft.masked.slice(ft.starts[l] + eqCol + 1, end);
    funcs.push({ ...f, start: at(l), end, bodyStart: ft.starts[l] + eqCol + 1, header: ft.src.slice(at(l), ft.starts[l] + eqCol).trim(), bound: [...(f.bound ?? []), ...boundIn(body)] });
    fnRanges.push([l, lineOf(end)]);
  };

  for (let l = 0; l < lines.length; l++) {
    const s = lines[l];
    if (!s.trim() || inFunction(l)) continue;
    // module Tienda (todo el archivo) / module X =
    const mod = /^\s*module\s+(?:rec\s+)?([A-Za-z_][\w.]*)\s*(=)?\s*$/.exec(s);
    if (mod) {
      const name = mod[1].split('.').pop()!;
      types.push({ name, kind: 'class', start: at(l), end: mod[2] ? indentBlockEnd(ft, l) : ft.masked.length, header: s.trim() });
      continue;
    }
    const ty = /^\s*(?:type|and)\s+(?:(?:private|internal|public)\s+)?([A-Za-z_]\w*)(?:<[^>]*>)?\s*(?:\(([^)]*)\))?\s*(?:as\s+\w+\s*)?=\s*(.*)$/.exec(s);
    if (ty) {
      const end = indentBlockEnd(ft, l);
      const block = ft.masked.slice(ft.starts[l], end);
      const after = block.slice(block.indexOf('=') + 1);
      let kind: NodeKind = 'class';
      const fields: Array<[string, string]> = typedPairs(ty[2] ?? '');
      if (/^\s*\{/.test(after)) {
        kind = 'record';
        fields.push(...[...after.matchAll(/\b([A-Z_]\w*)\s*:\s*([A-Za-z_][\w.]*)/g)].map((m): [string, string] => [m[1], m[2].split('.').pop()!]));
      } else if (/^\s*\|?\s*[A-Z]\w*(\s+of\b|\s*\|)/.test(after) && !/\bmember\b/.test(after.split(/\n\s*(member|static|override)\b/)[0])) kind = /\bof\b/.test(after) ? 'type' : 'enum';
      else if (/\babstract\b/.test(after) && !/(^|\n)\s*(member|default|override|new|let|inherit)\b/.test(after) && ty[2] === undefined) kind = 'interface';
      const bases: SType['bases'] = [];
      for (const b of after.matchAll(/(?:^|\n)\s*inherit\s+([A-Za-z_][\w.]*)/g)) bases.push({ name: b[1].split('.').pop()!, kind: kind === 'interface' ? 'implements' : 'extends' });
      for (const b of after.matchAll(/(?:^|\n)\s*interface\s+([A-Za-z_][\w.]*)(?:<[^>]*>)?\s+with\b/g)) bases.push({ name: b[1].split('.').pop()!, kind: 'implements' });
      types.push({ name: ty[1], kind, start: at(l), end, header: s.trim(), bases, fields });
      continue;
    }
    const owner = typeAt(l);
    // let f x y = … / let rec f (x: T) = … / let f = fun x -> …   (los valores sin parámetros no son funciones)
    const lt = /^(\s*)(?:let|and)\s+(?:(?:rec|inline|private|internal|public|mutable)\s+)*([A-Za-z_][\w']*)\s*((?:[^=]|==)*?)\s*(?::\s*[^=]+)?=(?![=>])(.*)$/.exec(s);
    if (lt && /^\s*(let|and)\b/.test(s)) {
      const params = lt[3].trim();
      const eq = s.indexOf('=', lt[1].length + s.slice(lt[1].length).indexOf(lt[2]) + lt[2].length + lt[3].length);
      if (params || /^\s*(fun|function)\b/.test(lt[4])) {
        // las funciones de un módulo se llaman sin calificar desde los tipos del mismo archivo (y con `open`)
        const global = !owner || /^\s*module\b/.test(owner.header ?? '');
        addFn(l, { name: lt[2], params, global, types: s.slice(0, eq), bound: params.match(/[a-z_][\w']*/g) ?? [] }, eq);
      } else if (owner) {
        const ctor = /^\s*(?:new\s+)?([A-Z]\w*)\s*\(/.exec(lt[4]);
        if (ctor) owner.fields = [...(owner.fields ?? []), [lt[2], ctor[1]]];
      }
      continue;
    }
    if (!owner) continue;
    // abstract member X : firma
    const ab = /^\s*abstract\s+(?:member\s+)?([A-Za-z_]\w*)\s*:(.*)$/.exec(s);
    if (ab) {
      funcs.push({ name: ab[1], start: at(l), end: ft.starts[l] + s.length, bodyStart: ft.starts[l] + s.length, header: s.trim(), types: ab[2] });
      continue;
    }
    // member this.X(…) = … / override x.X … / static member X … / default this.X …
    const mb = /^\s*((?:static\s+)?(?:member|override|default)(?:\s+(?:private|inline|internal))?)\s+(?:([a-z_]\w*)\.)?([A-Za-z_]\w*)\s*((?:[^=]|==)*?)\s*(?::\s*[^=]+)?=(?![=>])/.exec(s);
    if (mb && !/^\s*member\s+val\b/.test(s)) {
      const eq = mb[0].length - 1;
      addFn(l, { name: mb[3], self: mb[2], params: mb[4], types: s.slice(0, eq), bound: mb[4].match(/[a-z_][\w']*/g) ?? [] }, eq);
      continue;
    }
    const nw = /^\s*new\s*\(([^)]*)\)\s*=/.exec(s);
    if (nw) addFn(l, { name: 'new', kind: 'constructor', params: nw[1], types: nw[1], bound: nw[1].match(/[a-z_][\w']*/g) ?? [] }, nw[0].length - 1);
  }
  return { types, funcs };
}

export const FSHARP: SDialect = {
  lang: 'fsharp',
  mask: maskFsharp,
  declare,
  selfWords: [],
  bareCalls: true,
  dottedCalls: true,
  paramTypes: typedPairs,
  localTypes: (body) => [...body.matchAll(/\blet\s+(?:mutable\s+)?([a-z_]\w*)\s*(?::\s*([A-Za-z_]\w*))?\s*=\s*(?:new\s+)?([A-Z]\w*)?/g)].map((m): [string, string] => [m[1], m[2] ?? m[3] ?? '']).filter((p) => p[1]),
};

export function analyzeFsharp(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, FSHARP);
}
