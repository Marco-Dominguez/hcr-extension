/**
 * Scala: usa el motor de declaraciones (declScanner.ts).
 * Particularidades: `class`/`case class`/`trait`/`object`/`enum`; el constructor primario va
 * en la cabecera (`class A(val inv: Inventory)`); `extends Base with T1 with T2`; un `object`
 * con el mismo nombre que una clase es su compañero (sus métodos son del tipo, `A.create()`);
 * `def f: T = …` sin paréntesis, cuerpos de expresión, genéricos con corchetes `[T]`.
 * Scala 3 sin llaves: los bloques por indentación (`class A:`, `def f =` + líneas indentadas) se leen con
 * llaves virtuales (scala3Braces).
 */
import { DeclDialect, analyzeDecls, colonParams, maskBraces } from './declScanner';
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

/**
 * Scala 3 sin llaves: `class A extends B:` / `object O:` / `trait T:` / `enum E:` al final de la línea, y
 * `def f(…): T =` al final de la línea, abren un bloque por indentación. Sobre el texto enmascarado (mismo
 * largo) el `:`/`=` pasa a ser `{` y el `}` se escribe en el salto de línea (o los espacios) que siguen a la
 * última línea del bloque. Si no hay sitio para todos los cierres (fin de archivo), el bloque llega hasta el final.
 */
export function scala3Braces(m: string): string {
  const out = m.split('');
  const lines: Array<{ start: number; end: number; indent: number; text: string }> = [];
  let pos = 0;
  for (const l of m.split('\n')) {
    const indent = /^[ \t]*/.exec(l)![0].length;
    lines.push({ start: pos, end: pos + l.length, indent, text: l.trim() });
    pos += l.length + 1;
  }
  const opener = (t: string): number | undefined => {
    if (/^(?:@\w+\s+)*(?:(?:private|protected|final|sealed|abstract|implicit|override|open|transparent|inline|case)\s+)*(?:class|trait|object|enum)\b/.test(t) && /[^:]:$/.test(t)) return t.length - 1;
    if (/\bdef\b/.test(t) && /[^=<>!:]=$/.test(t)) return t.length - 1;
    return undefined;
  };
  const stack: number[] = [];
  let lastContent = -1;
  const close = (count: number, before: number) => {
    // huecos: el salto de línea de la última línea con contenido y el blanco que sigue hasta `before`;
    // si no alcanzan, el blanco siguiente (el bloque se alarga un poco, pero no hasta el final del archivo)
    let slot = lastContent >= 0 ? lines[lastContent].end : -1;
    for (let k = 0; k < count && slot >= 0 && slot < m.length; k++, slot++) {
      while (slot < m.length && (slot < before ? !/\s/.test(out[slot]) : !/\s/.test(out[slot]) || out[slot] === '}')) slot++;
      if (slot < m.length) out[slot] = '}';
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln.text) continue;
    let pops = 0;
    while (stack.length && stack[stack.length - 1] >= ln.indent) {
      stack.pop();
      pops++;
    }
    // `end Geometry` / `end if`: la marca de cierre queda libre para los `}`
    const marker = /^end\b(?:\s+[\w`]+)?$/.test(ln.text);
    if (marker) for (let k = ln.start; k < ln.end; k++) out[k] = ' ';
    if (pops) close(pops, marker ? ln.end : ln.start + ln.indent);
    if (marker) continue;
    const next = lines.slice(i + 1).find((x) => x.text);
    // `extension (c: Circle) def area = …` (en la misma línea) o `extension (c: Circle)` + defs indentados
    const ext = /^extension\b(?:\s*\[[^\]]*\])?\s*\([^()]*\)(?:\s*\(using[^()]*\))*(\s+)def\b/.exec(ln.text);
    if (ext) {
      out[ln.start + ln.indent + ext[0].length - 3 - ext[1].length] = '{';
      stack.push(ln.indent);
      lastContent = i;
      continue;
    }
    // `given Ordering[Order] with` + defs indentados: el bloque empieza en el salto de línea
    if ((/^extension\b[^{]*\)\s*$/.test(ln.text) || /^given\b[^{=]*\bwith$/.test(ln.text)) && next && next.indent > ln.indent && ln.end < m.length) {
      out[ln.end] = '{';
      stack.push(ln.indent);
      lastContent = i;
      continue;
    }
    const op = opener(ln.text);
    if (op !== undefined && next && next.indent > ln.indent && !/^[{]/.test(next.text)) {
      out[ln.start + ln.indent + op] = '{';
      stack.push(ln.indent);
    }
    lastContent = i;
  }
  if (stack.length) close(stack.length, m.length);
  return out.join('');
}

function scalaDialect(classNames: Set<string>): DeclDialect {
  return {
    lang: 'scala',
    mask: (s) => scala3Braces(maskBraces(s, { triple: true, charLiterals: true, nestedComments: true })),
    typeRe: new RegExp(String.raw`(?<=^|[\n{}])[ \t]*${MODS}(case\s+class|case\s+object|class|trait|object|enum|extension|given)\b(?:\s+([A-Za-z_]\w*))?`, 'g'),
    typeKind: (kw, _header, name) =>
      kw === 'extension'
        ? 'members'
        : /object/.test(kw)
          ? name && classNames.has(name)
            ? 'members'
            : 'class'
          : kw === 'trait'
            ? 'interface'
            : kw === 'enum'
              ? 'enum'
              : /case/.test(kw)
                ? 'record'
                : 'class',
    // `extension (c: Circle)`: sus métodos son de Circle
    membersTarget: (kw, name, header) => ({ target: kw === 'extension' ? mainTypeName(/\(\s*\w+\s*:\s*([\w.]+)/.exec(header)?.[1] ?? '') : name, bases: [] }),
    blockLocals: (kw, header) => (kw === 'extension' ? colonParams(/\(([^()]*)\)/.exec(header)?.[1] ?? '') : []),
    // `given orderOrdering: Ordering[Order] with` implementa Ordering
    basesOf: (header) =>
      /^\s*:/.test(header)
        ? [{ name: mainTypeName(header.replace(/^\s*:/, '').replace(/\bwith\b[\s\S]*$/, '').replace(/\[[\s\S]*$/, '')) ?? '', kind: 'implements' as const }].filter((b) => b.name)
        : scalaBases(header),
    afterIndex: (idx, types) => {
      for (const t of types) {
        if (!t.info) continue;
        // un trait con métodos implementados o valores (`def f = …`, `val x = …`) es un mixin, no una interfaz:
        // se dibuja como clase (su firma sigue diciendo `trait`)
        if (t.kw === 'trait' && t.info.node.kind === 'interface') {
          let code = t.info.node.code;
          for (let k = 0; k < 4; k++) code = code.replace(/\([^()]*\)/g, '');
          const lines = code.split('\n').slice(1);
          if (lines.some((l) => /^\s*(?:(?:override|final|protected|private|lazy|implicit|inline)(?:\[[^\]]*\])?\s+)*(?:def|val|var|given)\b[^\n]*?[={]/.test(l))) t.info.node.kind = 'class';
        }
        // `implicit class RichOrder(o: Order) { def summary … }`: sus métodos se usan sobre Order
        if (/\bimplicit\s+class\b/.test(t.srcHeader)) {
          const target = idx.type(mainTypeName(/\(\s*(?:val\s+)?\w+\s*:\s*([\w.]+)/.exec(t.header)?.[1] ?? ''));
          if (target && target !== t.info)
            for (const [k, ids] of t.info.methods) if (!target.methods.has(k)) target.methods.set(k, ids);
        }
        // instancias implícitas (`given x: Ordering[Order] with`, `implicit object X extends Ordering[Order]`):
        // un parámetro `using`/`implicit` de ese tipo (si no es un tipo del proyecto) las usa
        if (t.kw === 'given' || /\bimplicit\s+object\b/.test(t.srcHeader))
          for (const b of t.info.bases) if (!idx.types.has(b) && !idx.aliases.has(b)) idx.aliases.set(b, t.info.node.name);
      }
    },
    funcRe: new RegExp(String.raw`(?<![\w.])${MODS}def\s+(?!this\b)()([A-Za-z_]\w*|[+\-*/%<>=!&|^~:]+(?=\s*[(\[]))`, 'g'),
    ctorRe: /(?<![\w.])def\s+this(?=\s*\()/g,
    fieldRe: new RegExp(String.raw`(?<=^|[\n}{])[ \t]*${MODS}(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.\[\], ]+?)\s*(?=[=\n]|$)`, 'g'),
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
