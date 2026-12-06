/**
 * Motor común para los analizadores «sencillos» (Lua, Objective-C, Groovy, R, VB.NET, F#, Haskell, Erlang, Perl, Zig,
 * Julia y Solidity). Cada lenguaje solo dice:
 * - cómo enmascarar comentarios y strings (`mask`);
 * - qué tipos y funciones declara cada archivo y dónde empiezan y terminan (`declare`);
 * - cómo reescribir un cuerpo para que las llamadas se lean como `a.b.c(` (`normalize`: `obj:m()` en Lua,
 *   `$self->m()` en Perl, `obj$m()` en R…), sin mover posiciones.
 *
 * El motor crea los bloques, el índice de símbolos, el bloque «▶ archivo» del código suelto y resuelve las llamadas con
 * el resolutor heurístico común (tipos de campos, parámetros y locales; receptor desconocido solo si el nombre es único).
 * Para los lenguajes donde las llamadas no llevan paréntesis (Haskell, F#), `bareCalls` cuenta una palabra suelta como
 * llamada cuando es el nombre de una función conocida.
 */
import { FileText, GraphBuilder, fileText, linesOutside } from './graphBuilder';
import { CallSite, SymbolIndex, TypeInfo, blank, dedentLines, findCalls, identifiers, resolveCall } from './heuristic';
import { CodeGraph, CodeNode, Language, NodeKind, SourceFile } from './model';

export interface SType {
  name: string;
  label?: string;
  kind: NodeKind;
  start: number;
  end: number;
  header?: string;
  bases?: Array<{ name: string; kind: 'extends' | 'implements' }>;
  fields?: Array<[string, string]>;
  /** Si ya existe un tipo con ese nombre, se le añaden bases y campos en lugar de crear otro bloque (.h + .m, categorías). */
  merge?: boolean;
}

export interface SFunc {
  name: string;
  label?: string;
  /** Nombre del tipo dueño; si falta, el tipo más interno que la contiene. `null`: función libre aunque esté dentro. */
  owner?: string | null;
  kind?: 'function' | 'method' | 'constructor';
  start: number;
  end: number;
  bodyStart: number;
  header?: string;
  params?: string;
  /** Texto con los tipos de la firma (parámetros y retorno), para las flechas «usa». */
  types?: string;
  /** Palabra que nombra al objeto en este método (`member this.X` / `member x.X` en F#). */
  self?: string;
  /** También se registra como función libre (métodos de clases de tipos de Haskell, `setMethod` de R). */
  global?: boolean;
  /** Nombres que en el cuerpo son variables y no llamadas (para `bareCalls`). */
  bound?: string[];
  /** Rangos absolutos del cuerpo que no se leen como llamadas (cabeceras de cláusulas y firmas de Haskell). */
  skip?: Array<[number, number]>;
}

export interface SDialect {
  lang: Language;
  mask: (src: string) => string;
  declare: (ft: FileText) => { types: SType[]; funcs: SFunc[] };
  /** Reescribe un cuerpo enmascarado (mismo largo) para que las llamadas se lean como `a.b(`. */
  normalize?: (body: string, fn?: SFunc) => string;
  selfWords: string[];
  newKeyword?: boolean;
  /** Clave de índice de un nombre (VB.NET: minúsculas; R: `calc.total` -> `calc_total`). Se aplica también al texto. */
  key?: (name: string) => string;
  /** Palabras sueltas que son nombres de funciones conocidas cuentan como llamadas (sin paréntesis). */
  bareCalls?: boolean;
  /** `obj.metodo` sin paréntesis cuenta como llamada si se resuelve a un método (F#, VB.NET: propiedades). */
  dottedCalls?: boolean;
  /** Una llamada sin receptor a una función con varias definiciones enlaza con todas (despacho múltiple). */
  dispatchAll?: boolean;
  /** Tipos de los parámetros: pares [nombre, tipo]. */
  paramTypes?: (params: string) => Array<[string, string]>;
  /** Tipos de variables locales declaradas en el cuerpo: pares [nombre, tipo]. */
  localTypes?: (body: string) => Array<[string, string]>;
  /** Campos que un método de un tipo asigna (`bless { inv => Inventory->new }` en Perl). */
  bodyFields?: (body: string) => Array<[string, string]>;
  /** Llamadas especiales del lenguaje (mensajes `[obj sel:x]` de Objective-C, `fun f/1` de Erlang). */
  extraCalls?: (body: string, offset: number) => CallSite[];
  /** Tipos que el cuerpo menciona (`#order{}` en Erlang). */
  usesTypes?: (body: string) => string[];
  /** Palabra que significa «el tipo actual» en las firmas (`Self` en Zig). */
  selfType?: string;
  /** Ajustes finales con el grafo y el índice ya construidos. */
  post?: (ctx: { g: GraphBuilder; idx: SymbolIndex; key: (s: string) => string }) => void;
}

interface Body {
  node: CodeNode;
  ft: FileText;
  start: number;
  end: number;
  type?: TypeInfo;
  fn?: SFunc;
}

export function analyzeSimple(files: SourceFile[], d: SDialect): CodeGraph {
  const g = new GraphBuilder(d.lang);
  const idx = new SymbolIndex();
  const key = d.key ?? ((s: string) => s);
  const bodies: Body[] = [];
  const modules: Array<{ node: CodeNode; ft: FileText; lines: number[] }> = [];
  const pendingBases: Array<{ info: TypeInfo; name: string; kind: 'extends' | 'implements'; line: number }> = [];
  const known = new Set<string>(); // nombres (clave) de funciones y métodos

  const typeOf = (name: string | undefined, file?: string) => (name === undefined ? undefined : idx.type(key(name), file));
  const register = (info: TypeInfo, name: string) => idx.types.set(key(name), [...(idx.types.get(key(name)) ?? []), info]);

  for (const f of files) {
    const ft = fileText(f, d.mask);
    let decl: { types: SType[]; funcs: SFunc[] };
    try {
      decl = d.declare(ft);
    } catch (e) {
      g.warnings.push(`Error analizando ${f.path}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const types = [...decl.types].sort((a, b) => a.start - b.start);
    const funcs = [...decl.funcs].sort((a, b) => a.start - b.start);
    const ranges: Array<[number, number]> = [];
    const placed: Array<{ t: SType; info: TypeInfo }> = [];
    for (const t of types) {
      ranges.push([g.line(ft, t.start), g.line(ft, t.end)]);
      const existing = t.merge ? typeOf(t.name) : undefined;
      let info = existing;
      if (!info) {
        const node = g.add(ft, {
          name: t.name,
          label: t.label ?? t.name,
          kind: t.kind,
          start: t.start,
          end: t.end,
          signature: t.header,
          exported: true,
          code: collapse(g, ft, t, funcs),
        });
        idx.nodes.set(node.id, node);
        info = { node, bases: [], fields: new Map(), methods: new Map() };
        register(info, t.name);
      }
      for (const b of t.bases ?? []) {
        if (!info.bases.includes(key(b.name))) info.bases.push(key(b.name));
        pendingBases.push({ info, name: b.name, kind: b.kind, line: g.line(ft, t.start) });
      }
      for (const [n, ty] of t.fields ?? []) info.fields.set(key(n), key(ty === d.selfType ? t.name : ty));
      placed.push({ t, info });
    }
    for (const fn of funcs) {
      const enclosing = placed.filter((p) => p.t.start <= fn.start && p.t.end >= fn.end).sort((a, b) => b.t.start - a.t.start)[0];
      const type = fn.owner === null ? undefined : fn.owner !== undefined ? typeOf(fn.owner, ft.file) : enclosing?.info;
      const kind = fn.kind ?? (type ? 'method' : 'function');
      const name = kind === 'constructor' ? 'constructor' : fn.name;
      const node = g.add(ft, {
        name,
        label: fn.label ?? (type ? `${type.node.name}.${name}` : fn.owner ? `${fn.owner}.${name}` : name),
        kind,
        start: fn.start,
        end: fn.end,
        parent: type?.node.id,
        signature: fn.header,
        exported: true,
      });
      idx.nodes.set(node.id, node);
      const k = key(fn.name);
      if (type && kind === 'constructor') type.ctor ??= node.id;
      else if (type) type.methods.set(k, [...(type.methods.get(k) ?? []), node.id]);
      if (!type || fn.global) idx.functions.set(k, [...(idx.functions.get(k) ?? []), node.id]);
      known.add(k);
      bodies.push({ node, ft, start: Math.min(fn.bodyStart, fn.end), end: fn.end, type, fn });
      if (!enclosing) ranges.push([g.line(ft, fn.start), g.line(ft, fn.end)]);
    }
    const top = linesOutside(ft.lines.length, ranges);
    const mod = g.addModule(ft, top);
    if (mod) modules.push({ node: mod, ft, lines: top });
  }

  // implementaciones (para que una llamada a un método de interfaz llegue a sus implementaciones)
  for (const list of idx.types.values())
    for (const t of list)
      for (const b of t.bases) {
        const arr = idx.implementors.get(b) ?? [];
        if (!arr.includes(key(t.node.name))) arr.push(key(t.node.name));
        idx.implementors.set(b, arr);
      }
  for (const p of pendingBases) {
    const target = typeOf(p.name);
    if (!target || target === p.info) continue;
    g.edge(p.info.node.id, target.node.id, target.node.kind === 'interface' ? 'implements' : p.kind, p.line);
  }

  const view = (b: { ft: FileText; start: number; end: number; fn?: SFunc }) => {
    let text = b.ft.masked.slice(b.start, b.end);
    for (const [a, z] of b.fn?.skip ?? []) {
      const s = Math.max(a, b.start) - b.start;
      const e = Math.min(z, b.end) - b.start;
      if (e > s) text = text.slice(0, s) + blank(text.slice(s, e)) + text.slice(e);
    }
    if (d.key) text = d.key(text);
    return d.normalize ? d.normalize(text, b.fn) : text;
  };
  const selfOf = (b: Body) => (b.fn?.self ? [...d.selfWords, key(b.fn.self)] : d.selfWords);

  // campos asignados en los métodos: self.x = Tipo(…) / self.x = new Tipo(…) / self.x = Tipo.new(…) / self.x = parámetro
  for (const b of bodies) {
    if (!b.type) continue;
    const text = view(b);
    const params = new Map(d.paramTypes?.(key(b.fn?.params ?? '')) ?? []);
    for (const w of selfOf(b)) {
      const re = new RegExp(`\\b${w}\\s*\\.\\s*([A-Za-z_]\\w*)\\s*(?:=(?!=)|<-)\\s*(?:new\\s+)?([A-Za-z_]\\w*)\\s*(?:\\.\\s*(?:new|create|init)\\b)?\\s*([(\\n;]|$)`, 'gm');
      for (const m of text.matchAll(re)) {
        if (typeOf(m[2])) b.type.fields.set(m[1], key(m[2]));
        else if (params.has(m[2]) && typeOf(params.get(m[2]))) b.type.fields.set(m[1], key(params.get(m[2])!));
      }
    }
    for (const [n, t] of d.bodyFields?.(text) ?? []) if (typeOf(t)) b.type.fields.set(key(n), key(t));
  }

  const scan = (owner: CodeNode, b: { ft: FileText; start: number; end: number; type?: TypeInfo; fn?: SFunc; self: string[] }) => {
    const { ft, start, type } = b;
    const text = view(b);
    const locals = new Map<string, string>();
    const setLocal = (n: string, t: string) => {
      const tt = t === d.selfType && type ? key(type.node.name) : key(t);
      if (typeOf(tt)) locals.set(key(n), tt);
    };
    for (const [n, t] of d.paramTypes?.(key(b.fn?.params ?? '')) ?? []) setLocal(n, t);
    for (const [n, t] of d.localTypes?.(text) ?? []) setLocal(n, t);
    for (const m of text.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*(?::?=|<-)(?!=)\s*(?:new\s+)?([A-Za-z_]\w*)\s*(?:\.\s*(?:new|create|init)\b)?\s*\(/g))
      if (!locals.has(m[1])) setLocal(m[1], m[2]);
    const ctx = { ownerId: owner.id, typeName: type ? key(type.node.name) : undefined, locals, selfWords: b.self, file: ft.file };
    const line = (pos: number) => g.line(ft, pos);
    const link = (site: CallSite) => {
      // `MyBase.New(…)` / `super.init(…)`: el constructor de la base
      if (site.chain.length === 1 && site.chain[0] === 'super' && /^(new|init|initialize)$/i.test(site.name) && type) {
        const base = idx.type(type.bases[0]);
        if (base?.ctor) {
          g.edge(owner.id, base.ctor, 'call', line(site.pos));
          return;
        }
      }
      // `Tipo.new(…)` / `Tipo$new(…)` cuando el tipo no tiene un método `new`: es su constructor
      if (site.chain.length === 1 && /^(new|create)$/.test(site.name) && !site.opaqueReceiver) {
        const t = typeOf(site.chain[0], ft.file);
        // el constructor del tipo o, si no tiene, el heredado
        let ctor: string | undefined;
        for (let c = t, n = 0; c && !ctor && n < 8; c = idx.type(c.bases[0]), n++) ctor = c.ctor;
        if (t && ctor && !idx.findMethod(key(t.node.name), site.name).length) {
          g.edge(owner.id, ctor, 'call', line(site.pos));
          return;
        }
      }
      // despacho múltiple: una llamada sin receptor a una función con varias definiciones va a todas
      // (salvo que el tipo actual tenga un método propio con ese nombre que no sea una de esas definiciones)
      if (d.dispatchAll && !site.chain.length && !site.isNew) {
        const all = idx.functions.get(site.name);
        const own = type ? idx.findMethod(key(type.node.name), site.name) : [];
        if (all && all.length > 1 && own.every((id) => all.includes(id))) {
          for (const id of all.slice(0, 6)) g.edge(owner.id, id, 'call', line(site.pos));
          return;
        }
      }
      const found = resolveCall(idx, ctx, site);
      // `x().init()` dentro de `init`: un receptor opaco no es recursión
      // y un constructor que llama al constructor por defecto de su tipo (`Order(items) = Order(items, 0.0)`) tampoco
      for (const r of found) if (!(r.id === owner.id && (site.opaqueReceiver || owner.kind === 'constructor'))) g.edge(owner.id, r.id, r.kind, line(site.pos));
      // receptor desconocido con varios candidatos: si son un método de interfaz y sus implementaciones, a todos
      if (!found.length && site.chain.length === 1 && !b.self.includes(site.chain[0]) && !locals.has(site.chain[0]) && !typeOf(site.chain[0])) {
        const cands = idx.methodsNamed(site.name);
        const iface = cands.map((id) => idx.nodes.get(id)).find((n) => n?.parent && idx.nodes.get(n.parent)?.kind === 'interface');
        const ifaceName = iface?.parent ? idx.nodes.get(iface.parent)!.name : undefined;
        const impls = new Set((idx.implementors.get(key(ifaceName ?? '')) ?? []).map((t) => idx.type(t)?.node.id));
        if (iface && cands.length > 1 && cands.every((id) => id === iface.id || impls.has(idx.nodes.get(id)?.parent)))
          for (const id of cands) g.edge(owner.id, id, 'call', line(site.pos));
      }
    };
    for (const site of findCalls(text, start, { newKeyword: !!d.newKeyword })) link(site);
    // findCalls ignora nombres como `init`/`get`/`set` (palabras clave en otros lenguajes); con receptor sí son llamadas
    for (const x of text.matchAll(/(?<![\w.)\]])([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*\.\s*(init|get|set|select|default)\s*\(/g))
      link({ chain: x[1].split(/\s*\.\s*/), name: x[2], isNew: false, pos: start + (x.index ?? 0) });
    for (const site of d.extraCalls?.(text, start) ?? []) link(site);
    if (d.bareCalls || d.dottedCalls) {
      const bound = new Set([...(b.fn?.bound ?? []).map(key), ...locals.keys()]);
      const re = /(?<![\w.$@'])([A-Za-z_][\w']*)((?:\s*\.\s*[A-Za-z_]\w*)*)(?![\w'])(?!\s*[(<])/g;
      for (const m of text.matchAll(re)) {
        const parts = m[2].split(/\s*\.\s*/).filter(Boolean);
        const pos = start + (m.index ?? 0);
        if (!parts.length) {
          if (!d.bareCalls || bound.has(m[1]) || !known.has(m[1]) || /^\s*(=(?![=>])|<-|::?(?!:))/.test(text.slice((m.index ?? 0) + m[0].length))) continue;
          if (typeOf(m[1])) continue;
          link({ chain: [], name: m[1], isNew: false, pos });
        } else if (d.dottedCalls) {
          const name = parts[parts.length - 1];
          if (!known.has(name) || /^\s*=(?![=>])/.test(text.slice((m.index ?? 0) + m[0].length))) continue;
          link({ chain: [m[1], ...parts.slice(0, -1)], name, isNew: false, pos });
        }
      }
    }
    for (const t of d.usesTypes?.(text) ?? []) {
      const tt = typeOf(t, ft.file);
      if (tt && tt.node.id !== owner.id) g.edge(owner.id, tt.node.id, 'uses', line(start));
    }
  };

  for (const b of bodies) {
    scan(b.node, { ...b, self: selfOf(b) });
    // tipos de la firma -> «usa»
    const sig = b.fn?.types;
    if (sig)
      for (const id of identifiers(key(sig))) {
        const t = typeOf(id === d.selfType && b.type ? b.type.node.name : id, b.ft.file);
        if (t && t.node.id !== b.node.id && t !== b.type) g.edge(b.node.id, t.node.id, 'uses', b.node.line);
      }
  }
  for (const m of modules)
    for (const l of m.lines) scan(m.node, { ft: m.ft, start: m.ft.starts[l], end: m.ft.starts[l + 1] ?? m.ft.masked.length, self: d.selfWords });

  d.post?.({ g, idx, key });
  return g.result(files);
}

/** Código del tipo con los cuerpos de sus funciones reducidos a su primera línea. */
function collapse(g: GraphBuilder, ft: FileText, t: SType, funcs: SFunc[]): string {
  const a = g.line(ft, t.start);
  const b = g.line(ft, t.end);
  const drop = new Set<number>();
  const mark = new Set<number>();
  for (const f of funcs) {
    if (f.start < t.start || f.end > t.end) continue;
    const fa = g.line(ft, f.start);
    const fb = g.line(ft, f.end);
    if (fb <= fa || drop.has(fa)) continue;
    mark.add(fa);
    for (let l = fa + 1; l <= fb; l++) drop.add(l);
  }
  const out: string[] = [];
  for (let l = a; l <= b; l++) if (!drop.has(l)) out.push(ft.lines[l] + (mark.has(l) ? ' …' : ''));
  return dedentLines(out);
}

// ------------------------------------------------------------------ ayudantes para los dialectos

export interface MaskSpec {
  /** Comentarios de línea. */
  line?: string[];
  /** Comentarios (o strings largos) de bloque: [abre, cierra, anidables]. */
  block?: Array<[string, string, boolean?]>;
  /** Bloques que empiezan en columna 0 (`=pod` … `=cut` de Perl). */
  lineStartBlock?: Array<[RegExp, RegExp]>;
  /** Comillas de string (se conservan las comillas y se borra el contenido). */
  quotes?: string[];
  /** Strings triples. */
  triple?: string[];
  /** `'x'` o `'\n'` es un carácter (si no, `'` es otra cosa: genéricos de F#, primas de Haskell). */
  shortChar?: boolean;
  /** `""` dentro de un string es una comilla (VB.NET) y `\` no escapa. */
  doubledQuote?: boolean;
  /** Ganchos: devuelve cuántos caracteres copiar tal cual en `i` (o 0). */
  keep?: (src: string, i: number) => number;
}

/** Enmascarado configurable: comentarios y contenido de strings en blanco, mismo largo y mismas líneas. */
export function maskWith(src: string, spec: MaskSpec): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const keep = spec.keep?.(src, i) ?? 0;
    if (keep > 0) {
      out += src.slice(i, i + keep);
      i += keep;
      continue;
    }
    if (spec.lineStartBlock && (i === 0 || src[i - 1] === '\n')) {
      const hit = spec.lineStartBlock.find(([open]) => open.test(src.slice(i, i + 40)));
      if (hit) {
        const rest = src.slice(i);
        const close = new RegExp(hit[1].source, 'm').exec(rest.slice(1));
        const end = close ? i + 1 + close.index + close[0].length : n;
        out += blank(src.slice(i, end));
        i = end;
        continue;
      }
    }
    const blk = spec.block?.find(([open]) => src.startsWith(open, i));
    if (blk) {
      const [open, close, nested] = blk;
      let depth = 1;
      let j = i + open.length;
      while (j < n && depth > 0) {
        if (nested && src.startsWith(open, j)) {
          depth++;
          j += open.length;
        } else if (src.startsWith(close, j)) {
          depth--;
          j += close.length;
        } else j++;
      }
      out += blank(src.slice(i, j));
      i = j;
      continue;
    }
    const lc = spec.line?.find((p) => src.startsWith(p, i));
    if (lc) {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
      continue;
    }
    const tq = spec.triple?.find((q) => src.startsWith(q, i));
    if (tq) {
      const e = src.indexOf(tq, i + tq.length);
      const end = e < 0 ? n : e + tq.length;
      out += tq[0] + blank(src.slice(i + 1, end - 1)) + tq[0];
      i = end;
      continue;
    }
    if (c === "'" && spec.shortChar) {
      const m = /^'(\\.[^']{0,8}|[^'\\\n])'/.exec(src.slice(i, i + 12));
      if (m) {
        out += "'" + blank(m[0].slice(1, -1)) + "'";
        i += m[0].length;
      } else {
        out += c;
        i++;
      }
      continue;
    }
    if (spec.quotes?.includes(c)) {
      let j = i + 1;
      while (j < n && src[j] !== '\n') {
        if (spec.doubledQuote) {
          if (src[j] === c && src[j + 1] === c) j += 2;
          else if (src[j] === c) break;
          else j++;
        } else if (src[j] === '\\') j += 2;
        else if (src[j] === c) break;
        else j++;
      }
      const end = Math.min(n, j + 1);
      out += c + blank(src.slice(i + 1, end - 1)) + (end - 1 > i ? src[end - 1] : '');
      i = end;
      continue;
    }
    out += c;
    i++;
  }
  return out.slice(0, n);
}

/**
 * Empareja palabras que abren bloques con su `end` (Lua, Julia). `openers` y `closers` son palabras; `ignoreIn` dice
 * qué aperturas no cuentan dentro de `[` / `(` (comprensiones de Julia). Devuelve [inicio, fin] por apertura.
 */
export function keywordBlocks(
  masked: string,
  opts: { openers: string[]; closer: string; ignore?: (kw: string, pos: number, depth: { paren: number; square: number }) => boolean },
): Array<{ kw: string; start: number; end: number }> {
  const words = [...opts.openers, opts.closer].map((w) => w.replace(/\s+/g, '\\s+')).join('|');
  const re = new RegExp(`(?<![\\w.:])(${words})(?![\\w!?])|[()\\[\\]]`, 'g');
  const out: Array<{ kw: string; start: number; end: number }> = [];
  const stack: Array<{ kw: string; start: number }> = [];
  const depth = { paren: 0, square: 0 };
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const t = m[0];
    if (t === '(') depth.paren++;
    else if (t === ')') depth.paren = Math.max(0, depth.paren - 1);
    else if (t === '[') depth.square++;
    else if (t === ']') depth.square = Math.max(0, depth.square - 1);
    else {
      const kw = m[1].replace(/\s+/g, ' ');
      if (opts.ignore?.(kw, m.index, depth)) continue;
      if (kw === opts.closer) {
        const b = stack.pop();
        if (b) out.push({ kw: b.kw, start: b.start, end: m.index + kw.length });
      } else stack.push({ kw, start: m.index });
    }
  }
  return out;
}

/** Última posición (fin de línea) del bloque sangrado que empieza en la línea `l` (F#, Haskell). */
export function indentBlockEnd(ft: FileText, l: number, minIndent?: number): number {
  const ind = (s: string) => /^[ \t]*/.exec(s)![0].length;
  const base = minIndent ?? ind(ft.lines[l]);
  let last = l;
  for (let k = l + 1; k < ft.lines.length; k++) {
    const s = ft.masked.slice(ft.starts[k], ft.starts[k + 1] ?? ft.masked.length).replace(/\n$/, '');
    if (!s.trim()) continue;
    if (ind(s) <= base) break;
    last = k;
  }
  return ft.starts[last] + ft.lines[last].length;
}

/** Posición del `{` siguiente y de su `}` (o undefined si antes aparece `;` o termina el texto). */
export function braceBlock(masked: string, from: number, stopAtSemicolon = true): { open: number; close: number } | undefined {
  for (let i = from; i < masked.length; i++) {
    const c = masked[i];
    if (c === '{') {
      let depth = 0;
      for (let j = i; j < masked.length; j++) {
        if (masked[j] === '{') depth++;
        else if (masked[j] === '}' && --depth === 0) return { open: i, close: j };
      }
      return { open: i, close: masked.length - 1 };
    }
    if (c === ';' && stopAtSemicolon) return undefined;
  }
  return undefined;
}

/** Posición del `)` que cierra el `(` en `open`. */
export function closeParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return text.length - 1;
}

/** Reemplaza cada coincidencia por un texto del mismo largo (relleno con espacios a la derecha). */
export function sameLength(text: string, re: RegExp, fn: (m: RegExpExecArray) => string): string {
  return text.replace(re, (...args) => {
    const m = args.slice(0, -2) as unknown as RegExpExecArray;
    const whole = args[0] as string;
    const r = fn(Object.assign(m, { index: args[args.length - 2] }));
    return r.length >= whole.length ? r.slice(0, whole.length) : r + ' '.repeat(whole.length - r.length);
  });
}
