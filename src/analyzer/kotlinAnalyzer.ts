/**
 * Kotlin: usa el motor de declaraciones (declScanner.ts).
 * Particularidades: constructor primario con propiedades (`class A(val inv: Inventory)`),
 * bases `: Base(), Interfaz`, `object`, `companion object` (sus funciones son del tipo
 * que lo contiene), funciones de extensión (`fun Order.total()`), funciones de nivel
 * superior y con cuerpo de expresión (`fun f() = …`), `suspend`.
 */
import { DeclDialect, analyzeDecls, maskBraces } from './declScanner';
import { mainTypeName, splitTopLevel } from './heuristic';
import { CodeGraph, SourceFile } from './model';

/** `(val x: Int) : Base(1), Iface where …` -> bases. */
function kotlinBases(header: string): Array<{ name: string; kind: 'extends' | 'implements' }> {
  let h = header.trim();
  if (h.startsWith('<')) {
    let d = 0;
    let i = 0;
    for (; i < h.length; i++) {
      if (h[i] === '<') d++;
      else if (h[i] === '>' && --d === 0) break;
    }
    h = h.slice(i + 1).trim();
  }
  if (h.startsWith('(')) {
    let d = 0;
    let i = 0;
    for (; i < h.length; i++) {
      if (h[i] === '(') d++;
      else if (h[i] === ')' && --d === 0) break;
    }
    h = h.slice(i + 1).trim();
  }
  if (!h.startsWith(':')) return [];
  const list = h.slice(1).split(/\bwhere\b/)[0];
  return splitTopLevel(list)
    .map((b) => ({ name: mainTypeName(b.replace(/\bby\b[\s\S]*/, '')) ?? '', kind: (/\(/.test(b) ? 'extends' : 'implements') as 'extends' | 'implements' }))
    .filter((b) => b.name);
}

export const KOTLIN: DeclDialect = {
  lang: 'kotlin',
  mask: (s) => maskBraces(s, { triple: true, charLiterals: true, nestedComments: true }),
  typeRe: /(?:^|\n)[ \t]*(?:(?:public|private|internal|protected|open|abstract|sealed|annotation|inner|value|inline|final|expect|actual)\s+)*((?:enum\s+|data\s+)?(?:class|interface|object)|companion\s+object)\b(?:\s+([A-Za-z_]\w*))?/g,
  typeKind: (kw) => (/companion/.test(kw) ? 'members' : /enum/.test(kw) ? 'enum' : /data/.test(kw) ? 'record' : kw === 'interface' ? 'interface' : 'class'),
  membersTarget: (_kw, _name, _header, enclosing) => ({ target: enclosing, bases: [] }),
  basesOf: kotlinBases,
  funcRe: /(?<![\w.])(?:(?:public|private|internal|protected|open|override|abstract|final|suspend|inline|operator|infix|tailrec|external|actual|expect)\s+)*fun\s+(?:<[^>]*>\s*)?(?:([A-Z][\w.]*(?:<[^>]*>)?)\.)?([A-Za-z_]\w*)/g,
  ctorRe: /(?<![\w.])(?:(?:public|private|internal|protected)\s+)?constructor(?=\s*\()/g,
  fieldRe: /(?:^|\n)[ \t]*(?:(?:public|private|internal|protected|open|override|lateinit|const|abstract|final)\s+)*(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.<>?, ]+?)\s*(?=[=\n]|\bby\b|$)/g,
  headerFieldRe: /(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.<>?]+)/g,
  localRe: /\b(?:val|var)\s+([A-Za-z_]\w*)\s*(?::\s*([\w.<>?]+))?\s*=\s*([^\n]*)/g,
  selfWords: ['this'],
  bareCallsAreMethods: true,
  exprBodies: true,
  primaryCtor: true,
  implicitParam: 'it',
  isPublic: (h) => !/\b(private|internal|protected)\b/.test(h),
};

export function analyzeKotlin(files: SourceFile[]): CodeGraph {
  return analyzeDecls(files, KOTLIN);
}
