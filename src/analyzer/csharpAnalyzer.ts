/**
 * Analizador heurístico para lenguajes de llaves con clases: C#, Java, Dart y PHP.
 * No compila: enmascara comentarios/strings y recorre bloques por llaves para detectar
 * namespaces, tipos, métodos, constructores, propiedades y campos. Luego resuelve
 * llamadas usando tipos de campos, parámetros y locales.
 *
 * Cada lenguaje es un "dialecto": cambia el enmascarado, la forma de las cabeceras de
 * tipos (`: Base` frente a `extends/implements`), los constructores y si admite
 * funciones de nivel superior.
 */
import { CodeGraph, CodeNode, EdgeSet, Language, NodeKind, SourceFile, oneLine } from './model';
import {
  SymbolIndex,
  TypeInfo,
  addTypeMentions,
  blank,
  dedentLines,
  findCalls,
  lineIndex,
  mainTypeName,
  matchClose,
  posToLine,
  resolveCall,
  splitTopLevel,
} from './heuristic';

export type BraceDialect = 'csharp' | 'java' | 'dart' | 'php';

interface Dialect {
  lang: Language;
  mask: (src: string) => string;
  typeRe: RegExp;
  /** Bases con `extends/implements/with/on` en lugar de `: A, B` */
  keywordBases: boolean;
  /** Admite funciones fuera de clases */
  topLevelFunctions: boolean;
  /** Crea un bloque «▶ archivo» con el código suelto de nivel superior */
  moduleNode: boolean;
  selfWords: string[];
  publicRe: RegExp;
}

// --- Enmascarado --------------------------------------------------------------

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

/**
 * Enmascarado genérico estilo C (Java, Dart, PHP): comentarios `//` y `/* *\/`,
 * strings con comillas simples o dobles, y strings triples.
 */
function maskCStyle(src: string, opts: { hashComments?: boolean; multilineStrings?: boolean; tripleSingle?: boolean }): string {
  let out = '';
  let i = 0;
  const n = src.length;
  const skipTo = (end: number, keepEnds: number) => {
    out += src.slice(i, i + keepEnds) + blank(src.slice(i + keepEnds, end - keepEnds)) + src.slice(end - keepEnds, end);
    i = end;
  };
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if ((c === '/' && c2 === '/') || (opts.hashComments && c === '#')) {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '/' && c2 === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (src.startsWith('"""', i) || (opts.tripleSingle && src.startsWith("'''", i))) {
      const q = src.slice(i, i + 3);
      const e = src.indexOf(q, i + 3);
      skipTo(e < 0 ? n : e + 3, 1);
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && (opts.multilineStrings || src[j] !== '\n')) j += src[j] === '\\' ? 2 : 1;
      skipTo(Math.min(n, j + 1), 1);
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Quita anotaciones `@Foo`, `@Foo(...)` (Java/Dart) sin mover posiciones. */
function blankAnnotations(m: string): string {
  return m.replace(/@(?!interface\b)[A-Za-z_][\w.]*(\s*\((?:[^()]|\([^()]*\))*\))?/g, (s) => blank(s));
}

function maskJava(src: string): string {
  return blankAnnotations(maskCStyle(src, {}));
}

function maskDart(src: string): string {
  return blankAnnotations(maskCStyle(src, { tripleSingle: true }));
}

/**
 * PHP: además del enmascarado, se normaliza para que el resto del analizador lo trate
 * como un lenguaje de puntos: `$this->a->b()` -> ` this .a .b()`, `A::b()` -> `A .b()`,
 * y se quitan los prefijos de namespace (`\App\Models\Order` -> `Order`).
 * Todo lo que está fuera de `<?php ... ?>` se oculta.
 */
function maskPhp(src: string): string {
  // fuera de <?php ?> es HTML
  let visible = '';
  let pos = 0;
  const open = /<\?(?:php\b|=)?/g;
  let m: RegExpExecArray | null;
  const hasTag = /<\?(php\b|=)/.test(src);
  if (!hasTag) visible = src;
  else {
    while ((m = open.exec(src))) {
      visible += blank(src.slice(pos, m.index + m[0].length));
      const close = src.indexOf('?>', m.index + m[0].length);
      const end = close < 0 ? src.length : close;
      visible += src.slice(m.index + m[0].length, end);
      pos = end;
      open.lastIndex = end;
    }
    visible += blank(src.slice(pos));
  }
  // heredoc / nowdoc
  visible = visible.replace(/<<<\s*['"]?([A-Za-z_]\w*)['"]?[^\n]*\n[\s\S]*?\n[ \t]*\1\b/g, (s) => blank(s));
  let out = maskCStyle(visible, { hashComments: true, multilineStrings: true });
  out = out
    .replace(/\?->/g, '  .')
    .replace(/->/g, ' .')
    .replace(/::/g, ' .')
    .replace(/\$/g, ' ')
    .replace(/\\?(?:[A-Za-z_]\w*\\)+/g, (s) => blank(s));
  return out;
}

// --- Cabeceras de tipos -------------------------------------------------------

const CSHARP_TYPE_RE = /(?:^|\s)(class|interface|struct|enum|record(?:\s+class|\s+struct)?)\s+([A-Za-z_]\w*)\s*(<[^>]*>)?\s*(\(([\s\S]*?)\))?\s*(?::\s*([\s\S]*?))?\s*(\bwhere\b[\s\S]*)?$/;
/** Java / Dart / PHP: `class A<T> extends B with M implements C, D` */
const KEYWORD_TYPE_RE = /(?:^|\s)(class|interface|enum|record|trait|mixin|extension)\s+(?!(?:class|interface|on)\b)([A-Za-z_]\w*)\s*(<[^{]*?>)?\s*(\(([\s\S]*?)\))?\s*(?::\s*[\w?]+\s*)?((?:\b(?:extends|implements|with|on)\b[\s\S]*?)?)\s*$/;

const DIALECTS: Record<BraceDialect, Dialect> = {
  csharp: { lang: 'csharp', mask: maskCSharp, typeRe: CSHARP_TYPE_RE, keywordBases: false, topLevelFunctions: false, moduleNode: false, selfWords: ['this'], publicRe: /\bpublic\b/ },
  java: { lang: 'java', mask: maskJava, typeRe: KEYWORD_TYPE_RE, keywordBases: true, topLevelFunctions: false, moduleNode: false, selfWords: ['this'], publicRe: /\bpublic\b/ },
  dart: { lang: 'dart', mask: maskDart, typeRe: KEYWORD_TYPE_RE, keywordBases: true, topLevelFunctions: true, moduleNode: false, selfWords: ['this'], publicRe: /^(?![\s\S]*\b_\w*\s*\()/ },
  php: { lang: 'php', mask: maskPhp, typeRe: KEYWORD_TYPE_RE, keywordBases: true, topLevelFunctions: true, moduleNode: true, selfWords: ['this', 'self', 'static'], publicRe: /^(?![\s\S]*\b(private|protected)\b)/ },
};

/** `extends A implements B, C` -> [{A, extends}, {B, implements}, {C, implements}] */
function keywordBases(clause: string, isInterface: boolean): Array<{ name: string; kind: 'extends' | 'implements' }> {
  const out: Array<{ name: string; kind: 'extends' | 'implements' }> = [];
  const re = /\b(extends|implements|with|on)\b([\s\S]*?)(?=\b(?:extends|implements|with|on)\b|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clause))) {
    for (const b of splitTopLevel(m[2])) {
      const name = mainTypeName(b);
      if (name) out.push({ name, kind: m[1] === 'extends' || isInterface ? 'extends' : 'implements' });
    }
  }
  return out;
}

const NOT_FUNCTION_NAMES = new Set(['if', 'for', 'foreach', 'while', 'switch', 'catch', 'elseif', 'try', 'do', 'using', 'lock', 'fixed', 'synchronized', 'declare', 'match']);

interface PendingMember {
  owner: CodeNode;
  type?: TypeInfo;
  bodyStart: number;
  bodyEnd: number;
  params: string;
  file: string;
}

interface FileCtx {
  file: string;
  src: string;
  masked: string;
  starts: number[];
}

export function analyzeCSharp(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, 'csharp');
}
export function analyzeJava(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, 'java');
}
export function analyzeDart(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, 'dart');
}
export function analyzePhp(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, 'php');
}

export function analyzeBraces(files: SourceFile[], dialectName: BraceDialect): CodeGraph {
  const D = DIALECTS[dialectName];
  const TYPE_RE = D.typeRe;
  const nodes: CodeNode[] = [];
  const edges = new EdgeSet();
  const warnings: string[] = [];
  const idx = new SymbolIndex();
  const pending: PendingMember[] = [];
  /** menciones de tipos a resolver al final (cuando ya se conocen todos los tipos) */
  const mentions: Array<{ owner: string; text: string; file: string; line: number; kind: 'uses' | 'extends' | 'implements' }> = [];
  const ids = new Set<string>();
  /** código suelto de nivel superior por archivo (PHP): rangos [inicio, fin) */
  const loose = new Map<string, { fc: FileCtx; ranges: Array<[number, number]> }>();

  const uniqueId = (base: string) => {
    let id = base;
    let i = 2;
    while (ids.has(id)) id = `${base}~${i++}`;
    ids.add(id);
    return id;
  };

  const fileCtx = new Map<string, FileCtx>();
  for (const f of files) {
    try {
      const src = f.text.replace(/\r\n?/g, '\n');
      const fc: FileCtx = { file: f.path, src, masked: D.mask(src), starts: lineIndex(src) };
      fileCtx.set(f.path, fc);
      parseScope(fc, 0, fc.masked.length, undefined);
    } catch (e) {
      warnings.push(`Error analizando ${f.path}: ${String(e)}`);
    }
  }
  if (D.moduleNode) for (const [file, l] of loose) addModuleNode(file, l.fc, l.ranges);
  idx.finalize();

  function code(fc: FileCtx, start: number, end: number): string {
    const ls = fc.src.lastIndexOf('\n', start - 1) + 1;
    return dedentLines(fc.src.slice(ls, end).split('\n'));
  }

  /** Busca el fin de la siguiente declaración: ';' o '{' a nivel superior. */
  function nextStatement(m: string, pos: number, end: number): { delim: ';' | '{' | null; at: number } {
    let depth = 0;
    let sawAssign = false;
    for (let i = pos; i < end; i++) {
      const c = m[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (depth === 0) {
        if (c === ';') return { delim: ';', at: i };
        if (c === '=' && m[i + 1] !== '=' && !'<>!='.includes(m[i - 1])) sawAssign = true;
        if (c === '{') {
          if (sawAssign) {
            i = matchClose(m, i);
            continue;
          }
          return { delim: '{', at: i };
        }
        if (c === '}') return { delim: null, at: i };
      }
    }
    return { delim: null, at: end };
  }

  function parseScope(fc: FileCtx, start: number, end: number, container: TypeInfo | undefined) {
    const m = fc.masked;
    let pos = start;
    while (pos < end) {
      while (pos < end && /\s/.test(m[pos])) pos++;
      if (pos >= end) break;
      const st = nextStatement(m, pos, end);
      if (st.delim === null) {
        pos = st.at + 1;
        continue;
      }
      const rawHeader = m.slice(pos, st.at);
      // quitar atributos [Foo(...)] de C#
      let hdrOffset = 0;
      const attr = D.lang === 'csharp' ? /^\s*(\[[^\]]*\]\s*)+/.exec(rawHeader) : null;
      if (attr) hdrOffset = attr[0].length;
      const header = rawHeader.slice(hdrOffset);
      const hStart = pos + hdrOffset + (header.length - header.trimStart().length);

      if (st.delim === '{') {
        const close = matchClose(m, st.at);
        handleBlock(fc, header.trim(), hStart, st.at, close, container);
        pos = close + 1;
        // propiedad con inicializador: { get; set; } = new();
        let k = pos;
        while (k < end && /\s/.test(m[k])) k++;
        if (m[k] === '=' && m[k + 1] !== '>') {
          const st2 = nextStatement(m, k + 1, end);
          pos = st2.at + 1;
        }
      } else {
        handleSemicolon(fc, header.trim(), hStart, st.at, container);
        pos = st.at + 1;
      }
    }
  }

  function isTypeHeader(header: string): boolean {
    return TYPE_RE.test(header) && !/^[^(]*\([^)]*\)\s*$/.test(header.split(/\b(class|interface|struct|enum|record|trait|mixin|extension)\b/)[0]);
  }

  function handleType(fc: FileCtx, header: string, hStart: number, endPos: number, open: number | undefined, close: number | undefined, container: TypeInfo | undefined) {
    const tm = TYPE_RE.exec(header)!;
    const kw = tm[1].split(/\s+/)[0];
    let kind: NodeKind = kw === 'interface' ? 'interface' : kw === 'enum' ? 'enum' : kw === 'struct' ? 'struct' : kw === 'record' ? 'record' : 'class';
    if (/record\s+struct/.test(tm[1])) kind = 'struct';
    const name = tm[2];
    const line = posToLine(fc.starts, hStart);
    const endLine = posToLine(fc.starts, close ?? endPos);
    const id = uniqueId(`${fc.file}#${container ? container.node.name + '.' : ''}${name}`);
    const node: CodeNode = {
      id,
      name,
      label: container ? `${container.node.name}.${name}` : name,
      kind,
      file: fc.file,
      language: D.lang,
      line,
      endLine,
      code: summarize(fc, hStart, (close ?? endPos) + 1),
      signature: oneLine(
        fc.src
          .slice(hStart, hStart + header.length)
          .replace(D.keywordBases ? /\s+\b(extends|implements|with|on)\b[\s\S]*$/ : /\s*:\s*[\s\S]*$/, '')
          .replace(/\([\s\S]*\)/, '(…)'),
      ),
      exported: D.publicRe.test(header),
    };
    nodes.push(node);
    idx.nodes.set(id, node);
    const info: TypeInfo = { node, bases: [], fields: new Map(), methods: new Map() };
    if (D.keywordBases) {
      for (const b of keywordBases(tm[6] ?? '', kind === 'interface')) {
        info.bases.push(b.name);
        mentions.push({ owner: id, text: b.name, file: fc.file, line, kind: b.kind });
      }
    } else {
      const baseList = tm[6] ? splitTopLevel(tm[6]) : [];
      baseList.forEach((b, i) => {
        const bn = mainTypeName(b);
        if (!bn) return;
        info.bases.push(bn);
        const isIface = /^I[A-Z]/.test(bn) || kind === 'interface';
        mentions.push({ owner: id, text: bn, file: fc.file, line, kind: isIface || i > 0 ? (kind === 'interface' ? 'extends' : 'implements') : 'extends' });
      });
    }
    // record con constructor primario: record Order(int Id, List<OrderItem> Items)
    if (tm[5]) {
      for (const p of splitTopLevel(tm[5])) {
        const pm = /([\s\S]*?)\s+([A-Za-z_]\w*)\s*(=.*)?$/.exec(p.trim().replace(/^\[[^\]]*\]\s*/, ''));
        if (pm) {
          info.fields.set(pm[2], mainTypeName(pm[1]) ?? pm[1]);
          mentions.push({ owner: id, text: pm[1], file: fc.file, line, kind: 'uses' });
        }
      }
    }
    idx.addType(info);
    if (open !== undefined && close !== undefined) parseScope(fc, open + 1, close, info);
  }

  /** Cabecera de método/función (no tipo, no control de flujo). */
  function isMethodHeader(hdr: string): boolean {
    if (TYPE_RE.test(hdr)) return false;
    if (D.lang === 'dart' && /\bget\s+[A-Za-z_]\w*\s*$/.test(hdr)) return true;
    const p = topLevelParen(hdr);
    if (p < 0) return false;
    const nm = /([A-Za-z_]\w*)\s*(<[^()]*>)?\s*$/.exec(hdr.slice(0, p));
    return !!nm && !NOT_FUNCTION_NAMES.has(nm[1]);
  }

  function summarize(fc: FileCtx, start: number, end: number): string {
    // Colapsa cuerpos de métodos a { … } para la tarjeta de la clase
    const m = fc.masked;
    let out = '';
    let pos = fc.src.lastIndexOf('\n', start - 1) + 1;
    const open = m.indexOf('{', start);
    if (open < 0 || open > end) return code(fc, start, end);
    let i = open + 1;
    out += fc.src.slice(pos, i);
    pos = i;
    const close = matchClose(m, open);
    while (i < close) {
      const st = nextStatement(m, i, close);
      if (st.delim === '{') {
        const c = matchClose(m, st.at);
        const hdr = m.slice(i, st.at).trim();
        const multi = fc.src.slice(st.at, c).includes('\n');
        if (multi && isMethodHeader(hdr)) {
          out += fc.src.slice(pos, st.at) + '{ … }';
          pos = c + 1;
        }
        i = c + 1;
      } else if (st.delim === ';') i = st.at + 1;
      else break;
    }
    out += fc.src.slice(pos, end);
    return dedentLines(out.split('\n'));
  }

  function noteLoose(fc: FileCtx, start: number, end: number) {
    if (!D.moduleNode) return;
    const l = loose.get(fc.file) ?? { fc, ranges: [] };
    l.ranges.push([start, end]);
    loose.set(fc.file, l);
  }

  function handleBlock(fc: FileCtx, header: string, hStart: number, open: number, close: number, container: TypeInfo | undefined) {
    if (/^(\w+\s+)*namespace\s+[\w.]+$/.test(header) || /^namespace\b/.test(header)) {
      parseScope(fc, open + 1, close, undefined);
      return;
    }
    if (isTypeHeader(header)) {
      handleType(fc, header, hStart, close, open, close, container);
      return;
    }
    const parenIdx = topLevelParen(header);
    if (!container) {
      if (D.topLevelFunctions && parenIdx >= 0 && isTopLevelFunction(header, parenIdx)) {
        handleMethod(fc, header, hStart, parenIdx, open + 1, close, close, undefined);
      } else {
        noteLoose(fc, hStart, close + 1); // if/foreach/… sueltos (PHP)
      }
      return;
    }
    if (D.lang === 'dart') {
      const g = /^([\s\S]*?)\bget\s+([A-Za-z_]\w*)\s*$/.exec(header);
      if (g) {
        addFunction(fc, { name: g[2], header, hStart, params: '', returnType: stripModifiers(g[1]), bodyStart: open + 1, bodyEnd: close, endPos: close, container, sigEnd: header.length });
        return;
      }
    }
    if (parenIdx >= 0) {
      handleMethod(fc, header, hStart, parenIdx, open + 1, close, close, container);
    } else {
      // propiedad con accesores
      handleProperty(fc, header, hStart, container, open, close);
    }
  }

  function isTopLevelFunction(header: string, parenIdx: number): boolean {
    const nm = /([A-Za-z_]\w*)\s*(<[^()]*>)?\s*$/.exec(header.slice(0, parenIdx));
    if (!nm || NOT_FUNCTION_NAMES.has(nm[1])) return false;
    if (D.lang === 'php') return /\bfunction\b/.test(header.slice(0, parenIdx));
    return !/=/.test(header.slice(0, parenIdx));
  }

  function handleSemicolon(fc: FileCtx, header: string, hStart: number, at: number, container: TypeInfo | undefined) {
    if (!header) return;
    if (/^(global\s+)?(using|use|import|package|library|part|export|require|require_once|include|include_once)\b/.test(header) || /^namespace\b/.test(header)) return;
    if (isTypeHeader(header) && !/=/.test(header.split(/\b(class|interface|struct|enum|record|trait|mixin|extension)\b/)[0])) {
      handleType(fc, header, hStart, at, undefined, undefined, container);
      return;
    }
    const arrow = topLevelArrow(header);
    const parenIdx = topLevelParen(header);
    if (!container) {
      // Dart: función de nivel superior con cuerpo de expresión
      if (D.topLevelFunctions && arrow >= 0 && parenIdx >= 0 && parenIdx < arrow && isTopLevelFunction(header, parenIdx)) {
        handleMethod(fc, header.slice(0, arrow), hStart, parenIdx, hStart + arrow + 2, at, at, undefined);
      } else noteLoose(fc, hStart, at + 1);
      return;
    }
    if (/\b(delegate|event)\b/.test(header)) return;
    if (D.lang === 'dart') {
      const g = /^([\s\S]*?)\bget\s+([A-Za-z_]\w*)\s*$/.exec(arrow >= 0 ? header.slice(0, arrow) : '');
      if (g) {
        addFunction(fc, { name: g[2], header: header.slice(0, arrow), hStart, params: '', returnType: stripModifiers(g[1]), bodyStart: hStart + arrow + 2, bodyEnd: at, endPos: at, container, sigEnd: arrow });
        return;
      }
    }
    if (parenIdx >= 0 && (arrow < 0 || parenIdx < arrow) && !/=/.test(header.slice(0, parenIdx).replace(/=>/g, ''))) {
      if (arrow >= 0) {
        // método con cuerpo de expresión
        handleMethod(fc, header.slice(0, arrow), hStart, parenIdx, hStart + arrow + 2, at, at, container);
      } else if (D.lang === 'dart' && isDartCtor(header.slice(0, parenIdx), container)) {
        // Dart: constructor sin cuerpo, p. ej. `Inventory(this.products);` o con lista de inicialización
        handleMethod(fc, header, hStart, parenIdx, at, at, at, container);
      } else {
        // método abstracto / de interfaz: solo tipos
        mentions.push({ owner: container.node.id, text: header.slice(0, parenIdx).replace(/\b[A-Za-z_]\w*\s*$/, '') + header.slice(parenIdx), file: fc.file, line: posToLine(fc.starts, hStart), kind: 'uses' });
      }
      return;
    }
    // campo o propiedad con =>
    const decl = arrow >= 0 ? header.slice(0, arrow) : header.split(/=(?!>)/)[0];
    const fm = /^([\s\S]*?)\s+([A-Za-z_]\w*)\s*$/.exec(decl.trim());
    if (fm) {
      const typeText = stripModifiers(fm[1]);
      if (!typeText) return;
      if (container.node.kind === 'enum') return;
      container.fields.set(fm[2], typeText);
      mentions.push({ owner: container.node.id, text: typeText, file: fc.file, line: posToLine(fc.starts, hStart), kind: 'uses' });
    }
  }

  function isDartCtor(before: string, container: TypeInfo): boolean {
    const b = before.replace(/\b(const|factory|external)\b/g, '').trim();
    return b === container.node.name || b.startsWith(container.node.name + '.');
  }

  function handleProperty(fc: FileCtx, header: string, hStart: number, container: TypeInfo, _open: number, _close: number) {
    const fm = /^([\s\S]*?)\s+([A-Za-z_]\w*)\s*$/.exec(header);
    if (!fm) return;
    const typeText = stripModifiers(fm[1]);
    if (!typeText) return;
    container.fields.set(fm[2], typeText);
    mentions.push({ owner: container.node.id, text: typeText, file: fc.file, line: posToLine(fc.starts, hStart), kind: 'uses' });
  }

  function handleMethod(fc: FileCtx, header: string, hStart: number, parenIdx: number, bodyStart: number, bodyEnd: number, endPos: number, container: TypeInfo | undefined) {
    const before = header.slice(0, parenIdx);
    const nm = /(~?)([A-Za-z_]\w*)\s*(<[^()]*>)?\s*$/.exec(before);
    if (!nm) return;
    if (/\boperator\b/.test(before)) return;
    if (nm[1]) return; // destructor
    let name = nm[2];
    const prefix = before.slice(0, nm.index);
    let ctorKind: 'main' | 'named' | undefined;
    if (container) {
      if (D.lang === 'php') ctorKind = name === '__construct' ? 'main' : undefined;
      else if (name === container.node.name) ctorKind = 'main';
      else if (D.lang === 'dart' && new RegExp(`(^|\\s)${container.node.name}\\s*\\.\\s*$`).test(prefix)) ctorKind = 'named';
    }
    if (ctorKind === 'main') name = 'constructor';
    const closeParen = matchClose(header, parenIdx);
    const params = header.slice(parenIdx + 1, closeParen);
    let returnType = ctorKind ? '' : stripModifiers(prefix);
    const after = header.slice(closeParen + 1);
    if (D.lang === 'php') {
      const rt = /^\s*:\s*([?\w|\s]+?)\s*$/.exec(after);
      returnType = rt ? rt[1] : '';
    }
    const node = addFunction(fc, { name, header, hStart, params, returnType, bodyStart, bodyEnd, endPos, container, sigEnd: closeParen + 1, ctorKind });
    if (!node) return;
    // PHP: promoción de propiedades en el constructor
    if (D.lang === 'php' && ctorKind && container) {
      for (const p of splitTopLevel(params)) {
        const pm = /\b(public|private|protected|readonly)\b([\s\S]*?)\s+([A-Za-z_]\w*)\s*(=[\s\S]*)?$/.exec(p.trim());
        if (pm) {
          const t = stripModifiers(pm[2]);
          if (t) {
            container.fields.set(pm[3], t);
            mentions.push({ owner: container.node.id, text: t, file: fc.file, line: node.line, kind: 'uses' });
          }
        }
      }
    }
    // : base(...) / : this(...) / : super(...)
    const chained = /:\s*(base|this|super)\s*[.(]/.exec(after);
    if (chained) (node as CodeNode & { _chain?: string })._chain = chained[1] === 'this' ? 'this' : 'base';
  }

  function addFunction(
    fc: FileCtx,
    o: {
      name: string;
      header: string;
      hStart: number;
      params: string;
      returnType: string;
      bodyStart: number;
      bodyEnd: number;
      endPos: number;
      container: TypeInfo | undefined;
      sigEnd: number;
      ctorKind?: 'main' | 'named';
    },
  ): CodeNode | undefined {
    const { container } = o;
    const label = container ? `${container.node.name}.${o.name}` : o.name;
    const id = uniqueId(`${fc.file}#${label}`);
    const node: CodeNode = {
      id,
      name: o.name,
      label,
      kind: o.ctorKind ? 'constructor' : container ? 'method' : 'function',
      parent: container?.node.id,
      file: fc.file,
      language: D.lang,
      line: posToLine(fc.starts, o.hStart),
      endLine: posToLine(fc.starts, o.endPos),
      code: code(fc, o.hStart, o.endPos + 1),
      signature: oneLine(fc.src.slice(o.hStart, o.hStart + o.sigEnd)),
      exported: D.publicRe.test(o.header.slice(0, o.sigEnd)),
      isAsync: /\basync\b/.test(o.header),
    };
    nodes.push(node);
    idx.nodes.set(id, node);
    if (container) {
      edges.add(container.node.id, id, 'member');
      if (o.ctorKind === 'main') container.ctor = id;
      else {
        const list = container.methods.get(o.name) ?? [];
        list.push(id);
        container.methods.set(o.name, list);
      }
    } else idx.addFunction(node);
    if (o.returnType) mentions.push({ owner: id, text: o.returnType, file: fc.file, line: node.line, kind: 'uses' });
    mentions.push({ owner: id, text: o.params, file: fc.file, line: node.line, kind: 'uses' });
    pending.push({ owner: node, type: container, bodyStart: o.bodyStart, bodyEnd: o.bodyEnd, params: o.params, file: fc.file });
    return node;
  }

  /** PHP: bloque «▶ archivo» con las sentencias de nivel superior. */
  function addModuleNode(file: string, fc: FileCtx, ranges: Array<[number, number]>) {
    const meaningful = ranges.filter(([s, e]) => fc.masked.slice(s, e).trim().length > 0);
    if (!meaningful.length) return;
    const lines = new Set<number>();
    for (const [s, e] of meaningful) for (let l = posToLine(fc.starts, s); l <= posToLine(fc.starts, Math.max(s, e - 1)); l++) lines.add(l);
    const sorted = [...lines].sort((a, b) => a - b);
    const srcLines = fc.src.split('\n');
    const id = uniqueId(`${file}#<module>`);
    const node: CodeNode = {
      id,
      name: '<module>',
      label: `▶ ${file.replace(/\\/g, '/').split('/').pop()}`,
      kind: 'function',
      file,
      language: D.lang,
      line: sorted[0],
      endLine: sorted[sorted.length - 1],
      code: dedentLines(sorted.map((l) => srcLines[l])),
      signature: 'código de nivel superior',
    };
    nodes.push(node);
    idx.nodes.set(id, node);
    for (const [s, e] of meaningful) pending.push({ owner: node, bodyStart: s, bodyEnd: e, params: '', file });
  }

  // --- Segunda pasada: resolver menciones de tipos y llamadas --------------------
  for (const mt of mentions) addTypeMentions(idx, edges, mt.owner, mt.text, mt.file, mt.line, mt.kind);

  for (const pm of pending) {
    const fc = fileCtx.get(pm.file)!;
    const { masked, starts } = fc;
    const body = masked.slice(pm.bodyStart, pm.bodyEnd);
    const locals = new Map<string, string>();
    // parámetros
    for (const p of splitTopLevel(pm.params)) {
      const mm = /([\s\S]*?)\s+([A-Za-z_]\w*)\s*(=[\s\S]*)?$/.exec(p.trim().replace(/^\[[^\]]*\]\s*/, '').replace(/^[{[]|[}\]]$/g, ''));
      if (mm) {
        const t = mainTypeName(stripModifiers(mm[1]), idx);
        if (t) locals.set(mm[2], t);
      }
    }
    // locales: "Tipo x =", "var x = new Tipo(", "final x = Tipo(", "x = new Tipo(" (PHP)
    const localRe = /\b([A-Z_a-z][\w.]*(?:<[^<>;()]*>)?\??)\s+([A-Za-z_]\w*)\s*(=(?!=)|;|:(?!:)|\bin\b)/g;
    let lm: RegExpExecArray | null;
    while ((lm = localRe.exec(body))) {
      const t = lm[1];
      if (['var', 'final', 'const', 'late', 'val'].includes(t)) {
        const rest = body.slice(lm.index + lm[0].length, lm.index + lm[0].length + 120);
        const nm = /^\s*(?:await\s+)?new\s+([A-Za-z_]\w*)/.exec(rest);
        if (nm) locals.set(lm[2], nm[1]);
        else {
          const sm = /^\s*(?:await\s+)?([A-Za-z_]\w*)\s*[.(]/.exec(rest);
          if (sm && idx.type(sm[1])) locals.set(lm[2], sm[1]);
        }
      } else if (!['return', 'new', 'await', 'else', 'case', 'throw', 'is', 'as', 'out', 'ref', 'echo', 'yield'].includes(t)) {
        const mt = mainTypeName(t, idx);
        if (mt) locals.set(lm[2], mt);
      }
      // los locales también pueden referenciar tipos
      addTypeMentions(idx, edges, pm.owner.id, t, pm.file, posToLine(starts, pm.bodyStart + lm.index));
    }
    const assignNew = /(?:^|[^\w.])([A-Za-z_]\w*)\s*=\s*(?:await\s+)?new\s+([A-Za-z_]\w*)/g;
    while ((lm = assignNew.exec(body))) if (!locals.has(lm[1]) && idx.type(lm[2])) locals.set(lm[1], lm[2]);

    const ctx = { ownerId: pm.owner.id, typeName: pm.type?.node.name, locals, selfWords: D.selfWords, file: pm.file };
    for (const c of findCalls(body, pm.bodyStart, { newKeyword: true })) {
      for (const r of resolveCall(idx, ctx, c)) {
        if (r.id !== pm.owner.id || r.kind === 'call') edges.add(pm.owner.id, r.id, r.kind, posToLine(starts, c.pos));
      }
    }
    // constructores: super(...) / this(...) dentro del cuerpo (Java) o : base(...) / : this(...) (C#, Dart)
    if (pm.owner.kind === 'constructor' && pm.type) {
      let chain = (pm.owner as CodeNode & { _chain?: string })._chain;
      let line = pm.owner.line;
      const inBody = /(?:^|[^\w.])(super|this)\s*\(/.exec(body);
      if (!chain && inBody && D.lang === 'java') {
        chain = inBody[1] === 'this' ? 'this' : 'base';
        line = posToLine(starts, pm.bodyStart + inBody.index);
      }
      if (chain) {
        const target = chain === 'this' ? pm.type : idx.type(pm.type.bases[0]);
        if (target?.ctor && target.ctor !== pm.owner.id) edges.add(pm.owner.id, target.ctor, 'call', line);
      }
      delete (pm.owner as CodeNode & { _chain?: string })._chain;
    }
  }

  // quitar «▶ archivo» que no llama a nada
  const allEdges = edges.values();
  const drop = new Set(nodes.filter((n) => n.name === '<module>' && !allEdges.some((e) => e.from === n.id && e.kind === 'call')).map((n) => n.id));
  return {
    nodes: nodes.filter((n) => !drop.has(n.id)),
    edges: allEdges.filter((e) => !drop.has(e.from) && !drop.has(e.to)),
    files: files.map((f) => f.path),
    warnings,
  };
}

function topLevelParen(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '<') depth++;
    else if (c === '>' && s[i - 1] !== '=') depth = Math.max(0, depth - 1);
    else if (c === '(' && depth === 0) return i;
    else if (c === '=' && s[i + 1] !== '>' && depth === 0) return -1;
  }
  return -1;
}

function topLevelArrow(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length - 1; i++) {
    const c = s[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && c === '=' && s[i + 1] === '>') return i;
  }
  return -1;
}

const MODIFIERS =
  /\b(public|private|protected|internal|static|readonly|const|virtual|override|abstract|sealed|async|extern|unsafe|volatile|new|partial|required|file|fixed|final|transient|synchronized|native|default|strictfp|late|external|factory|covariant|function|var)\b/g;

function stripModifiers(s: string): string {
  return s.replace(MODIFIERS, ' ').replace(/\s+/g, ' ').trim();
}
