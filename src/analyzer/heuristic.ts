/**
 * Utilidades compartidas por los analizadores heurísticos (C#, Java, Dart, PHP, Go, Python):
 * enmascarado de comentarios/strings, índice de símbolos y resolución de llamadas.
 */
import { CodeNode, EdgeSet, NodeKind } from './model';

/** Reemplaza un rango por espacios conservando saltos de línea (para no mover posiciones). */
export function blank(s: string): string {
  return s.replace(/[^\n]/g, ' ');
}

export function lineIndex(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

export function posToLine(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Encuentra la llave/paréntesis de cierre correspondiente en texto ya enmascarado. */
export function matchClose(text: string, openPos: number): number {
  const open = text[openPos];
  const close = open === '{' ? '}' : open === '(' ? ')' : open === '[' ? ']' : '>';
  let depth = 0;
  for (let i = openPos; i < text.length; i++) {
    const c = text[i];
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length - 1;
}

/** Divide por comas al nivel superior (respetando <>, (), [], {}). */
export function splitTopLevel(s: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if ('<([{'.includes(c)) depth++;
    else if ('>)]}'.includes(c)) depth--;
    if (c === sep && depth <= 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

export function identifiers(s: string): string[] {
  return s.match(/[A-Za-z_]\w*/g) ?? [];
}

/** Elimina sangría común. */
export function dedentLines(lines: string[]): string {
  let min = Infinity;
  for (const l of lines) {
    if (!l.trim()) continue;
    const m = /^[ \t]*/.exec(l)![0].length;
    if (m < min) min = m;
  }
  if (!isFinite(min)) min = 0;
  return lines
    .map((l) => l.slice(Math.min(min, /^[ \t]*/.exec(l)![0].length)))
    .join('\n')
    .replace(/\s+$/, '');
}

// --- Índice y resolución ------------------------------------------------------

export interface TypeInfo {
  node: CodeNode;
  /** nombres de tipos base (sin genéricos) */
  bases: string[];
  /** campo/propiedad -> nombre de tipo */
  fields: Map<string, string>;
  methods: Map<string, string[]>;
  ctor?: string;
}

export class SymbolIndex {
  types = new Map<string, TypeInfo[]>();
  /** funciones libres por nombre */
  functions = new Map<string, string[]>();
  nodes = new Map<string, CodeNode>();
  /** interfaz -> clases que la implementan */
  implementors = new Map<string, string[]>();

  addType(info: TypeInfo) {
    const list = this.types.get(info.node.name) ?? [];
    list.push(info);
    this.types.set(info.node.name, list);
  }
  /** Alias de tipos (`use App\\Foo as Bar;` en PHP): alias -> nombre real. */
  aliases = new Map<string, string>();
  /** Paquete/namespace de cada archivo y, por archivo, qué paquete importa cada nombre (Java). */
  packages = new Map<string, string>();
  imports = new Map<string, Map<string, string>>();
  type(name: string | undefined, preferFile?: string): TypeInfo | undefined {
    if (!name) return undefined;
    const list = this.types.get(name) ?? this.types.get(this.aliases.get(name) ?? '');
    if (!list) return undefined;
    // varias clases con el mismo nombre: la importada por el archivo, luego la de su mismo paquete
    if (list.length > 1 && preferFile && this.packages.size) {
      const same = list.find((t) => t.node.file === preferFile);
      if (same) return same;
      const imp = this.imports.get(preferFile)?.get(name);
      const pkg = imp ?? this.packages.get(preferFile);
      const hit = pkg !== undefined ? list.find((t) => this.packages.get(t.node.file) === pkg) : undefined;
      if (hit) return hit;
    }
    return list.find((t) => t.node.file === preferFile) ?? list[0];
  }
  addFunction(n: CodeNode) {
    const list = this.functions.get(n.name) ?? [];
    list.push(n.id);
    this.functions.set(n.name, list);
  }
  finalize() {
    // normalizar tipos de campos ahora que se conocen todos los tipos (Optional[Inventory] -> Inventory)
    for (const list of this.types.values())
      for (const t of list)
        for (const [k, v] of t.fields) {
          const mt = mainTypeName(v, this);
          if (mt) t.fields.set(k, mt);
        }
    for (const list of this.types.values())
      for (const t of list)
        for (const b of t.bases) {
          const arr = this.implementors.get(b) ?? [];
          if (arr.includes(t.node.name)) continue;
          arr.push(t.node.name);
          this.implementors.set(b, arr);
        }
  }

  /** Busca un método en el tipo, sus bases y (si es interfaz) sus implementaciones. */
  findMethod(typeName: string, method: string, seen = new Set<string>(), file?: string): string[] {
    if (seen.has(typeName)) return [];
    seen.add(typeName);
    const t = this.type(typeName, file);
    if (!t) return [];
    const own = t.methods.get(method);
    // método declarado en una interfaz/trait/protocolo: también sus implementaciones
    if (own?.length && t.node.kind === 'interface') {
      const impl = (this.implementors.get(typeName) ?? []).flatMap((sub) => this.type(sub)?.methods.get(method) ?? []);
      return [...own, ...impl.filter((id) => !own.includes(id))];
    }
    if (own?.length) return own;
    for (const b of t.bases) {
      const r = this.findMethod(b, method, seen);
      if (r.length) return r;
    }
    // interfaz/abstracta: buscar en implementadores
    const impl: string[] = [];
    for (const sub of this.implementors.get(typeName) ?? []) {
      const st = this.type(sub);
      const m = st?.methods.get(method);
      if (m) impl.push(...m);
    }
    return impl;
  }

  fieldType(typeName: string | undefined, field: string, seen = new Set<string>()): string | undefined {
    if (!typeName || seen.has(typeName)) return undefined;
    seen.add(typeName);
    const t = this.type(typeName);
    if (!t) return undefined;
    const f = t.fields.get(field);
    if (f) return f;
    for (const b of t.bases) {
      const r = this.fieldType(b, field, seen);
      if (r) return r;
    }
    return undefined;
  }

  /** Todos los métodos con ese nombre en cualquier tipo. */
  methodsNamed(name: string): string[] {
    const out: string[] = [];
    for (const list of this.types.values()) for (const t of list) out.push(...(t.methods.get(name) ?? []));
    // un tipo puede estar registrado con varios nombres (C++: `Foo` y `ns::Foo`)
    return [...new Set(out)];
  }
}

export interface CallSite {
  /** cadena de receptores, p. ej. ['this', '_inventory'] para this._inventory.Reserve() */
  chain: string[];
  name: string;
  isNew: boolean;
  pos: number;
  /** el receptor es una expresión no analizable (p. ej. foo().bar()) */
  opaqueReceiver?: boolean;
  /** número de argumentos (para elegir entre sobrecargas) */
  args?: number;
}

export interface CallContext {
  ownerId: string;
  /** tipo contenedor del método (si existe) */
  typeName?: string;
  /** variables locales/parámetros -> tipo */
  locals: Map<string, string>;
  selfWords: string[]; // ['this'] o ['self']
  file: string;
}

/** Palabras que nunca se consideran llamadas. */
const NOT_CALLS = new Set([
  'if', 'for', 'foreach', 'while', 'switch', 'catch', 'using', 'lock', 'return', 'nameof', 'typeof', 'sizeof',
  'default', 'checked', 'unchecked', 'fixed', 'when', 'elif', 'and', 'or', 'not', 'in', 'is', 'lambda', 'with',
  'assert', 'yield', 'await', 'print', 'del', 'except', 'super', 'base', 'this', 'self', 'def', 'class', 'new',
  'throw', 'raise', 'get', 'set', 'init', 'var', 'async', 'stackalloc', 'parent', 'static', 'function', 'fn',
  'array', 'isset', 'empty', 'unset', 'elseif', 'echo', 'require', 'require_once', 'include', 'include_once', 'declare',
  'synchronized', 'instanceof', 'func', 'go', 'defer', 'select', 'chan', 'interface', 'struct',
]);

/** Extrae llamadas de un cuerpo enmascarado. */
export function findCalls(body: string, offset: number, opts: { newKeyword: boolean }): CallSite[] {
  const out: CallSite[] = [];
  const re = /(\bnew\s+)?([A-Za-z_]\w*(?:\s*\??\.\s*[A-Za-z_]\w*)*)\s*(<[\w\s,.<>?\[\]]*>)?\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const parts = m[2].split(/\s*\??\.\s*/);
    const name = parts.pop()!;
    // `Tipo.new(...)` (Rust `Tipo::new`, Ruby) sí es una llamada a una función asociada
    if (NOT_CALLS.has(name) && !(m[1] && opts.newKeyword) && !(name === 'new' && parts.length)) continue;
    // ¿precedido por '.' o ')' ? -> receptor opaco (foo().bar(), super().x())
    let k = m.index - 1;
    while (k >= 0 && /\s/.test(body[k])) k--;
    const prevDot = k >= 0 && (body[k] === '.' || (body[k] === '?' && body[k + 1] === '.'));
    let chain = parts;
    let opaque = false;
    if (prevDot && !m[1]) {
      // ¿super(). / base. ?
      const before = body.slice(Math.max(0, k - 10), k);
      if (/super\(\s*\)\s*$/.test(before)) chain = ['super', ...parts];
      else opaque = true;
    }
    // Declaración local tipo "Foo bar(" no ocurre en cuerpos, pero sí "def"/"function": filtrado arriba
    out.push({ chain, name, isNew: !!m[1], pos: offset + m.index + (m[1]?.length ?? 0), opaqueReceiver: opaque, args: countArgs(body, m.index + m[0].length - 1) });
  }
  return out;
}

/** Argumentos de la llamada cuyo '(' está en `open` (comas a nivel superior). */
function countArgs(body: string, open: number): number | undefined {
  let depth = 0;
  let commas = 0;
  let any = false;
  for (let i = open; i < body.length; i++) {
    const c = body[i];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return any ? commas + 1 : 0;
    } else if (depth === 1) {
      if (c === ',') commas++;
      else if (!/\s/.test(c)) any = true;
    }
  }
  return undefined;
}

/** Parámetros declarados en la firma de un nodo (sin `self`/`this`); undefined si es variádica o no se sabe. */
function paramCount(node: CodeNode | undefined): number | undefined {
  if (!node) return undefined;
  const sig = node.signature;
  const open = sig.indexOf('(');
  if (open < 0) return undefined;
  const inner = sig.slice(open + 1, matchClose(sig, open));
  if (/\.\.\.|\bparams\b|\*args/.test(inner)) return undefined;
  const parts = splitTopLevel(inner).filter((p) => p.trim() && !/^\s*&?\s*(mut\s+)?(self|this|cls)\b\s*(:|$)/.test(p));
  return parts.length;
}

/** Entre varias sobrecargas, las que aceptan ese número de argumentos (si ninguna encaja, todas). */
function byArgs(idx: SymbolIndex, ids: string[], args: number | undefined): string[] {
  if (ids.length < 2 || args === undefined) return ids;
  const fit = ids.filter((id) => paramCount(idx.nodes.get(id)) === args);
  return fit.length ? fit : ids;
}

const COMMON_NAMES = new Set([
  'ToString', 'Equals', 'GetHashCode', 'Add', 'Remove', 'Contains', 'Get', 'Set', 'Find', 'Where', 'Select', 'Any',
  'Count', 'First', 'Sum', 'Dispose', 'map', 'filter', 'get', 'set', 'append', 'add', 'remove', 'update', 'items',
  'keys', 'values', 'push', 'pop', 'join', 'split', 'format', 'len', 'str', 'int', 'float', 'list', 'dict', 'range',
]);

export function resolveCall(idx: SymbolIndex, ctx: CallContext, c: CallSite): { id: string; kind: 'call' | 'uses' }[] {
  const res = (ids: string[]) => ids.map((id) => ({ id, kind: kindOf(idx, id) }));

  // new T(...) o T(...) en Python (clase instanciada)
  const asType = idx.type(c.name, ctx.file);
  if (c.chain.length === 0 && (c.isNew || (asType && !c.opaqueReceiver))) {
    if (asType) return asType.ctor ? [{ id: asType.ctor, kind: 'call' }] : [{ id: asType.node.id, kind: 'uses' }];
    return [];
  }
  if (c.opaqueReceiver) {
    const cands = idx.methodsNamed(c.name);
    return cands.length === 1 && !COMMON_NAMES.has(c.name) ? res(cands) : [];
  }

  let receiverType: string | undefined;
  const chain = [...c.chain];
  if (chain.length === 0) {
    // llamada sin receptor: método del propio tipo, luego función libre
    if (ctx.typeName) {
      const m = idx.findMethod(ctx.typeName, c.name);
      if (m.length) return res(byArgs(idx, m, c.args).slice(0, 1));
    }
    const f = idx.functions.get(c.name);
    if (f?.length) return res([pickSameFile(idx, byArgs(idx, f, c.args), ctx.file)]);
    return [];
  }

  // Resolver la cadena de receptores
  let head = chain.shift()!;
  if (head === 'super' || head === 'base' || head === 'parent') {
    const t = idx.type(ctx.typeName, ctx.file);
    for (const b of t?.bases ?? []) {
      if (c.name === '__construct') {
        const bt = idx.type(b);
        if (bt?.ctor) return [{ id: bt.ctor, kind: 'call' }];
        continue;
      }
      const m = idx.findMethod(b, c.name);
      if (m.length) return res(byArgs(idx, m, c.args).slice(0, 1));
    }
    return [];
  }
  if (ctx.selfWords.includes(head)) {
    receiverType = ctx.typeName;
    if (chain.length) receiverType = idx.fieldType(receiverType, chain.shift()!) ?? undefined;
  } else if (ctx.locals.has(head)) {
    receiverType = ctx.locals.get(head);
  } else if (idx.type(head, ctx.file)) {
    receiverType = head; // llamada estática Tipo.Metodo()
  } else if (ctx.typeName && idx.fieldType(ctx.typeName, head)) {
    receiverType = idx.fieldType(ctx.typeName, head);
  } else {
    receiverType = undefined;
  }
  while (chain.length && receiverType) receiverType = idx.fieldType(receiverType, chain.shift()!);

  if (receiverType) {
    const m = idx.findMethod(receiverType, c.name, undefined, ctx.file);
    if (m.length) {
      const fit = byArgs(idx, m, c.args);
      return res(fit.length > 4 ? fit.slice(0, 4) : fit);
    }
    return [];
  }
  // receptor desconocido: solo si el nombre es único y poco común
  const cands = idx.methodsNamed(c.name);
  if (cands.length === 1 && !COMMON_NAMES.has(c.name)) return res(cands);
  return [];
}

function pickSameFile(idx: SymbolIndex, ids: string[], file: string): string {
  return ids.find((id) => idx.nodes.get(id)?.file === file) ?? ids[0];
}

function kindOf(idx: SymbolIndex, id: string): 'call' | 'uses' {
  const k = idx.nodes.get(id)?.kind as NodeKind | undefined;
  return k === 'function' || k === 'method' || k === 'constructor' ? 'call' : 'uses';
}

/** Añade aristas 'uses' desde owner hacia cada tipo conocido mencionado en el texto. */
export function addTypeMentions(
  idx: SymbolIndex,
  edges: EdgeSet,
  owner: string,
  typeText: string,
  file: string,
  line: number | undefined,
  kind: 'uses' | 'extends' | 'implements' = 'uses',
) {
  for (const id of identifiers(typeText)) {
    const t = idx.type(id, file);
    if (t && t.node.id !== owner) edges.add(owner, t.node.id, kind, line);
  }
}

/** Primer identificador "principal" de un tipo: List<Order> -> List, Order? -> Order, Inventory[] -> Inventory */
export function mainTypeName(typeText: string, idx?: SymbolIndex): string | undefined {
  const ids = identifiers(typeText).filter((x) => !['readonly', 'const', 'static', 'ref', 'out', 'in', 'params', 'this'].includes(x));
  if (!ids.length) return undefined;
  if (idx) {
    // Preferir el primer tipo conocido (para Optional[Inventory], Task<Order>...)
    const known = ids.map((x) => (idx.types.has(x) ? x : idx.aliases.get(x))).find((x) => x && idx.types.has(x));
    if (known && !['List', 'IEnumerable', 'IList', 'ICollection', 'Dictionary', 'list', 'dict', 'set', 'Set', 'Map', 'Array', 'ArrayList', 'LinkedList', 'HashMap', 'HashSet', 'Collection', 'Iterable', 'Stream', 'array', 'map'].includes(ids[0])) return known;
  }
  return ids[0];
}
