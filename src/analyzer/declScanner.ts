/**
 * Motor común para lenguajes de llaves con anotaciones `nombre: Tipo` y sin `;`
 * obligatorio: Kotlin, Swift, Rust y Scala.
 *
 * En lugar de recorrer sentencias (como braceParser.ts), busca declaraciones con
 * expresiones regulares (tipos y funciones), calcula sus cuerpos por llaves y decide a
 * qué tipo pertenece cada función por anidamiento. Los bloques que solo añaden miembros a
 * otro tipo (`impl X` en Rust, `extension X` en Swift, `companion object` en Kotlin) se
 * unen a ese tipo. Después resuelve llamadas con el resolutor heurístico común.
 */
import { FileText, GraphBuilder, fileText } from './graphBuilder';
import { SymbolIndex, TypeInfo, addTypeMentions, blank, findCalls, mainTypeName, matchClose, resolveCall, splitTopLevel } from './heuristic';
import { CodeGraph, CodeNode, Language, NodeKind, SourceFile } from './model';

export interface DeclDialect {
  lang: Language;
  mask: (src: string) => string;
  /** Global. Grupos: 1 palabra clave, 2 nombre (puede faltar). La coincidencia termina tras el nombre. */
  typeRe: RegExp;
  /** Clase de bloque de una palabra clave; 'members' = solo añade miembros a otro tipo (impl, extension). */
  typeKind: (kw: string, header: string, name?: string) => NodeKind | 'members';
  /** Para bloques 'members': nombre del tipo destino y bases que añade (`impl Trait for Tipo`). */
  membersTarget?: (kw: string, name: string | undefined, header: string, enclosing?: string) => { target?: string; bases: string[] };
  /** Bases declaradas en la cabecera del tipo. */
  basesOf: (header: string) => Array<{ name: string; kind: 'extends' | 'implements' }>;
  /** Global. Grupos: 1 tipo receptor de extensión (opcional), 2 nombre. Termina justo antes de `(` o `<`. */
  funcRe: RegExp;
  /** Global. Constructores sin palabra de función (`init(` en Swift, `constructor(` en Kotlin). Termina antes de `(`. */
  ctorRe?: RegExp;
  /** Nombres de función que son constructores (p. ej. `new` en Rust no lo es: es una función asociada). */
  ctorNames?: string[];
  /** Campos dentro del cuerpo de un tipo. Global. Grupos: 1 nombre, 2 tipo. */
  fieldRe: RegExp;
  /** Campos en los parámetros de la cabecera (`class A(val x: T)` en Kotlin/Scala). */
  headerFieldRe?: RegExp;
  /** Variables locales. Global. Grupos: 1 nombre, 2 tipo anotado (opcional), 3 lo que sigue a `=`. */
  localRe: RegExp;
  selfWords: string[];
  /** Palabra que significa "el tipo actual" (`Self` en Rust y Swift). */
  selfType?: string;
  /** Las llamadas sin receptor pueden ser métodos del tipo (Kotlin, Swift, Scala; no en Rust). */
  bareCallsAreMethods: boolean;
  /** Funciones con cuerpo de expresión: `fun f() = …` (Kotlin, Scala). */
  exprBodies: boolean;
  /** Normaliza el cuerpo para el resolutor (p. ej. `::` -> ` .`), sin mover posiciones. */
  normalize?: (body: string) => string;
  isPublic: (header: string) => boolean;
  /** Funciones sin lista de parámetros (`def total: Double = …` en Scala). */
  optionalParams?: boolean;
  /** Constructor primario en la cabecera (`class A(val inv: Inventory)` en Kotlin/Scala): se dibuja como bloque. */
  primaryCtor?: boolean;
  /** Parámetro implícito de las lambdas (`it` en Kotlin): activa el tipado de lambdas y de `apply`/`with`. */
  implicitParam?: string;
  /** Propiedades calculadas (`var total: Double {`). Grupo 1: nombre. Debe terminar en la `{` del cuerpo. */
  computedProps?: RegExp;
  /** Alias de importación de un archivo (enmascarado): pares [alias, nombre real]. */
  useAliases?: (masked: string) => Array<[string, string]>;
  /** Variables que un bloque da a sus funciones (`extension (c: Circle)` en Scala). */
  blockLocals?: (kw: string, header: string) => Array<{ name: string; type: string }>;
  /** Ajustes del índice tras conocer todos los tipos y métodos (clases implícitas, instancias `given`). */
  afterIndex?: (idx: SymbolIndex, types: Array<{ kw: string; name?: string; header: string; srcHeader: string; info?: TypeInfo }>) => void;
}

interface TypeDecl {
  kw: string;
  name?: string;
  kind: NodeKind | 'members';
  start: number;
  headerEnd: number;
  open: number;
  close: number;
  header: string;
  ft: FileText;
  info?: TypeInfo;
  target?: string;
  extraBases: string[];
}

interface FuncDecl {
  name: string;
  receiver?: string;
  start: number;
  paramsOpen: number;
  paramsClose: number;
  bodyStart: number;
  bodyEnd: number;
  end: number;
  isCtor: boolean;
  ft: FileText;
  header: string;
  /** propiedad calculada: se usa sin paréntesis (`order.total`) */
  isProp?: boolean;
}

/** Enmascarado estilo C configurable (comentarios anidables, strings triples, raw strings de Rust, chars vs lifetimes). */
export function maskBraces(src: string, opts: { triple?: boolean; rustRaw?: boolean; charLiterals?: boolean; singleQuoteStrings?: boolean; nestedComments?: boolean }): string {
  let out = '';
  let i = 0;
  const n = src.length;
  const put = (end: number, keep: number) => {
    out += src.slice(i, i + keep) + blank(src.slice(i + keep, end - keep)) + src.slice(end - keep, end);
    i = end;
  };
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '/' && c2 === '*') {
      let depth = 0;
      let j = i;
      while (j < n) {
        if (src[j] === '/' && src[j + 1] === '*') {
          depth++;
          j += 2;
          if (!opts.nestedComments && depth > 1) depth = 1;
        } else if (src[j] === '*' && src[j + 1] === '/') {
          depth--;
          j += 2;
          if (depth === 0) break;
        } else j++;
      }
      out += blank(src.slice(i, j));
      i = j;
    } else if (opts.rustRaw && c === 'r' && /^r(#*)"/.test(src.slice(i, i + 10)) && !/\w/.test(src[i - 1] ?? '')) {
      const hashes = /^r(#*)"/.exec(src.slice(i))![1];
      const close = '"' + hashes;
      const e = src.indexOf(close, i + 2 + hashes.length);
      put(e < 0 ? n : e + close.length, 1);
    } else if (opts.triple && src.startsWith('"""', i)) {
      const e = src.indexOf('"""', i + 3);
      put(e < 0 ? n : e + 3, 1);
    } else if (c === '"' || (c === "'" && opts.singleQuoteStrings)) {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      put(Math.min(n, j + 1), 1);
    } else if (c === "'" && opts.charLiterals) {
      // char literal 'x' o '\n'; si no, es un lifetime ('a) y se deja tal cual
      const m = /^'(\\.[^']*|[^\\'\n])'/.exec(src.slice(i, i + 12));
      if (m) put(i + m[0].length, 1);
      else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** `a: Int, b: Inventory` / `_ a: Int` / `mut x: &T` -> nombre y tipo. */
export function colonParams(params: string): Array<{ name: string; type: string }> {
  const out: Array<{ name: string; type: string }> = [];
  for (const p of splitTopLevel(params)) {
    const m = /([A-Za-z_]\w*)\s*:\s*([\s\S]+?)\s*(=[\s\S]*)?$/.exec(p.replace(/@\w+(\([^)]*\))?/g, '').trim());
    if (m) out.push({ name: m[1], type: m[2] });
  }
  return out;
}

function lineEnd(m: string, pos: number): number {
  const e = m.indexOf('\n', pos);
  return e < 0 ? m.length : e;
}

/** Fin de un cuerpo de expresión `= …`: hasta el fin de línea, continuando si la línea queda abierta. */
function exprEnd(m: string, pos: number): number {
  let depth = 0;
  for (let i = pos; i < m.length; i++) {
    const c = m[i];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) {
      if (depth === 0) return i;
      depth--;
    } else if (c === '\n' && depth === 0) {
      const before = m.slice(pos, i).trimEnd();
      if (!before.trim()) continue; // `=` al final de la línea: el cuerpo empieza en la siguiente
      const after = m.slice(i + 1).trimStart();
      if (!/[=+\-*/,(.|&]$/.test(before) && !/^[.?:|&]/.test(after)) return i;
    }
  }
  return m.length;
}

export function analyzeDecls(files: SourceFile[], D: DeclDialect): CodeGraph {
  const g = new GraphBuilder(D.lang);
  const idx = new SymbolIndex();
  const types: TypeDecl[] = [];
  const funcs: FuncDecl[] = [];
  const mentions: Array<{ owner: string; text: string; file: string; line: number; kind?: 'uses' | 'extends' | 'implements' }> = [];

  for (const f of files) {
    const ft = fileText(f, D.mask);
    const m = ft.masked;
    // --- tipos
    D.typeRe.lastIndex = 0;
    let tm: RegExpExecArray | null;
    while ((tm = D.typeRe.exec(m))) {
      const start = tm.index + (tm[0].length - tm[0].trimStart().length);
      // cabecera hasta '{' a nivel superior, o fin de línea (tipo sin cuerpo)
      let i = tm.index + tm[0].length;
      let depth = 0;
      let open = -1;
      for (; i < m.length; i++) {
        const c = m[i];
        if (c === '(' || c === '[' || c === '<') depth++;
        else if (c === ')' || c === ']' || (c === '>' && m[i - 1] !== '-' && m[i - 1] !== '=')) depth = Math.max(0, depth - 1);
        else if (depth === 0 && c === '{') {
          open = i;
          break;
        } else if (depth === 0 && (c === '\n' || c === ';' || c === '=')) {
          const next = m.slice(i + 1).trimStart();
          if (c === '\n' && /^[:,{]|^(where|extends|with|implements)\b/.test(next)) continue;
          break;
        }
      }
      const header = m.slice(tm.index + tm[0].length, open >= 0 ? open : i);
      const close = open >= 0 ? matchClose(m, open) : i;
      const kind = D.typeKind(tm[1], header, tm[2]);
      types.push({ kw: tm[1], name: tm[2], kind, start, headerEnd: open >= 0 ? open : i, open, close, header, ft, extraBases: [] });
    }
    // --- funciones
    const addFunc = (start: number, nameEnd: number, name: string, receiver: string | undefined, isCtor: boolean) => {
      let p = nameEnd;
      while (p < m.length && /\s/.test(m[p])) p++;
      if (m[p] === '<' || m[p] === '[') p = matchClose(m, p) + 1;
      while (p < m.length && /\s/.test(m[p])) p++;
      // sin paréntesis (Scala): lista de parámetros vacía justo antes de `p`
      const noParams = m[p] !== '(';
      if (noParams && !(D.optionalParams && /[:={\n]/.test(m[p] ?? ''))) return;
      if (noParams) p--;
      const pc = noParams ? p : matchClose(m, p);
      // tras los parámetros: tipo de retorno / where / throws hasta '{', '=' o fin de línea
      let j = pc + 1;
      let depth = 0;
      let bodyStart = -1;
      let bodyEnd = -1;
      for (; j < m.length; j++) {
        const c = m[j];
        if (c === '(' || c === '[' || c === '<') depth++;
        else if (c === ')' || c === ']' || (c === '>' && m[j - 1] !== '-' && m[j - 1] !== '=')) depth = Math.max(0, depth - 1);
        else if (depth === 0 && c === '{') {
          bodyStart = j + 1;
          bodyEnd = matchClose(m, j);
          break;
        } else if (depth === 0 && c === '=' && m[j + 1] !== '>' && D.exprBodies) {
          bodyStart = j + 1;
          bodyEnd = exprEnd(m, j + 1);
          break;
        } else if (depth === 0 && (c === ';' || c === '}')) break;
        else if (depth === 0 && c === '\n') {
          const next = m.slice(j + 1).trimStart();
          if (!/^[:{=]|^(where|throws|rethrows|async|->)/.test(next)) break;
        }
      }
      const end = bodyEnd >= 0 ? bodyEnd + (m[bodyEnd] === '}' ? 1 : 0) : j;
      // Scala: `def total: Double = …` sin paréntesis se usa como `order.total`
      funcs.push({ name, receiver, start, paramsOpen: p, paramsClose: pc, bodyStart, bodyEnd, end, isCtor, ft, header: m.slice(start, bodyStart >= 0 ? bodyStart - 1 : j), isProp: noParams && D.lang === 'scala' ? true : undefined });
    };
    D.funcRe.lastIndex = 0;
    let fm: RegExpExecArray | null;
    while ((fm = D.funcRe.exec(m))) {
      const start = fm.index + (fm[0].length - fm[0].trimStart().length);
      addFunc(start, fm.index + fm[0].length, fm[2], fm[1], D.ctorNames?.includes(fm[2]) ?? false);
    }
    if (D.ctorRe) {
      D.ctorRe.lastIndex = 0;
      while ((fm = D.ctorRe.exec(m))) {
        const start = fm.index + (fm[0].length - fm[0].trimStart().length);
        addFunc(start, fm.index + fm[0].length, 'constructor', undefined, true);
      }
    }
    // propiedades calculadas con lógica (`var total: Double { … }`, sin `willSet`/`didSet`): bloque como una función
    if (D.computedProps)
      for (const pm of m.matchAll(new RegExp(D.computedProps.source, 'g'))) {
        const brace = (pm.index ?? 0) + pm[0].length - 1;
        if (/^\s*(?:willSet|didSet)\b/.test(m.slice(brace + 1, brace + 40))) continue;
        const start = (pm.index ?? 0) + (pm[0].length - pm[0].trimStart().length);
        const nameEnd = m.indexOf(pm[1], start) + pm[1].length;
        const bodyEnd = matchClose(m, brace);
        funcs.push({ name: pm[1], start, paramsOpen: nameEnd, paramsClose: nameEnd, bodyStart: brace + 1, bodyEnd, end: bodyEnd + 1, isCtor: false, ft, header: m.slice(start, brace), isProp: true });
      }
  }

  // --- tipos con nombre (nodos)
  const innermostType = (ft: FileText, pos: number, exclude?: TypeDecl) =>
    types
      .filter((t) => t !== exclude && t.ft === ft && t.open >= 0 && pos > t.open && pos < t.close)
      .sort((a, b) => b.open - a.open)[0];

  for (const t of types) {
    if (t.kind === 'members' || !t.name) continue;
    const outer = innermostType(t.ft, t.start, t);
    const outerName = outer?.kind === 'members' ? outer.target : outer?.name;
    const label = outerName && outer?.kind !== 'members' ? `${outerName}.${t.name}` : t.name;
    // código del tipo con los cuerpos de sus funciones colapsados
    const end = t.close + (t.open >= 0 ? 1 : 0);
    const inner = funcs.filter((f) => f.ft === t.ft && f.start > t.start && f.end <= end && f.bodyStart >= 0 && t.ft.src.slice(f.bodyStart, f.bodyEnd).includes('\n'));
    let code = '';
    let pos = t.ft.src.lastIndexOf('\n', t.start - 1) + 1;
    for (const f of inner.sort((a, b) => a.start - b.start)) {
      if (f.bodyStart < pos) continue;
      const braced = t.ft.masked[f.bodyStart - 1] === '{';
      code += t.ft.src.slice(pos, f.bodyStart) + (braced ? ' … }' : ' …');
      pos = braced ? f.bodyEnd + 1 : f.bodyEnd;
    }
    code += t.ft.src.slice(pos, end);
    const node = g.add(t.ft, {
      name: t.name,
      label,
      kind: t.kind,
      start: t.start,
      end,
      signature: t.ft.src.slice(t.start, t.headerEnd).replace(/\s+/g, ' ').trim(),
      exported: D.isPublic(t.ft.src.slice(t.start, t.headerEnd)),
      code: dedentCode(code),
    });
    idx.nodes.set(node.id, node);
    const info: TypeInfo = { node, bases: [], fields: new Map(), methods: new Map() };
    for (const b of D.basesOf(t.header)) {
      info.bases.push(b.name);
      mentions.push({ owner: node.id, text: b.name, file: t.ft.file, line: node.line, kind: b.kind });
    }
    if (D.headerFieldRe) {
      D.headerFieldRe.lastIndex = 0;
      let hm: RegExpExecArray | null;
      while ((hm = D.headerFieldRe.exec(t.header))) {
        info.fields.set(hm[1], mainTypeName(cleanType(hm[2])) ?? hm[2]);
        mentions.push({ owner: node.id, text: hm[2], file: t.ft.file, line: node.line });
      }
    }
    t.info = info;
    idx.addType(info);
    // constructor primario: `class OrderService(private val inventory: Inventory)` (no en data/case class)
    const ph = /^\s*(?:<[^>]*>|\[[^\]]*\])?\s*(?:(?:private|protected|internal|public)\s+)?(?:constructor\s*)?\(/.exec(t.header);
    if (D.primaryCtor && ph && t.kind === 'class') {
      const ctor = g.add(t.ft, {
        name: 'constructor',
        label: `${t.name}.constructor`,
        kind: 'constructor',
        start: t.start,
        end: t.headerEnd,
        parent: node.id,
        signature: t.ft.src.slice(t.start, t.headerEnd).replace(/\s+/g, ' ').trim(),
        code: dedentCode(t.ft.src.slice(t.ft.src.lastIndexOf('\n', t.start - 1) + 1, t.headerEnd).replace(/[\s{]+$/, '')),
      });
      idx.nodes.set(ctor.id, ctor);
      info.ctor = ctor.id;
    }
  }
  // bloques que solo añaden miembros (impl, extension, companion object)
  for (const t of types) {
    if (t.kind !== 'members') continue;
    const outer = innermostType(t.ft, t.start, t);
    const r = D.membersTarget?.(t.kw, t.name, t.header, outer?.name ?? outer?.target) ?? { bases: [] };
    t.target = r.target;
    t.extraBases = r.bases;
    const info = idx.type(r.target, t.ft.file);
    if (info)
      for (const b of r.bases) {
        if (!info.bases.includes(b)) info.bases.push(b);
        mentions.push({ owner: info.node.id, text: b, file: t.ft.file, line: g.line(t.ft, t.start), kind: 'implements' });
      }
  }

  // --- campos
  const funcRanges = (ft: FileText) => funcs.filter((f) => f.ft === ft && f.bodyStart >= 0).map((f) => [f.start, f.end] as const);
  for (const t of types) {
    if (t.open < 0) continue;
    const info = t.info ?? idx.type(t.target, t.ft.file);
    if (!info) continue;
    const ranges = funcRanges(t.ft);
    const nested = types.filter((o) => o !== t && o.ft === t.ft && o.start > t.open && o.close < t.close);
    D.fieldRe.lastIndex = t.open + 1;
    const body = t.ft.masked;
    let fm: RegExpExecArray | null;
    const re = new RegExp(D.fieldRe.source, D.fieldRe.flags.includes('g') ? D.fieldRe.flags : D.fieldRe.flags + 'g');
    re.lastIndex = t.open + 1;
    while ((fm = re.exec(body)) && fm.index < t.close) {
      if (ranges.some(([a, b]) => fm!.index > a && fm!.index < b)) continue;
      if (nested.some((o) => fm!.index > o.start && fm!.index < o.close)) continue;
      const type = fm[2].trim();
      info.fields.set(fm[1], mainTypeName(cleanType(type)) ?? type);
      mentions.push({ owner: info.node.id, text: type, file: t.ft.file, line: g.line(t.ft, fm.index) });
    }
  }

  // --- funciones (nodos)
  const pending: Array<{ node: CodeNode; f: FuncDecl; type?: TypeInfo }> = [];
  const propIds = new Set<string>();
  const propNames = new Set<string>();
  for (const f of funcs) {
    let container: TypeInfo | undefined;
    if (f.receiver) container = idx.type(mainTypeName(f.receiver), f.ft.file);
    else {
      const t = innermostType(f.ft, f.start);
      if (t) container = t.info ?? idx.type(t.target, f.ft.file);
    }
    // funciones dentro de otras funciones: no son miembros del tipo
    const insideFunc = funcs.some((o) => o !== f && o.ft === f.ft && o.bodyStart >= 0 && f.start > o.bodyStart && f.start < o.bodyEnd);
    if (insideFunc && !f.receiver) {
      const t = innermostType(f.ft, f.start);
      const outerFn = funcs.find((o) => o !== f && o.ft === f.ft && o.bodyStart >= 0 && f.start > o.bodyStart && f.start < o.bodyEnd);
      if (outerFn && t && outerFn.start > t.start) container = undefined;
    }
    const isCtor = f.isCtor && !!container;
    const name = isCtor ? 'constructor' : f.name;
    const label = container ? `${container.node.name}.${name}` : name;
    // extensión con restricción (`extension P where Self: Q`, `impl<T: Q> …`): se anota en la firma
    const block = f.receiver ? undefined : innermostType(f.ft, f.start);
    const where = block?.kind === 'members' ? /\bwhere\b[^{]*/.exec(block.header)?.[0].replace(/\s+/g, ' ').trim() : undefined;
    const node = g.add(f.ft, {
      name,
      label,
      kind: isCtor ? 'constructor' : container ? 'method' : 'function',
      start: f.start,
      end: f.end,
      parent: container?.node.id,
      signature: f.ft.src.slice(f.start, f.bodyStart >= 0 ? f.bodyStart - 1 : f.end).replace(/\s+/g, ' ').trim() + (where ? `  · ${where}` : ''),
      exported: D.isPublic(f.header),
      isAsync: /\b(async|suspend)\b/.test(f.header),
    });
    idx.nodes.set(node.id, node);
    if (container) {
      if (isCtor) container.ctor = container.ctor ?? node.id;
      else container.methods.set(name, [...(container.methods.get(name) ?? []), node.id]);
    } else idx.addFunction(node);
    mentions.push({ owner: node.id, text: f.ft.masked.slice(f.paramsOpen + 1, f.paramsClose) + ' ' + f.ft.masked.slice(f.paramsClose + 1, f.bodyStart >= 0 ? f.bodyStart - 1 : f.end), file: f.ft.file, line: node.line });
    if (f.bodyStart >= 0) pending.push({ node, f, type: container });
    if (f.isProp) {
      propIds.add(node.id);
      propNames.add(node.name);
    }
  }

  idx.finalize();
  D.afterIndex?.(
    idx,
    types.map((t) => ({ kw: t.kw, name: t.name, header: t.header, srcHeader: t.ft.src.slice(t.start, t.headerEnd), info: t.info })),
  );
  // `use crate::billing::Invoice as Bill;` / `use x::compute as calc;`: el alias apunta al tipo o función real
  if (D.useAliases)
    for (const f of files)
      for (const [alias, real] of D.useAliases(D.mask(f.text))) {
        if (idx.type(real)) idx.aliases.set(alias, real);
        else if (idx.functions.has(real) && !idx.functions.has(alias)) idx.functions.set(alias, idx.functions.get(real)!);
      }
  for (const mt of mentions) addTypeMentions(idx, g.edges, mt.owner, mt.text, mt.file, mt.line, mt.kind ?? 'uses');

  /**
   * Lambdas de Kotlin con su tipo (posiciones absolutas):
   * - `items.sumOf { it.total() }`, `orders.forEach { o -> o.ship() }`: el parámetro es el elemento de la colección
   * - `order.let { it.ship() }` / `also`: el parámetro es el propio objeto
   * - `order.apply { ship() }` / `run` / `with(order) { ship() }`: las llamadas sin receptor van al objeto
   */
  function lambdaScopes(raw: string, f: FuncDecl, type: TypeInfo | undefined, locals: Map<string, string>) {
    const out: Array<{ from: number; to: number; names: Map<string, string>; receiver?: string }> = [];
    const declared = new Map<string, string>();
    for (const p of colonParams(f.ft.masked.slice(f.paramsOpen + 1, f.paramsClose))) declared.set(p.name, p.type);
    for (const lm of raw.matchAll(new RegExp(D.localRe.source, D.localRe.flags.includes('g') ? D.localRe.flags : D.localRe.flags + 'g')))
      if (lm[2]) declared.set(lm[1], lm[2]);
    if (type) for (const fm of type.node.code.matchAll(/\b(?:val|var|let)\s+([A-Za-z_]\w*)\s*:\s*([\w.<>?, \[\]]+?)\s*(?=[=\n),{]|$)/g)) if (!declared.has(fm[1])) declared.set(fm[1], fm[2]);
    const elemOf = (t?: string) => {
      const m = t && (/^(?:Mutable)?(?:List|Set|Collection|Iterable|Sequence|Array|Flow|StateFlow)\s*<\s*(?:out\s+)?([\w.]+)/.exec(t.trim()) ?? /^\[\s*([\w.]+)\s*\]/.exec(t.trim()));
      return m && idx.type(m[1]) ? m[1] : undefined;
    };
    const typeOf = (name: string) => {
      if (name === 'this') return type?.node.name;
      const t = locals.get(name) ?? (declared.has(name) ? mainTypeName(declared.get(name)!, idx) : undefined) ?? type?.fields.get(name);
      return t && idx.type(t) ? t : undefined;
    };
    const re = /(?:\b(with)\s*\(\s*(?:this\s*\.\s*)?([A-Za-z_]\w*)\s*\)|(?:this\s*\.\s*)?([A-Za-z_]\w*)\s*\??\.\s*([A-Za-z_]\w*)(?:\s*\([^(){}]*\))?)\s*\{(?:\s*\(?\s*([A-Za-z_]\w*)\s*(?::\s*[\w.<>?\[\]]+)?\s*\)?\s*(?:->|\bin\b))?/g;
    for (const m of raw.matchAll(re)) {
      const brace = (m.index ?? 0) + m[0].lastIndexOf('{');
      const close = matchClose(raw, brace);
      const scope = { from: f.bodyStart + brace, to: f.bodyStart + close, names: new Map<string, string>(), receiver: undefined as string | undefined };
      const param = m[5] ?? D.implicitParam!;
      if (m[1]) scope.receiver = typeOf(m[2]);
      else if (m[4] === 'apply' || m[4] === 'run') scope.receiver = typeOf(m[3]);
      else if (m[4] === 'let' || m[4] === 'also' || m[4] === 'takeIf' || m[4] === 'takeUnless') {
        const t = typeOf(m[3]);
        if (t) scope.names.set(param, t);
      } else {
        const t = elemOf(declared.get(m[3]));
        if (t) scope.names.set(param, t);
      }
      if (scope.receiver || scope.names.size) out.push(scope);
    }
    return out;
  }

  /**
   * Lambdas de Scala: `lines.map(_.total)`, `orders.foreach(o => o.ship())`, `xs.foreach { case o => … }`:
   * el `_` o el parámetro con nombre es el elemento de la colección (`List[Line]`, `Seq[…]`, `Option[…]`…).
   */
  function scalaLambdaScopes(raw: string, f: FuncDecl, type: TypeInfo | undefined, locals: Map<string, string>) {
    const out: Array<{ from: number; to: number; names: Map<string, string>; receiver?: string }> = [];
    const declared = new Map<string, string>();
    for (const p of colonParams(f.ft.masked.slice(f.paramsOpen + 1, f.paramsClose))) declared.set(p.name, p.type);
    for (const lm of raw.matchAll(/\b(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.\[\], ]+?)\s*=/g)) declared.set(lm[1], lm[2]);
    if (type) for (const fm of type.node.code.matchAll(/\b(?:val|var)\s+([A-Za-z_]\w*)\s*:\s*([\w.\[\], ]+?)\s*(?=[=\n),{]|$)/g)) if (!declared.has(fm[1])) declared.set(fm[1], fm[2]);
    // parámetros del constructor primario (`class Order(lines: List[Line])`), visibles en todo el cuerpo
    const hp = type && /^[^(]*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/.exec(type.node.signature);
    if (hp) for (const p of colonParams(hp[1].replace(/\b(?:val|var|private|protected|override)\b/g, ' '))) if (!declared.has(p.name)) declared.set(p.name, p.type);
    // `def lines: List[Line] = …` del propio tipo, usado sin paréntesis
    if (type) for (const fm of type.node.code.matchAll(/\bdef\s+([A-Za-z_]\w*)\s*:\s*([\w.\[\], ]+?)\s*=/g)) if (!declared.has(fm[1])) declared.set(fm[1], fm[2]);
    const elemOf = (t?: string) => {
      const m = t && /^(?:List|Seq|IndexedSeq|Vector|Set|Iterable|Iterator|Array|ArrayBuffer|ListBuffer|Option|Some|Future|LazyList|Stream|NonEmptyList)\s*\[\s*([\w.]+)\s*\]/.exec(t.trim());
      return m && idx.type(m[1]) ? m[1] : undefined;
    };
    const re = /(?:this\s*\.\s*)?([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)\s*([({])\s*(?:case\s+)?(?:\(?\s*([a-z_]\w*)\s*(?::\s*[\w.\[\]]+)?\s*\)?\s*=>)?/g;
    for (const m of raw.matchAll(re)) {
      const open = (m.index ?? 0) + m[0].indexOf(m[3], m[1].length + m[2].length);
      const close = matchClose(raw, open);
      const recvType = elemOf(declared.get(m[1]));
      if (!recvType) continue;
      out.push({ from: f.bodyStart + open, to: f.bodyStart + close, names: new Map([[m[4] ?? '_', recvType]]) });
    }
    return out;
  }

  /**
   * Patrones de Scala: `case c: Circle =>`, `case o @ Order(_, _) =>` y `case Order(id, lines) =>` (los nombres
   * toman el tipo de cada campo del case class, por posición) valen hasta el siguiente `case` o el fin del bloque.
   * Devuelve también los extractores usados (`Order(…)` en un patrón -> su `unapply` o el tipo).
   */
  function scalaPatternScopes(raw: string, f: FuncDecl) {
    const scopes: Array<{ from: number; to: number; names: Map<string, string>; receiver?: string }> = [];
    const extractors: Array<{ pos: number; type: string }> = [];
    const patterns: Array<[number, number]> = [];
    const fieldsByPos = (t: string) => {
      const sig = idx.type(t)?.node.signature ?? '';
      const hp = /^[^(]*\(([^()]*(?:\([^()]*\)[^()]*)*)\)/.exec(sig);
      return hp ? colonParams(hp[1].replace(/\b(?:val|var|private|protected|override)\b/g, ' ')).map((p) => p.type) : [];
    };
    const re = /\bcase\s+(?:([a-z_]\w*)\s*:\s*([A-Z][\w.]*)|(?:([a-z_]\w*)\s*@\s*)?([A-Z]\w*)\s*\(([^()]*)\))[^=]*?=>/g;
    for (const m of raw.matchAll(re)) {
      const start = (m.index ?? 0) + m[0].length;
      patterns.push([f.bodyStart + (m.index ?? 0), f.bodyStart + start]);
      // hasta el siguiente `case` del mismo nivel o la llave que cierra el bloque
      let depth = 0;
      let end = raw.length;
      for (let i = start; i < raw.length; i++) {
        const c = raw[i];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) {
          if (depth === 0) {
            end = i;
            break;
          }
          depth--;
        } else if (depth === 0 && c === 'c' && /^case\b/.test(raw.slice(i, i + 5)) && !/\w/.test(raw[i - 1] ?? '')) {
          end = i;
          break;
        }
      }
      const names = new Map<string, string>();
      if (m[1]) {
        const t = mainTypeName(m[2], idx);
        if (t && idx.type(t)) names.set(m[1], t);
      } else if (m[4] && idx.type(m[4])) {
        if (m[3]) names.set(m[3], m[4]);
        const types = fieldsByPos(m[4]);
        splitTopLevel(m[5]).forEach((b, k) => {
          const nm = /^\s*([a-z_]\w*)\s*$/.exec(b);
          const t = nm && nm[1] !== '_' && types[k] ? mainTypeName(cleanType(types[k]), idx) : undefined;
          if (nm && t && idx.type(t)) names.set(nm[1], t);
        });
        extractors.push({ pos: f.bodyStart + (m.index ?? 0), type: m[4] });
      }
      if (names.size) scopes.push({ from: f.bodyStart + start, to: f.bodyStart + end, names });
    }
    return { scopes, extractors, patterns };
  }

  /** `<T: A + B, U>` y `where T: A` de una cabecera de función -> T -> A (solo tipos del proyecto). */
  function genericBounds(header: string): Map<string, string> {
    const out = new Map<string, string>();
    const parts: string[] = [];
    const gen = /^[^(]*?[<[]([^()]*)[>\]]\s*\(/.exec(header);
    if (gen) parts.push(...splitTopLevel(gen[1]));
    const wh = /\bwhere\b([^{]*)$/.exec(header);
    if (wh) parts.push(...splitTopLevel(wh[1]));
    for (const p of parts) {
      const m = /^\s*([A-Z]\w*)\s*(?::|<:)\s*(.+)$/.exec(p);
      if (!m) continue;
      const b = m[2].split(/[+&]/).map((x) => mainTypeName(cleanType(x), idx)).find((x) => x && idx.type(x));
      if (b) out.set(m[1], b);
    }
    return out;
  }
  /** función libre -> tipo que devuelve (`-> impl Inventory`, `-> Box<dyn Inventory>`, `-> Order`, `-> Result<Order, E>`). */
  const returnTypes = new Map<string, string>();
  for (const { node, f, type } of pending) {
    const ret = /(?:->|\)\s*:)\s*([^{=]+)$/.exec(f.header);
    if (!ret) continue;
    const r = ret[1].replace(/\bwhere\b[\s\S]*$/, '').trim();
    const inner = /^(?:Result|Option|Box|Rc|Arc)\s*<\s*(?:dyn\s+)?([^,>]+)/.exec(r)?.[1] ?? r;
    let t = mainTypeName(cleanType(inner), idx);
    if (t === D.selfType && type) t = type.node.name;
    // métodos: `Tipo.metodo` (para `let o = repo.find(id)?;`)
    if (t && idx.type(t)) returnTypes.set(type ? `${type.node.name}.${node.name}` : node.name, t);
  }

  for (const { node, f, type } of pending) {
    const raw = f.ft.masked.slice(f.bodyStart, f.bodyEnd);
    const body = D.normalize ? D.normalize(raw) : raw;
    const locals = new Map<string, string>();
    // `Self::new()` / `Self.x()` se resuelven como el tipo actual
    if (D.selfType && type) locals.set(D.selfType, type.node.name);
    // genéricos con restricción: `fn f<T: Inventory>(x: T)`, `where T: Inventory`, `<T : Foo>` -> T se lee como su bound
    const bounds = genericBounds(f.header);
    const unbound = (t: string) => (bounds.size ? t.replace(/\b[A-Z]\w*\b/g, (x) => bounds.get(x) ?? x) : t);
    const params = colonParams(f.ft.masked.slice(f.paramsOpen + 1, f.paramsClose));
    // más listas de parámetros (`(using ord: Ordering[Order])`, `(implicit ec: Ctx)`) y los del bloque que
    // contiene la función (`extension (c: Circle)`)
    if (D.lang === 'scala') {
      for (const pl of f.ft.masked.slice(f.paramsClose + 1, f.bodyStart).matchAll(/\(([^()]*)\)/g)) params.push(...colonParams(pl[1].replace(/\b(?:using|implicit)\b/g, ' ')));
      const block = innermostType(f.ft, f.start);
      if (block && D.blockLocals) params.push(...D.blockLocals(block.kw, block.header));
    }
    for (const p of params) {
      const t = mainTypeName(unbound(p.type).replace(/&|\bmut\b|\bdyn\b|\bimpl\b|\binout\b/g, ' '), idx);
      if (t) locals.set(p.name, t);
    }
    D.localRe.lastIndex = 0;
    let lm: RegExpExecArray | null;
    const lre = new RegExp(D.localRe.source, D.localRe.flags);
    while ((lm = lre.exec(raw))) {
      let t: string | undefined;
      if (lm[2]) t = mainTypeName(lm[2].replace(/&|\bmut\b|\bdyn\b/g, ' '), idx);
      else {
        const init = /^\s*(?:await\s+|try[?!]?\s+)?([A-Z]\w*)(?:\s*(?:\.|::)\s*(\w+))?\s*[({]/.exec(lm[3] ?? '');
        if (init) {
          const tn = init[1] === D.selfType && type ? type.node.name : init[1];
          if (idx.type(tn)) t = tn;
        }
        // `let inv = make_inventory();` con `fn make_inventory() -> impl Inventory` (o `-> Box<dyn Inventory>`, `-> Order`)
        const call = !t && /^\s*(?:await\s+|try[?!]?\s+)?([a-z_]\w*)\s*\(/.exec(lm[3] ?? '');
        if (call) t = returnTypes.get(call[1]);
        // `repo.find(id)?` / `self.repo.find(id).unwrap()`: tipo que devuelve el método del receptor conocido
        const mcall = !t && /^\s*(?:await\s+|try[?!]?\s+)?(?:(\w+)\s*\.\s*)?(\w+)\s*\.\s*(\w+)\s*\(/.exec(lm[3] ?? '');
        if (mcall) {
          const recv = mcall[1]
            ? D.selfWords.includes(mcall[1]) && type
              ? type.fields.get(mcall[2])
              : undefined
            : D.selfWords.includes(mcall[2])
              ? type?.node.name
              : locals.get(mcall[2]);
          if (recv) t = returnTypes.get(`${recv}.${mcall[3]}`);
        }
      }
      if (t && idx.type(t)) locals.set(lm[1], t);
      addTypeMentions(idx, g.edges, node.id, lm[2] ?? '', f.ft.file, g.line(f.ft, f.bodyStart + lm.index));
    }
    // closures de Rust: `|o: &Order| …` (anotado) y `orders.iter().map(|o| o.total())` con `orders: Vec<Order>`
    if (D.lang === 'rust') {
      for (const cm of raw.matchAll(/\|\s*([^|]*)\|/g))
        for (const p of colonParams(cm[1])) {
          const t = mainTypeName(cleanType(p.type), idx);
          if (t && idx.type(t)) locals.set(p.name.replace(/^mut\s+/, ''), t);
        }
      const declared = new Map<string, string>();
      for (const p of colonParams(f.ft.masked.slice(f.paramsOpen + 1, f.paramsClose))) declared.set(p.name, p.type);
      if (type) for (const fm of type.node.code.matchAll(/\b([a-z_]\w*)\s*:\s*([^,\n}]+)/g)) if (!declared.has(fm[1])) declared.set(fm[1], fm[2]);
      for (const cm of raw.matchAll(/(?:self\s*\.\s*)?([a-z_]\w*)\s*\.\s*(?:iter|iter_mut|into_iter)\s*\(\s*\)(?:\s*\.\s*\w+\s*\([^()|]*\))*\s*\.\s*\w+\s*\(\s*(?:move\s*)?\|\s*&*\s*(?:mut\s+)?([a-z_]\w*)\s*\|/g)) {
        const elem = /(?:Vec|VecDeque|HashSet|BTreeSet|\[)\s*<?\s*&?\s*([A-Z]\w*)/.exec(declared.get(cm[1]) ?? '')?.[1];
        if (elem && idx.type(elem)) locals.set(cm[2], elem);
      }
    }
    const ctx = { ownerId: node.id, typeName: type?.node.name, locals, selfWords: D.selfWords, file: f.ft.file };
    const scopes = D.implicitParam ? lambdaScopes(raw, f, type, locals) : D.lang === 'scala' ? scalaLambdaScopes(raw, f, type, locals) : [];
    const patterns: Array<[number, number]> = [];
    if (D.lang === 'scala') {
      const pat = scalaPatternScopes(raw, f);
      patterns.push(...pat.patterns);
      scopes.push(...pat.scopes);
      // `case Order(…) =>`: usa el extractor (el `unapply` del compañero si existe; si no, el case class)
      for (const ex of pat.extractors) {
        const ti = idx.type(ex.type)!;
        const un = ti.methods.get('unapply')?.[0];
        g.edge(node.id, un ?? ti.node.id, un ? 'call' : 'uses', g.line(f.ft, ex.pos));
      }
    }
    /** variables visibles en `pos`: las locales más los parámetros de las lambdas que lo contienen */
    const localsAt = (pos: number) => {
      const inside = scopes.filter((s) => s.from <= pos && pos < s.to);
      if (!inside.length) return locals;
      const names = new Map(locals);
      for (const s of inside.sort((a, b) => b.to - b.from - (a.to - a.from))) for (const [k, v] of s.names) names.set(k, v);
      return names;
    };
    for (const c of findCalls(body, f.bodyStart, { newKeyword: false })) {
      // Scala: `Order(…)` dentro de un patrón es el extractor (ya contado); `Order(…)` con `apply` en el compañero lo llama
      if (patterns.some(([a, b]) => c.pos >= a && c.pos < b)) continue;
      if (D.lang === 'scala' && c.chain.length === 0 && !locals.has(c.name) && !/\bnew\s+$/.test(raw.slice(Math.max(0, c.pos - f.bodyStart - 8), c.pos - f.bodyStart))) {
        const ap = idx.type(c.name, f.ft.file)?.methods.get('apply');
        if (ap?.length) {
          g.edge(node.id, ap[0], 'call', g.line(f.ft, c.pos));
          continue;
        }
      }
      let cctx = c.chain.length === 0 && !D.bareCallsAreMethods ? { ...ctx, typeName: undefined } : ctx;
      // dentro de lambdas: `it` / el parámetro con nombre tienen el tipo del elemento; `apply`/`with` cambian el receptor
      const inside = scopes.filter((s) => s.from <= c.pos && c.pos < s.to).sort((a, b) => b.to - b.from - (a.to - a.from));
      let resolved = false;
      if (inside.length) {
        const names = new Map(locals);
        let receiver: string | undefined;
        for (const s of inside) {
          for (const [k, v] of s.names) names.set(k, v);
          if (s.receiver) receiver = s.receiver;
        }
        cctx = { ...cctx, locals: names };
        if (receiver && c.chain.length === 0) {
          const rs = resolveCall(idx, { ...cctx, typeName: receiver }, c).filter((r) => r.kind === 'call');
          for (const r of rs) if (r.id !== node.id) g.edge(node.id, r.id, r.kind, g.line(f.ft, c.pos));
          resolved = rs.length > 0;
        }
      }
      if (!resolved) for (const r of resolveCall(idx, cctx, c)) if (r.id !== node.id || r.kind === 'call') g.edge(node.id, r.id, r.kind, g.line(f.ft, c.pos));
    }
    // acceso a propiedades calculadas sin paréntesis: `order.total`, `total * 2`
    if (propIds.size) {
      const ar = /(?<![\w.$])((?:[A-Za-z_]\w*\s*[?!]?\.\s*)*)([A-Za-z_]\w*)\b(?!\s*[(<:])/g;
      for (const am of body.matchAll(ar)) {
        if (!propNames.has(am[2])) continue;
        const chain = am[1] ? am[1].split(/\s*[?!]?\.\s*/).filter(Boolean) : [];
        const pos = f.bodyStart + (am.index ?? 0);
        const here = localsAt(pos);
        if (chain.length === 0 && here.has(am[2])) continue;
        for (const r of resolveCall(idx, { ...ctx, locals: here }, { chain, name: am[2], isNew: false, pos }))
          if (propIds.has(r.id) && r.id !== node.id) g.edge(node.id, r.id, 'call', g.line(f.ft, pos));
      }
    }
    // Scala: operadores y métodos infijos (`a + b` con `def +(o: Money)`, `a combine b`, `list map f`)
    if (D.lang === 'scala') {
      const typeOf = (expr: string, pos: number) => {
        const parts = expr.split(/\s*\.\s*/);
        const here = localsAt(pos);
        let t: string | undefined = D.selfWords.includes(parts[0]) ? type?.node.name : here.get(parts[0]) ?? type?.fields.get(parts[0]);
        for (const p of parts.slice(1)) t = t ? idx.fieldType(t, p) : undefined;
        return t && idx.type(t) ? t : undefined;
      };
      const infix = /([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)[ \t]+(?:([+\-*/%<>=!&|^~:]+)|([a-z]\w*))[ \t]+(?=[\w(_"'{])/g;
      for (const im of body.matchAll(infix)) {
        const op = im[2] ?? im[3];
        if (op === '=' || op === '=>' || op === '<-' || /^(if|then|else|match|with|extends|yield|do|case|new|return|throw|val|var|def|for|while|try|catch|finally|import|package)$/.test(op)) continue;
        const pos = f.bodyStart + (im.index ?? 0);
        const t = typeOf(im[1], pos);
        if (!t) continue;
        const ms = idx.findMethod(t, op);
        for (const id of ms.slice(0, 1)) if (id !== node.id) g.edge(node.id, id, 'call', g.line(f.ft, pos));
      }
    }
  }
  return g.result(files);
}

/** Quita referencias, lifetimes y modificadores de un tipo: `&'a mut dyn Inventory` -> `Inventory` */
function cleanType(t: string): string {
  return t.replace(/'\w+/g, ' ').replace(/&|\bmut\b|\bdyn\b|\bimpl\b|\binout\b/g, ' ');
}

function dedentCode(code: string): string {
  const lines = code.split('\n');
  let min = Infinity;
  for (const l of lines) if (l.trim()) min = Math.min(min, /^[ \t]*/.exec(l)![0].length);
  if (!isFinite(min)) min = 0;
  return lines.map((l) => l.slice(Math.min(min, /^[ \t]*/.exec(l)![0].length))).join('\n').replace(/\s+$/, '');
}
