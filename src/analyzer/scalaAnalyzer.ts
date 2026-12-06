/**
 * Scala: usa el motor de declaraciones (declScanner.ts).
 * Particularidades: `class`/`case class`/`trait`/`object`/`enum`; el constructor primario va
 * en la cabecera (`class A(val inv: Inventory)`); `extends Base with T1 with T2`; un `object`
 * con el mismo nombre que una clase es su compañero (sus métodos son del tipo, `A.create()`);
 * `def f: T = …` sin paréntesis, cuerpos de expresión, genéricos con corchetes `[T]`.
 * La sintaxis de Scala 3 sin llaves (solo indentación) no se reconoce.
 */
import { DeclDialect, analyzeDecls, maskBraces } from './declScanner';
import { mainTypeName } from './heuristic';
import { CodeGraph, SourceFile } from './model';

const MODS = '(?:(?:private|protected|public|final|sealed|abstract|implicit|lazy|override|open|transparent|inline)(?:\\[[^\\]]*\\])?\\s+)*';

/** `[T](val x: Int) extends Base(1) with A with B` -> bases. */
function scalaBases(header: string): Array<{ name: string; kind: 'extends' | 'implements' }> {
  const m = /\bextends\b([\s\S]*)/.exec(header);
  if (!m) return [];
  return m[1]
    .split(/\bwith\b/)
    .map((b, i) => ({ name: mainTypeName(b.replace(/\([\s\S]*$/, '')) ?? '', kind: (i === 0 && /\(/.test(b) ? 'extends' : i === 0 ? 'extends' : 'implements') as 'extends' | 'implements' }))
    .filter((b) => b.name);
}

function scalaDialect(classNames: Set<string>): DeclDialect {
  return {
    lang: 'scala',
    mask: (s) => maskBraces(s, { triple: true, charLiterals: true, nestedComments: true }),
    typeRe: new RegExp(String.raw`(?:^|\n)[ \t]*${MODS}(case\s+class|case\s+object|class|trait|object|enum)\b(?:\s+([A-Za-z_]\w*))?`, 'g'),
    typeKind: (kw, _header, name) =>
      /object/.test(kw) ? (name && classNames.has(name) ? 'members' : 'class') : kw === 'trait' ? 'interface' : kw === 'enum' ? 'enum' : /case/.test(kw) ? 'record' : 'class',
    membersTarget: (_kw, name) => ({ target: name, bases: [] }),
    basesOf: scalaBases,
    funcRe: new RegExp(String.raw`(?<![\w.])${MODS}def\s+(?!this\b)()([A-Za-z_]\w*)`, 'g'),
    ctorRe: /(?<![\w.])def\s+this(?=\s*\()/g,
    fieldRe: new RegExp(String.raw`(?:^|\n)[ \t]*${MODS}(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.\[\], ]+?)\s*(?=[=\n]|$)`, 'g'),
    headerFieldRe: /(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.\[\]]+)/g,
    localRe: /\b(?:val|var)\s+([A-Za-z_]\w*)\s*(?::\s*([\w.\[\]]+))?\s*=\s*([^\n]*)/g,
    selfWords: ['this'],
    bareCallsAreMethods: true,
    exprBodies: true,
    optionalParams: true,
    primaryCtor: true,
    normalize: (body) => body.replace(/\bnew\s+(?=[A-Z])/g, (s) => ' '.repeat(s.length)),
    isPublic: (h) => !/\b(private|protected)\b/.test(h),
  };
}

export function analyzeScala(files: SourceFile[]): CodeGraph {
  const classNames = new Set<string>();
  for (const f of files) for (const m of f.text.matchAll(/\b(?:class|trait)\s+([A-Za-z_]\w*)/g)) classNames.add(m[1]);
  return analyzeDecls(files, scalaDialect(classNames));
}
