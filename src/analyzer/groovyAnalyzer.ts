/**
 * Groovy: clases, interfaces, traits y enums (`extends` / `implements`), métodos con tipo o `def`, constructores,
 * campos y propiedades (`Inventory inventory`, `def x = new X()`), funciones sueltas de scripts y el código suelto del
 * script como «▶ archivo». Usa el motor común.
 */
import { maskBraces } from './declScanner';
import { FileText } from './graphBuilder';
import { blank } from './heuristic';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, braceBlock, closeParen } from './simpleEngine';

const NOT_METHODS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'return', 'new', 'else', 'try', 'assert', 'throw', 'with']);
const MODS = '(?:(?:public|private|protected|static|final|abstract|synchronized|def|void|@\\w+(?:\\([^)]*\\))?)\\s+)*';

export function maskGroovy(src: string): string {
  // '''…''' como """…""": se cambian por el mismo largo antes de enmascarar
  const tq = src.replace(/'''[\s\S]*?'''/g, (s) => '"""' + blank(s.slice(3, -3)) + '"""');
  return maskBraces(tq, { triple: true, singleQuoteStrings: true });
}

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  for (const t of m.matchAll(/(?:^|\n)[ \t]*(?:(?:public|private|protected|static|final|abstract|@\w+(?:\([^)]*\))?)\s+)*(class|interface|trait|enum)\s+([A-Za-z_]\w*)([^{]*)\{/g)) {
    const start = (t.index ?? 0) + t[0].search(/\S/);
    const blk = braceBlock(m, start, false)!;
    const header = t[3];
    const bases: SType['bases'] = [];
    const ext = /\bextends\s+([\w.,\s<>]+?)(?=\bimplements\b|$)/.exec(header);
    const impl = /\bimplements\s+([\w.,\s<>]+)/.exec(header);
    for (const b of ext?.[1].split(',') ?? []) bases.push({ name: b.trim().split(/[.<\s]/).filter(Boolean).pop()!, kind: t[1] === 'interface' ? 'implements' : 'extends' });
    for (const b of impl?.[1].split(',') ?? []) bases.push({ name: b.trim().replace(/<.*$/, '').split('.').pop()!, kind: 'implements' });
    // campos del cuerpo (sin los cuerpos de los métodos)
    let body = m.slice(blk.open + 1, blk.close);
    body = body.replace(/\{[^{}]*\}/g, (s) => blank(s)).replace(/\{[^{}]*\}/g, (s) => blank(s));
    const fields: Array<[string, string]> = [];
    for (const f of body.matchAll(/(?:^|\n)[ \t]*(?:(?:private|protected|public|static|final)\s+)*(?:([A-Z]\w*)(?:<[^>\n]*>)?|def)\s+([a-z_]\w*)\s*(?:=\s*new\s+([A-Z]\w*))?\s*(?=[=\n;])/g))
      if (f[1] ?? f[3]) fields.push([f[2], (f[1] ?? f[3])!]);
    types.push({
      name: t[2],
      kind: t[1] === 'interface' ? 'interface' : t[1] === 'enum' ? 'enum' : 'class',
      start,
      end: blk.close + 1,
      header: ft.src.slice(start, blk.open).trim(),
      bases: bases.filter((b) => b.name),
      fields,
    });
  }
  const methodRe = new RegExp(`(?:^|\\n)[ \\t]*${MODS}(?:([A-Za-z_][\\w.]*(?:<[^>\\n]*>)?(?:\\[\\])?)\\s+)?([A-Za-z_]\\w*)\\s*\\(`, 'g');
  for (const f of m.matchAll(methodRe)) {
    const name = f[2];
    const lead = f[0];
    if (NOT_METHODS.has(name) || (f[1] && NOT_METHODS.has(f[1]))) continue;
    const start = (f.index ?? 0) + lead.search(/\S/);
    const open = (f.index ?? 0) + lead.length - 1;
    const close = closeParen(m, open);
    const after = m.slice(close + 1, close + 200);
    const enclosing = types.filter((t) => t.start < start && t.end > start).sort((a, b) => b.start - a.start)[0];
    const isCtor = !!enclosing && name === enclosing.name && !f[1];
    // un método necesita tipo, `def` o un modificador (si no, es una llamada `foo(x) { … }` con closure)
    const hasDecl = !!f[1] || /\b(def|void|public|private|protected|static)\b/.test(lead) || isCtor;
    if (!hasDecl) continue;
    if (/^\s*(throws\s+[\w.,\s]+)?\{/.test(after)) {
      const blk = braceBlock(m, close + 1, false)!;
      funcs.push({
        name,
        kind: isCtor ? 'constructor' : undefined,
        start,
        end: blk.close + 1,
        bodyStart: blk.open + 1,
        header: ft.src.slice(start, blk.open).replace(/\s+/g, ' ').trim(),
        params: m.slice(open + 1, close),
        types: `${f[1] ?? ''} ${m.slice(open + 1, close)}`,
      });
    } else if (enclosing?.kind === 'interface' && /^\s*(throws\s+[\w.,\s]+)?(;|\n)/.test(after)) {
      const end = close + 1;
      funcs.push({ name, start, end, bodyStart: end, header: ft.src.slice(start, end).trim(), params: m.slice(open + 1, close), types: `${f[1] ?? ''} ${m.slice(open + 1, close)}` });
    }
  }
  return { types, funcs };
}

const typed = (text: string): Array<[string, string]> =>
  [...text.matchAll(/\b([A-Z]\w*)(?:<[^>\n]*>)?\s+([a-z_]\w*)\s*(?=[,)=:\n;]|$)/g)].map((m) => [m[2], m[1]]);

export const GROOVY: SDialect = {
  lang: 'groovy',
  mask: maskGroovy,
  declare,
  selfWords: ['this'],
  newKeyword: true,
  paramTypes: typed,
  localTypes: (body) => [...typed(body), ...[...body.matchAll(/\b(?:for\s*\(\s*)?([A-Z]\w*)\s+([a-z_]\w*)\s+in\b/g)].map((m): [string, string] => [m[2], m[1]])],
};

export function analyzeGroovy(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, GROOVY);
}
