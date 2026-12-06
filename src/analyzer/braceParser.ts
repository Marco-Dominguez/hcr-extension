/**
 * Motor común para lenguajes de llaves con clases (C#, Java, Dart, PHP).
 *
 * No compila: con el texto ya enmascarado (sin comentarios ni contenido de strings)
 * recorre bloques por llaves para detectar namespaces, tipos, métodos, constructores,
 * propiedades y campos, y después resuelve llamadas usando tipos de campos, parámetros
 * y locales.
 *
 * Lo que cambia de un lenguaje a otro se describe con un `BraceDialect` (ver
 * csharpAnalyzer.ts, javaAnalyzer.ts, dartAnalyzer.ts y phpAnalyzer.ts). El motor no
 * pregunta nunca por el nombre del lenguaje: solo usa los ganchos del dialecto.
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

/** Tipo de constructor detectado por el dialecto. */
export type CtorKind = 'main' | 'named';

export interface BraceDialect {
  lang: Language;
  /** Oculta comentarios y contenido de strings sin mover posiciones (mismo largo, mismos saltos de línea). */
  mask: (src: string) => string;
  /**
   * Cabecera de tipo. Grupos: 1 palabra clave, 2 nombre, 5 parámetros de record,
   * 6 bases (`: A, B` o `extends A implements B`, según `keywordBases`).
   */
  typeRe: RegExp;
  /** Las bases se escriben con `extends/implements/with/on` en lugar de `: A, B`. */
  keywordBases: boolean;
  /** Admite funciones fuera de clases. */
  topLevelFunctions: boolean;
  /** Crea un bloque «▶ archivo» con el código suelto de nivel superior. */
  moduleNode: boolean;
  /** Alias de tipos declarados en los archivos (alias -> nombre real). */
  aliases?: (files: SourceFile[]) => Map<string, string>;
  /** Paquete del archivo e imports `nombre -> paquete` (Java), para clases con el mismo nombre. */
  fileScope?: (src: string) => { pkg?: string; imports: Map<string, string> };
  /** Referencias a métodos `Tipo::metodo` / `this::metodo` (Java). */
  methodRefs?: boolean;
  /** Bases que se declaran dentro del cuerpo del tipo (`use MiTrait;` en PHP). Recibe el cuerpo enmascarado. */
  bodyBases?: (body: string) => string[];
  /** Palabras que se refieren a la instancia actual (`this`, `self`…). */
  selfWords: string[];
  /** ¿La cabecera declara algo público/exportado? */
  isPublic: (header: string) => boolean;
  /** Atributos al inicio de una cabecera que hay que saltar, p. ej. `[HttpGet]` en C#. */
  leadingAttributes?: RegExp;
  /** Getter sin paréntesis (`int get total`): grupo 1 tipo, grupo 2 nombre. */
  getterRe?: RegExp;
  /** ¿Esta cabecera (antes del paréntesis) es una función de nivel superior? Por defecto: no tiene `=`. */
  isTopLevelFunction?: (before: string) => boolean;
  /** Clasifica un método como constructor. Por defecto: se llama igual que la clase. */
  ctorKind?: (name: string, prefix: string, className: string) => CtorKind | undefined;
  /** Constructor declarado sin cuerpo, terminado en `;` (Dart). */
  isBodylessCtor?: (before: string, className: string) => boolean;
  /** Tipo de retorno escrito después de los parámetros (`): Order` en PHP). */
  returnTypeAfterParams?: (after: string) => string;
  /** Campos declarados en los parámetros del constructor (propiedades promovidas de PHP). */
  promotedFields?: (params: string) => Array<{ name: string; type: string }>;
  /** El constructor llama a `super(...)` / `this(...)` dentro de su cuerpo (Java). */
  ctorCallsInBody?: boolean;
}

// --- Enmascarado compartido -----------------------------------------------------

/**
 * Enmascarado genérico estilo C (Java, Dart, PHP): comentarios `//` y `/* *\/`,
 * strings con comillas simples o dobles, y strings triples.
 */
export function maskCStyle(src: string, opts: { hashComments?: boolean; multilineStrings?: boolean; tripleSingle?: boolean }): string {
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
export function blankAnnotations(m: string): string {
  return m.replace(/@(?!interface\b)[A-Za-z_][\w.]*(\s*\((?:[^()]|\([^()]*\))*\))?/g, (s) => blank(s));
}

// --- Cabeceras de tipos -------------------------------------------------------

/** Java / Dart / PHP: `class A<T> extends B with M implements C, D` */
export const KEYWORD_TYPE_RE = /(?:^|\s)(class|interface|enum|record|trait|mixin|extension)\s+(?!(?:class|interface|on)\b)([A-Za-z_]\w*)\s*(<[^{]*?>)?\s*(\(([\s\S]*?)\))?\s*(?::\s*[\w?]+\s*)?((?:\b(?:extends|implements|with|on)\b[\s\S]*?)?)\s*$/;

/** `extends A implements B, C` -> [{A, extends}, {B, implements}, {C, implements}] */
export function keywordBases(clause: string, isInterface: boolean): Array<{ name: string; kind: 'extends' | 'implements' }> {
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

/** Analiza archivos de un lenguaje de llaves descrito por `D`. */
export function analyzeBraces(files: SourceFile[], D: BraceDialect): CodeGraph {
  const TYPE_RE = D.typeRe;
  const nodes: CodeNode[] = [];
  const edges = new EdgeSet();
  const warnings: string[] = [];
  const idx = new SymbolIndex();
  if (D.aliases) idx.aliases = D.aliases(files);
  if (D.fileScope)
    for (const f of files) {
      const s = D.fileScope(f.text);
      if (s.pkg !== undefined) idx.packages.set(f.path, s.pkg);
      idx.imports.set(f.path, s.imports);
    }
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
  // `extension X on Order { … }` (Dart): sus métodos se resuelven también desde Order
  for (const list of idx.types.values())
    for (const ext of list) {
      if (!/^\s*extension\b/.test(ext.node.signature)) continue;
      const target = idx.type(ext.bases[0], ext.node.file);
      if (!target) continue;
      for (const [name, ids] of ext.methods) if (!target.methods.has(name)) target.methods.set(name, ids);
    }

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
      // quitar atributos al inicio (p. ej. [HttpGet] en C#)
      let hdrOffset = 0;
      const attr = D.leadingAttributes ? D.leadingAttributes.exec(rawHeader) : null;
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
      exported: D.isPublic(header),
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
    if (D.bodyBases && open !== undefined && close !== undefined)
      for (const b of D.bodyBases(fc.masked.slice(open + 1, close))) {
        info.bases.push(b);
        mentions.push({ owner: id, text: b, file: fc.file, line, kind: 'extends' });
      }
    idx.addType(info);
    if (open !== undefined && close !== undefined) parseScope(fc, open + 1, close, info);
  }

  /** Getters/setters (`double get total`, `set discount(…)`): se calculan una vez, al resolver cuerpos. */
  const accessorIds = new Set<string>();
  const accessorNames = new Set<string>();
  let accessorsReady = false;
  function accessors() {
    if (!accessorsReady) {
      accessorsReady = true;
      for (const n of nodes)
        if (n.kind === 'method' && new RegExp(`\\b(get|set)\\s+${n.name}\\b`).test(n.signature)) {
          accessorIds.add(n.id);
          accessorNames.add(n.name);
        }
    }
    return accessorIds;
  }

  /** Cabecera de método/función (no tipo, no control de flujo). */
  function isMethodHeader(hdr: string): boolean {
    if (TYPE_RE.test(hdr)) return false;
    if (D.getterRe?.test(hdr)) return true;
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
    {
      const g = D.getterRe?.exec(header);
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
    const before = header.slice(0, parenIdx);
    return D.isTopLevelFunction ? D.isTopLevelFunction(before) : !/=/.test(before);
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
      // función de nivel superior con cuerpo de expresión (`int f() => …;`)
      if (D.topLevelFunctions && arrow >= 0 && parenIdx >= 0 && parenIdx < arrow && isTopLevelFunction(header, parenIdx)) {
        handleMethod(fc, header.slice(0, arrow), hStart, parenIdx, hStart + arrow + 2, at, at, undefined);
      } else noteLoose(fc, hStart, at + 1);
      return;
    }
    if (/\b(delegate|event)\b/.test(header)) return;
    if (D.getterRe && arrow >= 0) {
      const g = D.getterRe.exec(header.slice(0, arrow));
      if (g) {
        addFunction(fc, { name: g[2], header: header.slice(0, arrow), hStart, params: '', returnType: stripModifiers(g[1]), bodyStart: hStart + arrow + 2, bodyEnd: at, endPos: at, container, sigEnd: arrow });
        return;
      }
    }
    if (parenIdx >= 0 && (arrow < 0 || parenIdx < arrow) && !/=/.test(header.slice(0, parenIdx).replace(/=>/g, ''))) {
      if (arrow >= 0) {
        // método con cuerpo de expresión
        handleMethod(fc, header.slice(0, arrow), hStart, parenIdx, hStart + arrow + 2, at, at, container);
      } else if (D.isBodylessCtor?.(header.slice(0, parenIdx), container.node.name)) {
        // constructor sin cuerpo, p. ej. `Inventory(this.products);` en Dart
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
    let ctorKind: CtorKind | undefined;
    if (container) ctorKind = D.ctorKind ? D.ctorKind(name, prefix, container.node.name) : name === container.node.name ? 'main' : undefined;
    if (ctorKind === 'main') name = 'constructor';
    const closeParen = matchClose(header, parenIdx);
    const params = header.slice(parenIdx + 1, closeParen);
    let returnType = ctorKind ? '' : stripModifiers(prefix);
    const after = header.slice(closeParen + 1);
    if (D.returnTypeAfterParams) returnType = D.returnTypeAfterParams(after);
    const node = addFunction(fc, { name, header, hStart, params, returnType, bodyStart, bodyEnd, endPos, container, sigEnd: closeParen + 1, ctorKind });
    if (!node) return;
    // campos declarados en los parámetros del constructor (propiedades promovidas)
    if (D.promotedFields && ctorKind && container) {
      for (const f of D.promotedFields(params)) {
        const t = stripModifiers(f.type);
        if (!t) continue;
        container.fields.set(f.name, t);
        mentions.push({ owner: container.node.id, text: t, file: fc.file, line: node.line, kind: 'uses' });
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
      ctorKind?: CtorKind;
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
      exported: D.isPublic(o.header.slice(0, o.sigEnd)),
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
    // referencias a métodos (Java): this::tax, Item::cost, repo::save, Order::new
    if (D.methodRefs) {
      const mr = /(?<![\w.])([A-Za-z_]\w*)\s*::\s*([A-Za-z_]\w*)\b/g;
      while ((lm = mr.exec(body))) {
        const pos = pm.bodyStart + lm.index;
        const site = lm[2] === 'new' ? { chain: [], name: lm[1], isNew: true, pos } : { chain: [lm[1]], name: lm[2], isNew: false, pos };
        for (const r of resolveCall(idx, ctx, site)) if (r.id !== pm.owner.id) edges.add(pm.owner.id, r.id, r.kind, posToLine(starts, pos));
      }
    }
    // getters/setters (Dart): `cart.total`, `subtotal * 2`, `cart.discount = 5` sin paréntesis son llamadas
    if (D.getterRe && accessors().size) {
      const ar = /(?<![\w.$])((?:[A-Za-z_]\w*\s*\??\.\s*)*)([A-Za-z_]\w*)\b(?!\s*[(<])/g;
      while ((lm = ar.exec(body))) {
        if (!accessorNames.has(lm[2])) continue;
        const chain = lm[1] ? lm[1].split(/\s*\??\.\s*/).filter(Boolean) : [];
        if (chain.length === 0 && locals.has(lm[2])) continue;
        const pos = pm.bodyStart + lm.index;
        for (const r of resolveCall(idx, ctx, { chain, name: lm[2], isNew: false, pos }))
          if (accessorIds.has(r.id) && r.id !== pm.owner.id) edges.add(pm.owner.id, r.id, 'call', posToLine(starts, pos));
      }
    }
    // constructores: super(...) / this(...) dentro del cuerpo (Java) o : base(...) / : this(...) (C#, Dart)
    if (pm.owner.kind === 'constructor' && pm.type) {
      let chain = (pm.owner as CodeNode & { _chain?: string })._chain;
      let line = pm.owner.line;
      const inBody = /(?:^|[^\w.])(super|this)\s*\(/.exec(body);
      if (!chain && inBody && D.ctorCallsInBody) {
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

export const MODIFIERS =
  /\b(public|private|protected|internal|static|readonly|const|virtual|override|abstract|sealed|async|extern|unsafe|volatile|new|partial|required|file|fixed|final|transient|synchronized|native|default|strictfp|late|external|factory|covariant|function|var)\b/g;

export function stripModifiers(s: string): string {
  return s.replace(MODIFIERS, ' ').replace(/\s+/g, ' ').trim();
}
