/**
 * C / C++ (heurístico, sin preprocesar).
 * - `class`/`struct`/`union`/`enum` (también dentro de `namespace` y `extern "C"`), con bases
 *   `: public Base`; una clase con solo métodos virtuales puros (`= 0`) y sin campos es una interfaz.
 * - Métodos con cuerpo dentro de la clase o definidos fuera (`void A::f() {}`), constructores
 *   (`A::A(...) : x(y) {}`) y funciones libres. Un método declarado y nunca definido en los
 *   archivos analizados (p. ej. virtual puro) se muestra con su declaración.
 * - Llamadas con `.`, `->` y `::`; tipos de receptores desde campos, parámetros, locales
 *   (`Foo f(...)`, `auto f = Foo(...)`, `new Foo`, `std::make_unique<Foo>`) y `for (auto& x : lista)`.
 * - Preprocesador: las macros con parámetros (`#define F(x) …`) son bloques que se llaman como funciones; una
 *   macro que define una función o clase con `##` crea ese bloque en cada invocación suelta. Las ramas de
 *   `#ifdef … #else` se leen todas salvo que desbalanceen las llaves (entonces solo la primera); `#if 0` se omite.
 */
import { FileText, GraphBuilder, fileText } from './graphBuilder';
import { maskBraces } from './declScanner';
import { SymbolIndex, TypeInfo, addTypeMentions, blank, findCalls, mainTypeName, matchClose, resolveCall, splitTopLevel } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

/** Comentarios, strings y chars en blanco; las líneas del preprocesador (con sus continuaciones) también. */
export function maskCpp(src: string): string {
  const m = pruneConditionals(maskBraces(blankRawStrings(src), { charLiterals: true }));
  return m.replace(/(^|\n)([ \t]*#(?:[^\n]*\\\n)*[^\n]*)/g, (_s, nl: string, line: string) => nl + blank(line));
}

/**
 * Raw strings `R"(…)"` / `R"sql(…)sql"` (con comillas, llaves o saltos de línea dentro) y separadores de dígitos
 * `1'000'000`, que el enmascarado de strings y chars leería mal: se dejan en blanco (mismo largo).
 */
function blankRawStrings(src: string): string {
  return src
    .replace(/(?<!\w)(?:u8|u|U|L)?R"([^()\\\s"]{0,16})\(([\s\S]*?)\)\1"/g, (s) => blank(s))
    .replace(/(\d)'(?=[\da-fA-F])/g, '$1 ');
}

/**
 * `#if/#ifdef … #elif/#else … #endif`: se analizan todas las ramas, salvo que la primera deje las llaves
 * desbalanceadas (`#ifdef X if (a) { #else if (b) { #endif`) o que las ramas no cuadren entre sí: entonces solo
 * queda la primera. `#if 0` se trata como código comentado.
 */
function pruneConditionals(m: string): string {
  const lines = m.split('\n');
  type Branch = { from: number; to: number; dead: boolean };
  const stack: Branch[][] = [];
  const kill: Array<[number, number]> = [];
  const balance = (b: Branch) => {
    let n = 0;
    for (let i = b.from; i < b.to; i++) for (const c of lines[i]) n += c === '{' ? 1 : c === '}' ? -1 : 0;
    return n;
  };
  for (let i = 0; i < lines.length; i++) {
    const d = /^[ \t]*#[ \t]*(if|ifdef|ifndef|elif|elifdef|elifndef|else|endif)\b(.*)$/.exec(lines[i]);
    if (!d) continue;
    const kw = d[1];
    if (kw.startsWith('if')) stack.push([{ from: i + 1, to: -1, dead: kw === 'if' && /^\s*0\s*$/.test(d[2]) }]);
    else if (stack.length) {
      const frame = stack[stack.length - 1];
      frame[frame.length - 1].to = i;
      if (kw !== 'endif') frame.push({ from: i + 1, to: -1, dead: false });
      else {
        stack.pop();
        for (const b of frame) if (b.dead) kill.push([b.from, b.to]);
        const live = frame.filter((b) => !b.dead);
        if (live.length > 1) {
          const first = balance(live[0]);
          if (first !== 0 || live.some((b) => balance(b) !== first)) for (const b of live.slice(1)) kill.push([b.from, b.to]);
        }
      }
    }
  }
  for (const [a, b] of kill) for (let i = a; i < b; i++) lines[i] = blank(lines[i]);
  return lines.join('\n');
}

interface MacroDecl {
  name: string;
  params: string[];
  ft: FileText;
  start: number;
  end: number;
  bodyStart: number;
  body: string;
}

/** `#define NOMBRE(a, b) cuerpo` (con continuaciones `\`) de un archivo, sobre el texto sin comentarios ni strings. */
function functionMacros(src: string): Array<{ name: string; params: string[]; start: number; end: number; bodyStart: number; body: string }> {
  const m = maskBraces(blankRawStrings(src), { charLiterals: true });
  const out: Array<{ name: string; params: string[]; start: number; end: number; bodyStart: number; body: string }> = [];
  const re = /(^|\n)([ \t]*#[ \t]*define[ \t]+)([A-Za-z_]\w*)\(([^)]*)\)((?:[^\n]*\\\n)*[^\n]*)/g;
  let dm: RegExpExecArray | null;
  while ((dm = re.exec(m))) {
    const start = dm.index + dm[1].length;
    const bodyStart = dm.index + dm[0].length - dm[5].length;
    out.push({
      name: dm[3],
      params: dm[4].split(',').map((p) => p.trim()).filter(Boolean),
      start,
      end: dm.index + dm[0].length,
      bodyStart,
      body: dm[5].replace(/\\\n/g, ' \n'),
    });
  }
  return out;
}

/** métodos de contenedores, iteradores y punteros inteligentes que devuelven (un acceso a) el elemento */
const ELEMENT_METHODS = new Set(['begin', 'end', 'cbegin', 'cend', 'rbegin', 'rend', 'front', 'back', 'at', 'find', 'data', 'get', 'value', 'lock', 'top', 'lower_bound', 'upper_bound']);

const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'alignof', 'decltype', 'static_assert', 'defined', 'do', 'else']);
const QUALIFIERS = /\b(?:static|inline|virtual|explicit|constexpr|consteval|friend|extern|const|volatile|unsigned|signed|struct|class|enum|union|typename|mutable|register|thread_local|override|final|noexcept|[A-Z_]+_API)\b/g;

const cleanType = (t: string) => t.replace(QUALIFIERS, ' ').replace(/[&*]/g, ' ');

interface TypeDecl {
  name: string;
  kw: string;
  ft: FileText;
  start: number;
  end: number;
  header: string;
  bases: string[];
  fields: Array<{ name: string; type: string; pos: number }>;
  /** métodos declarados sin cuerpo: nombre -> declaración */
  declared: Array<{ name: string; pos: number; end: number; pure: boolean; params: string; ret: string }>;
  info?: TypeInfo;
  /** namespace que lo contiene (`a::b`), '' si ninguno */
  ns: string;
  /** parámetros de plantilla: nombre -> restricción (`template<Shape T>`) */
  tparams?: Map<string, string | undefined>;
}

/** `template<typename T, Shape S, int N>` -> { T: undefined, S: 'Shape' } (los no-tipo se omiten). */
function templateParams(header: string): Map<string, string | undefined> | undefined {
  const tm = /^\s*template\s*</.exec(header);
  if (!tm) return undefined;
  const open = tm[0].length - 1;
  const close = matchClose(header, open);
  const out = new Map<string, string | undefined>();
  for (const p of splitTopLevel(header.slice(open + 1, close))) {
    const pm = /^\s*([A-Za-z_][\w:]*)(?:\s*<[^>]*>)?\s*(?:\.\.\.)?\s*([A-Za-z_]\w*)\s*(?:=[\s\S]*)?$/.exec(p);
    if (!pm) continue;
    if (pm[1] === 'typename' || pm[1] === 'class') out.set(pm[2], undefined);
    else if (!/^(int|unsigned|long|short|bool|char|size_t|std::size_t|auto)$/.test(pm[1])) out.set(pm[2], pm[1].split('::').pop());
  }
  return out;
}

interface FuncDecl {
  name: string;
  /** clase contenedora (por estar dentro de ella o por `A::f`) */
  owner?: string;
  isCtor: boolean;
  ft: FileText;
  start: number;
  end: number;
  bodyStart: number;
  bodyEnd: number;
  params: string;
  ret: string;
  header: string;
  tparams?: Map<string, string | undefined>;
  ns: string;
  /** macro de pruebas: `TEST(Suite, Name)` */
  display?: string;
}

export function analyzeCpp(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('cpp');
  const idx = new SymbolIndex();
  const types: TypeDecl[] = [];
  const funcs: FuncDecl[] = [];

  /** Recorre un ámbito (archivo, namespace o cuerpo de clase) sentencia por sentencia. */
  const scanScope = (ft: FileText, from: number, to: number, cls?: TypeDecl, ns = '') => {
    const m = ft.masked;
    let segStart = from;
    let depth = 0;
    for (let i = from; i < to; i++) {
      const c = m[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
      else if (depth > 0) continue;
      else if (c === ';') {
        if (cls) memberStatement(ft, segStart, i, cls);
        segStart = i + 1;
      } else if (c === '{') {
        const close = matchClose(m, i);
        // inicializador con llaves en un constructor: `A(B& b) : b_{b}, n{0} {` -> sigue siendo cabecera
        if (/\)\s*(?:noexcept\s*)?:[^;]*[\w>]\s*$/.test(m.slice(segStart, i))) {
          i = close;
          continue;
        }
        const after = handleBlock(ft, segStart, i, close, cls, ns);
        i = after;
        segStart = after + 1;
      } else if (c === '}') {
        segStart = i + 1;
      } else if (c === ':' && cls && m[i + 1] !== ':' && m[i - 1] !== ':') {
        // etiqueta de acceso: public: / private: / protected:
        if (/^\s*(public|private|protected|signals|slots|Q_SLOTS)\s*$/.test(m.slice(segStart, i))) segStart = i + 1;
      }
    }
  };

  /** Bloque `{ … }` con su cabecera; devuelve dónde sigue el recorrido. */
  const handleBlock = (ft: FileText, segStart: number, open: number, close: number, cls: TypeDecl | undefined, ns: string): number => {
    const m = ft.masked;
    const rawHeader = m.slice(segStart, open);
    const header = rawHeader.replace(/^\s*template\s*<[\s\S]*?>\s*(?=[A-Za-z_~])/, (s) => ' '.repeat(s.length));
    const start = segStart + (header.length - header.trimStart().length);
    if (/^\s*(?:inline\s+)?namespace\b/.test(header) || /^\s*extern\s*"[^"]*"\s*$/.test(header)) {
      const nsName = /namespace\s+([A-Za-z_][\w:]*)/.exec(header)?.[1];
      scanScope(ft, open + 1, close, cls, nsName ? (ns ? ns + '::' : '') + nsName : ns);
      return close;
    }
    const tparams = templateParams(rawHeader);
    // `template<> class Foo<int>` / `template<class T> class Foo<T*>`: especialización, bloque «Foo<int>» que extiende a Foo
    const tm = /^\s*(?:typedef\s+)?(class|struct|union|enum(?:\s+class|\s+struct)?)\s+(?:alignas\s*\([^)]*\)\s+|[A-Z_]+_API\s+)?([A-Za-z_]\w*)\s*(<[^{;]*?>)?\s*(?:final\s*)?(?::([^{]*))?$/.exec(header);
    if (tm) {
      const spec = tm[3] ? tm[3].replace(/\s+/g, '') : '';
      const td: TypeDecl = {
        name: tm[2] + spec,
        ns,
        tparams,
        kw: tm[1].replace(/\s+/g, ' '),
        ft,
        start,
        end: close + 1,
        header: header.trim(),
        bases: tm[1].startsWith('enum')
          ? []
          : [
              ...(spec ? [tm[2]] : []),
              ...splitTopLevel(tm[4] ?? '')
                .map((b) => {
                  const raw = b.replace(/\b(public|private|protected|virtual)\b/g, ' ').trim();
                  // `: public a::Base` conserva el namespace
                  return /::/.test(raw) ? raw.replace(/<[\s\S]*$/, '').replace(/\s+/g, '').replace(/^::/, '') : mainTypeName(raw) ?? '';
                })
                .filter(Boolean),
            ],
        fields: [],
        declared: [],
      };
      types.push(td);
      if (!tm[1].startsWith('enum')) scanScope(ft, open + 1, close, td, ns);
      // `struct X { … } x;` -> lo que sigue hasta ';' es una variable, no un nuevo segmento
      const semi = m.indexOf(';', close);
      return semi >= 0 && !/[{}]/.test(m.slice(close + 1, semi)) ? semi : close;
    }
    // ¿función? cabecera con paréntesis y sin '=' antes de ellos
    const fn = parseFuncHeader(header);
    if (fn) {
      const chain = fn.chain;
      const name = chain[chain.length - 1];
      let owner = cls?.name;
      if (chain.length > 1) owner = chain.slice(0, -1).join('::');
      const bare = owner?.split('::').pop()!.replace(/<[\s\S]*$/, '');
      const isCtor = !!bare && name === bare;
      const tp = new Map([...(cls?.tparams ?? []), ...(tparams ?? [])]);
      // `TEST(Suite, Name) { … }`, `TEST_CASE("…")`: una macro de pruebas, no una función llamada TEST
      const srcHeader = ft.src.slice(start, open);
      const testMacro = !fn.ret && chain.length === 1 && !cls && /^[A-Z][A-Z0-9_]*$/.test(name) ? /\(([\s\S]*)\)\s*$/.exec(srcHeader) : null;
      funcs.push({
        ...(testMacro ? { display: `${name}(${testMacro[1].replace(/\s+/g, ' ').trim()})` } : {}),
        ns,
        tparams: tp.size ? tp : undefined,
        name,
        owner,
        isCtor,
        ft,
        start,
        end: close + 1,
        bodyStart: open + 1,
        bodyEnd: close,
        params: fn.params,
        ret: fn.ret,
        header: ft.src.slice(start, open).trim(),
      });
    }
    return close;
  };

  /** `int x = 0;`, `Inventory& inv_;`, `virtual void f(int) = 0;` dentro de una clase. */
  const memberStatement = (ft: FileText, from: number, end: number, cls: TypeDecl) => {
    const raw = ft.masked.slice(from, end);
    const s = raw.replace(/^\s*template\s*<[\s\S]*?>/, '');
    if (!s.trim() || /^\s*(using|typedef|friend|static_assert|enum|class|struct)\b/.test(s)) return;
    const pos = from + (raw.length - raw.trimStart().length);
    const fn = parseFuncHeader(s.replace(/=\s*(0|default|delete)\s*$/, ''));
    if (fn) {
      const name = fn.chain[fn.chain.length - 1];
      if (name === cls.name.replace(/<[\s\S]*$/, '') || name.startsWith('~')) return;
      cls.declared.push({ name, pos, end, pure: /=\s*0\s*$/.test(s), params: fn.params, ret: fn.ret });
      return;
    }
    // campos: Tipo a, b = 1, c{2};
    const decl = s.replace(/\{[^}]*\}|=[^,]*/g, '').trim();
    const fm = /^([\s\S]*?[\w>*&\]])\s*[*&]*\s*([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:,[\s\S]*)?$/.exec(decl);
    if (!fm || /\b(public|private|protected)\b\s*$/.test(fm[1])) return;
    const type = fm[1].replace(/\b(static|mutable|inline|constexpr)\b/g, '').trim();
    if (!type || /^(return|delete|goto)$/.test(type)) return;
    cls.fields.push({ name: fm[2], type, pos });
    for (const extra of decl.split(',').slice(1)) {
      const nm = /([A-Za-z_]\w*)\s*$/.exec(extra.trim());
      if (nm) cls.fields.push({ name: nm[1], type, pos });
    }
  };

  // macros con parámetros: se dibujan como bloques; una invocación suelta fuera de funciones
  // (`DEFINE_GETTER(width)`) se borra para que no se pegue a la cabecera siguiente
  const macros: MacroDecl[] = [];
  const invocations: Array<{ macro: string; args: string[]; ft: FileText; start: number; end: number }> = [];
  const fileTexts: FileText[] = [];
  const rawMacros = files.map((f) => functionMacros(f.text.replace(/\r\n?/g, '\n')));
  const macroNames = new Set(rawMacros.flat().map((d) => d.name));
  files.forEach((f, fi) => {
    const found: Array<{ macro: string; args: string[]; start: number; end: number }> = [];
    const ft = fileText(f, (src) => {
      let m = maskCpp(src);
      if (!macroNames.size) return m;
      // ¿qué llaves abiertas son de namespace/clase (ámbito de declaraciones)?
      const declScope: boolean[] = [];
      let segStart = 0;
      const atDeclLevel = new Uint8Array(m.length + 1);
      for (let i = 0; i < m.length; i++) {
        const c = m[i];
        atDeclLevel[i] = declScope.every(Boolean) ? 1 : 0;
        if (c === '{') {
          declScope.push(/\b(namespace|class|struct|union|extern)\b/.test(m.slice(segStart, i)));
          segStart = i + 1;
        } else if (c === '}') {
          declScope.pop();
          segStart = i + 1;
        } else if (c === ';') segStart = i + 1;
      }
      const re = /(^|\n)([ \t]*)([A-Za-z_]\w*)[ \t]*\(/g;
      let im: RegExpExecArray | null;
      while ((im = re.exec(m))) {
        const start = im.index + im[1].length + im[2].length;
        if (!macroNames.has(im[3]) || !atDeclLevel[start]) continue;
        const open = im.index + im[0].length - 1;
        const close = matchClose(m, open);
        const tail = /^[ \t]*;?[ \t]*(?=\n|$)/.exec(m.slice(close + 1));
        if (!tail) continue;
        const end = close + 1 + tail[0].length;
        found.push({ macro: im[3], args: splitTopLevel(src.slice(open + 1, close)).map((a) => a.trim()), start, end });
        m = m.slice(0, start) + blank(m.slice(start, end)) + m.slice(end);
        re.lastIndex = end;
      }
      return m;
    });
    for (const d of rawMacros[fi]) macros.push({ ...d, ft });
    for (const inv of found) invocations.push({ ...inv, ft });
    fileTexts.push(ft);
    scanScope(ft, 0, ft.masked.length);
  });

  // --- tipos (dos clases con el mismo nombre en namespaces distintos se rotulan `a::Foo` / `b::Foo`)
  const nsOfName = new Map<string, Set<string>>();
  const nsOfInfo = new Map<TypeInfo, string>();
  for (const t of types) nsOfName.set(t.name, (nsOfName.get(t.name) ?? new Set()).add(t.ns));
  for (const t of types) {
    const methods = t.declared.length;
    const isInterface = t.kw === 'class' || t.kw === 'struct' ? methods > 0 && t.fields.length === 0 && t.declared.every((d) => d.pure) : false;
    const node = g.add(t.ft, {
      name: t.name,
      label: t.ns && nsOfName.get(t.name)!.size > 1 ? `${t.ns}::${t.name}` : t.name,
      kind: t.kw.startsWith('enum') ? 'enum' : isInterface ? 'interface' : t.kw === 'class' ? 'class' : 'struct',
      start: t.start,
      end: t.end,
      signature: t.header.replace(/\s+/g, ' '),
      exported: true,
    });
    idx.nodes.set(node.id, node);
    const info: TypeInfo = { node, bases: [...t.bases], fields: new Map(), methods: new Map() };
    for (const fd of t.fields) info.fields.set(fd.name, cleanType(fd.type));
    t.info = info;
    nsOfInfo.set(info, t.ns);
    idx.addType(info);
    // también por su nombre calificado (`a::b::Foo` y `b::Foo`), y el namespace del archivo para desempatar
    const segs = t.ns ? t.ns.split('::') : [];
    for (let k = 0; k < segs.length; k++) {
      const q = `${segs.slice(k).join('::')}::${t.name}`;
      idx.types.set(q, [...(idx.types.get(q) ?? []), info]);
    }
    if (!idx.packages.has(t.ft.file)) idx.packages.set(t.ft.file, t.ns);
  }
  // `using namespace b;`, `using b::Foo;`, `using Alias = b::Foo;`, `typedef b::Foo Alias;`, `namespace al = a::b;`
  const nsAliases = new Map<string, string>();
  for (const ft of fileTexts) {
    const m = ft.masked;
    const imports = idx.imports.get(ft.file) ?? new Map<string, string>();
    for (const u of m.matchAll(/\bnamespace\s+([A-Za-z_]\w*)\s*=\s*:?:?\s*([A-Za-z_][\w:]*)\s*;/g)) nsAliases.set(u[1], u[2]);
    for (const u of m.matchAll(/\busing\s+namespace\s+:?:?\s*([A-Za-z_][\w:]*)\s*;/g)) {
      const ns = nsAliases.get(u[1]) ?? u[1];
      for (const t of types) if (t.ns === ns || t.ns.endsWith(`::${ns}`)) imports.set(t.name, t.ns);
    }
    for (const u of m.matchAll(/\busing\s+(?!namespace\b)(?:typename\s+)?:?:?\s*([A-Za-z_][\w:]*)::([A-Za-z_]\w*)\s*;/g)) {
      const t = types.find((x) => x.name === u[2] && (x.ns === u[1] || x.ns.endsWith(`::${u[1]}`)));
      if (t) imports.set(t.name, t.ns);
    }
    for (const u of m.matchAll(/\busing\s+([A-Za-z_]\w*)\s*=\s*(?:typename\s+)?:?:?\s*([A-Za-z_][\w:]*)/g)) if (idx.types.has(u[2])) idx.aliases.set(u[1], u[2]);
    for (const u of m.matchAll(/\btypedef\s+(?:struct\s+|class\s+)?:?:?\s*([A-Za-z_][\w:]*)\s*[*&]?\s*([A-Za-z_]\w*)\s*;/g)) if (idx.types.has(u[1]) && u[1] !== u[2]) idx.aliases.set(u[2], u[1]);
    if (imports.size) idx.imports.set(ft.file, imports);
  }
  /** El primer nombre calificado conocido de un texto de tipo (`a::Foo`, `al::Foo` con alias de namespace). */
  const qualifiedType = (text: string): string | undefined => {
    for (const q of text.matchAll(/(?:[A-Za-z_]\w*\s*::\s*)+[A-Za-z_]\w*/g)) {
      const segs = q[0].replace(/\s+/g, '').split('::');
      if (nsAliases.has(segs[0])) segs.splice(0, 1, ...nsAliases.get(segs[0])!.split('::'));
      for (let k = 0; k < segs.length - 1; k++) {
        const name = segs.slice(k).join('::');
        if (idx.types.has(name)) return name;
      }
    }
    return undefined;
  };
  /** Nombre sin calificar de un tipo repetido en varios namespaces -> el que ve ese archivo, calificado. */
  const qualify = (name: string | undefined, file: string): string | undefined => {
    const list = name ? idx.types.get(name) : undefined;
    if (!name || !list || list.length < 2) return name;
    const ti = idx.type(name, file)!;
    const ns = nsOfInfo.get(ti);
    return ns ? `${ns}::${ti.node.name}` : name;
  };

  // --- funciones definidas
  const pending: Array<{ node: CodeNode; f: FuncDecl; type?: TypeInfo }> = [];
  const defined = new Set<string>();
  const ctorsOf = new Map<string, string[]>();
  /** método/función -> tipo del proyecto que devuelve */
  const retOf = new Map<string, string>();
  for (const f of funcs) {
    const type = f.owner ? (f.ns && idx.types.get(`${f.ns}::${f.owner}`)?.[0]) || idx.type(f.owner, f.ft.file) : undefined;
    const name = f.isCtor && type ? 'constructor' : f.display ?? f.name;
    const node = g.add(f.ft, {
      name,
      // `void A::f() {}` con A declarada en un archivo no analizado (p. ej. solo el .cpp): conserva `A::f`
      label: type ? `${type.node.label}::${name}` : f.owner && !f.display ? `${f.owner}::${name}` : name,
      kind: f.isCtor && type ? 'constructor' : type || (f.owner && !f.display) ? 'method' : 'function',
      start: f.start,
      end: f.end,
      parent: type?.node.id,
      signature: f.header.replace(/\s+/g, ' '),
      exported: !/^\s*static\b/.test(f.header),
    });
    idx.nodes.set(node.id, node);
    if (type) {
      defined.add(`${type.node.id}::${name}`);
      if (f.isCtor) {
        type.ctor = type.ctor ?? node.id;
        ctorsOf.set(type.node.id, [...(ctorsOf.get(type.node.id) ?? []), node.id]);
      }
      else type.methods.set(name, [...(type.methods.get(name) ?? []), node.id]);
    } else if (!f.display) idx.addFunction(node);
    pending.push({ node, f, type });
  }

  // --- macros con parámetros (y lo que generan al invocarse)
  const macroNodes: Array<{ node: CodeNode; d: MacroDecl }> = [];
  const macroByName = new Map<string, CodeNode>();
  for (const d of macros) {
    const node = g.add(d.ft, {
      name: d.name,
      kind: 'function',
      start: d.start,
      end: d.end,
      signature: `#define ${d.name}(${d.params.join(', ')})`,
      exported: true,
    });
    idx.nodes.set(node.id, node);
    if (!idx.functions.has(d.name)) idx.addFunction(node);
    if (!macroByName.has(d.name)) macroByName.set(d.name, node);
    macroNodes.push({ node, d });
  }
  const generatedUses: Array<{ from: string; to: string; line: number }> = [];
  for (const inv of invocations) {
    const macroNode = macroByName.get(inv.macro);
    const d = macros.find((x) => x.name === inv.macro);
    if (!macroNode || !d) continue;
    const subst = (tpl: string) =>
      tpl
        .split(/\s*##\s*/)
        .map((p) => {
          const k = d.params.indexOf(p);
          return k >= 0 ? inv.args[k] ?? '' : p;
        })
        .join('');
    const hasParam = (tpl: string) => tpl.split(/\s*##\s*/).some((p) => d.params.includes(p));
    const genRe = /\b(class|struct)\s+((?:\w|\s*##\s*)+?)\s*(?=[:{])|((?:\w|\s*##\s*)+?)\s*\([^()]*\)\s*(?:const\s*)?\{/g;
    let gm: RegExpExecArray | null;
    while ((gm = genRe.exec(d.body))) {
      const tpl = (gm[2] ?? gm[3]).trim();
      if (!hasParam(tpl)) continue;
      const name = subst(tpl);
      if (!/^[A-Za-z_]\w*$/.test(name) || CONTROL.has(name)) continue;
      const isType = !!gm[1];
      const node = g.add(inv.ft, {
        name,
        kind: isType ? (gm[1] === 'class' ? 'class' : 'struct') : 'function',
        start: inv.start,
        end: inv.end,
        signature: inv.ft.src.slice(inv.start, inv.end).trim(),
        exported: true,
      });
      idx.nodes.set(node.id, node);
      if (isType) idx.addType({ node, bases: [], fields: new Map(), methods: new Map() });
      else idx.addFunction(node);
      generatedUses.push({ from: node.id, to: macroNode.id, line: node.line });
    }
  }

  // --- métodos declarados y no definidos (virtuales puros, o definidos en archivos no analizados)
  const pendingRet: Array<{ id: string; ret: string }> = [];
  const mentions: Array<{ owner: string; text: string; file: string; line: number; kind?: 'uses' | 'extends' | 'implements' }> = [];
  for (const t of types) {
    const info = t.info!;
    for (const d of t.declared) {
      if (defined.has(`${info.node.id}::${d.name}`)) continue;
      defined.add(`${info.node.id}::${d.name}`);
      const node = g.add(t.ft, {
        name: d.name,
        label: `${info.node.label}::${d.name}`,
        kind: 'method',
        start: d.pos,
        end: d.end + 1,
        parent: info.node.id,
        signature: t.ft.src.slice(d.pos, d.end).replace(/\s+/g, ' ').trim(),
      });
      idx.nodes.set(node.id, node);
      info.methods.set(d.name, [...(info.methods.get(d.name) ?? []), node.id]);
      mentions.push({ owner: node.id, text: cleanType(d.params + ' ' + d.ret), file: t.ft.file, line: node.line });
      pendingRet.push({ id: node.id, ret: d.ret });
    }
    for (const fd of t.fields) mentions.push({ owner: info.node.id, text: cleanType(fd.type), file: t.ft.file, line: g.line(t.ft, fd.pos) });
  }

  idx.finalize();
  for (const t of types)
    for (const fd of t.fields) {
      const q = qualifiedType(fd.type) ?? qualify(t.info!.fields.get(fd.name), t.ft.file);
      if (q && idx.types.has(q)) t.info!.fields.set(fd.name, q);
    }
  for (const pr of pendingRet) {
    const t = mainTypeName(cleanType(pr.ret), idx);
    if (t && idx.type(t)) retOf.set(pr.id, t);
  }
  for (const t of types)
    for (const b of t.bases) {
      const bt = idx.type(qualifiedType(b) ?? b, t.ft.file);
      if (bt) g.edge(t.info!.node.id, bt.node.id, bt.node.kind === 'interface' ? 'implements' : 'extends', t.info!.node.line);
    }
  for (const mt of mentions) addTypeMentions(idx, g.edges, mt.owner, mt.text, mt.file, mt.line, mt.kind ?? 'uses');

  // --- sobrecargas: mismo nombre (y dueño) -> se elige por número y tipo de los argumentos
  const overloads = new Map<string, string[]>();
  for (const { node } of pending) overloads.set(node.label, [...(overloads.get(node.label) ?? []), node.id]);
  const groupOf = (id: string) => {
    const n = idx.nodes.get(id);
    const list = n && overloads.get(n.label);
    return list && list.length > 1 ? list : undefined;
  };
  const paramsOf = (id: string) => {
    const sig = idx.nodes.get(id)?.signature ?? '';
    const open = sig.indexOf('(');
    if (open < 0) return undefined;
    const inner = sig.slice(open + 1, matchClose(sig, open)).trim();
    return inner === 'void' || !inner ? [] : splitTopLevel(inner).map((p) => p.trim());
  };
  const argKind = (a: string, locals: Map<string, string>): string | undefined => {
    a = a.trim();
    if (/^(?:u8|u|U|L)?R?"/.test(a)) return 'string';
    if (/^(?:u8|u|U|L)?'/.test(a)) return 'char';
    if (/^(?:true|false)$/.test(a)) return 'bool';
    if (/^-?(?:\d+\.\d*|\.\d+)(?:[eE][-+]?\d+)?[fFlL]?$/.test(a)) return 'double';
    if (/^-?(?:0[xX][\da-fA-F]+|\d+)[uUlL]*$/.test(a)) return 'int';
    const v = /^[&*]?\s*([A-Za-z_]\w*)$/.exec(a);
    if (v && locals.has(v[1])) return locals.get(v[1]);
    const mk = /^(?:new\s+)?([A-Za-z_]\w*)\s*[({]/.exec(a);
    if (mk && idx.type(mk[1])) return mk[1];
    return undefined;
  };
  const paramKind = (p: string): string | undefined => {
    const t = p.replace(/=[\s\S]*$/, '');
    if (/\b(?:string|string_view|wstring|u16string|u32string)\b|\bchar\s*\*/.test(t)) return 'string';
    if (/\bchar\b/.test(t)) return 'char';
    if (/\bbool\b/.test(t)) return 'bool';
    if (/\b(?:double|float)\b/.test(t)) return 'double';
    if (/\b(?:int|long|short|unsigned|size_t|u?int\d+_t)\b/.test(t)) return 'int';
    const tn = mainTypeName(cleanType(t), idx);
    return tn && idx.type(tn) ? tn : undefined;
  };
  const NUMERIC = new Set(['int', 'double', 'char', 'bool']);
  const fits = (arg: string | undefined, param: string | undefined): number => {
    if (!arg || !param) return 0;
    if (arg === param) return 2;
    if (NUMERIC.has(arg) && NUMERIC.has(param)) return 1;
    const bases = idx.type(arg)?.bases ?? [];
    return bases.includes(param) ? 1 : -3;
  };
  /** Entre las sobrecargas `ids`, la que mejor encaja con los argumentos del paréntesis que abre en `open`. */
  const pickOverload = (ids: string[], ft: FileText, open: number, locals: Map<string, string>): string => {
    const m = ft.masked;
    if (m[open] !== '(' && m[open] !== '{') return ids[0];
    const close = matchClose(m, open);
    const args = splitTopLevel(ft.src.slice(open + 1, close)).filter((a) => a.trim());
    let best = ids[0];
    let bestScore = -Infinity;
    for (const id of ids) {
      const ps = paramsOf(id);
      if (!ps) continue;
      const required = ps.filter((p) => !p.includes('=')).length;
      const variadic = ps.some((p) => p.includes('...'));
      if (args.length < required || (args.length > ps.length && !variadic)) continue;
      let score = args.length === ps.length ? 1 : 0;
      args.forEach((a, k) => (score += fits(argKind(a, locals), ps[k] && paramKind(ps[k]))));
      if (score > bestScore) {
        best = id;
        bestScore = score;
      }
    }
    return best;
  };
  const OPS = /([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*(<<=|>>=|==|!=|<=|>=|\+=|-=|\*=|\/=|%=|<<|>>|[-+*\/%<>]|\[)(?![=+\-&|])\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)?/g;

  // --- cuerpos
  const resultType = new Map<string, string>();
  for (const { node, f } of pending) {
    const t = mainTypeName(cleanType(f.ret), idx);
    if (t && idx.type(t)) {
      resultType.set(node.name, t);
      retOf.set(node.id, t);
    }
  }
  for (const { node, f, type } of pending) {
    const raw = f.ft.masked.slice(f.bodyStart, f.bodyEnd);
    // a->b y A::b se leen como a.b (mismo largo)
    const body = raw.replace(/->/g, '. ').replace(/::/g, '. ');
    const locals = new Map<string, string>();
    for (const p of splitTopLevel(f.params)) {
      const pm = /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:=[\s\S]*)?$/.exec(p.trim());
      if (!pm) continue;
      const tt = qualifiedType(p.trim().slice(0, pm.index)) ?? qualify(mainTypeName(cleanType(p.trim().slice(0, pm.index)), idx), f.ft.file);
      if (tt && idx.type(tt)) locals.set(pm[1], tt);
    }
    addTypeMentions(idx, g.edges, node.id, cleanType(f.params + ' ' + f.ret), f.ft.file, node.line);
    const lineAt = (off: number) => g.line(f.ft, f.bodyStart + off);
    // Foo x(...); Foo x{...}; Foo* x = …; std::vector<Foo> xs;
    const declRe = /(?:^|[;{}(\n])\s*(?:const\s+|static\s+)*([A-Za-z_][\w:]*(?:\s*<[^;(){}=]*>)?)\s*[*&]*\s+([A-Za-z_]\w*)\s*(?=([=({;,)\[]))/g;
    let lm: RegExpExecArray | null;
    const declNames = new Set<number>();
    const ctorFor = (ti: TypeInfo, open: number) => {
      const all = ctorsOf.get(ti.node.id) ?? [];
      return all.length > 1 ? pickOverload(all, f.ft, open, locals) : ti.ctor!;
    };
    while ((lm = declRe.exec(raw))) {
      const tn = lm[1].replace(/\s+/g, '');
      if (/^(return|delete|new|throw|case|goto|else|auto|using|namespace)$/.test(tn)) continue;
      const t = qualifiedType(tn) ?? qualify(mainTypeName(cleanType(tn.replace(/::/g, ' ')), idx), f.ft.file);
      if (!t || !idx.type(t)) continue;
      locals.set(lm[2], t);
      declNames.add(f.bodyStart + raw.lastIndexOf(lm[2], lm.index + lm[0].length));
      const ti = idx.type(t)!;
      if (lm[3] === '(' || lm[3] === '{') {
        if (ti.ctor) g.edge(node.id, ctorFor(ti, f.bodyStart + lm.index + lm[0].length), 'call', lineAt(lm.index + lm[0].search(/[A-Za-z_]/)));
        else if (ti.node.id !== type?.node.id) g.edge(node.id, ti.node.id, 'uses', lineAt(lm.index + lm[0].search(/[A-Za-z_]/)));
      }
    }
    // auto x = Foo(...) / new Foo(...) / std::make_unique<Foo>(...) / crearFoo()
    const autoRe = /\bauto\s*[*&]*\s*([A-Za-z_]\w*)\s*=\s*(?:new\s+)?(?:std::make_(?:unique|shared)\s*<\s*)?([A-Za-z_]\w*)/g;
    while ((lm = autoRe.exec(raw))) {
      const t = idx.type(lm[2]) ? lm[2] : resultType.get(lm[2]);
      if (t) locals.set(lm[1], t);
    }
    // std::make_unique<Foo>(…) construye un Foo
    const mk = /\bmake_(?:unique|shared)\s*<\s*([A-Za-z_]\w*)\s*>\s*\(/g;
    while ((lm = mk.exec(raw))) {
      const ti = idx.type(lm[1]);
      if (ti) g.edge(node.id, ti.ctor ? ctorFor(ti, f.bodyStart + lm.index + lm[0].length - 1) : ti.node.id, ti.ctor ? 'call' : 'uses', lineAt(lm.index));
    }
    // for (auto& item : order.items)
    const forRe = /\bfor\s*\(\s*(?:const\s+)?[\w:<>]+\s*[&*]*\s*([A-Za-z_]\w*)\s*:\s*([A-Za-z_][\w.]*)/g;
    while ((lm = forRe.exec(body))) {
      const parts = lm[2].split('.');
      let t: string | undefined = parts[0] === 'this' ? type?.node.name : locals.get(parts[0]) ?? (type ? idx.fieldType(type.node.name, parts[0]) : undefined);
      for (const p of parts.slice(1)) t = t ? idx.fieldType(t, p) : undefined;
      if (t && idx.type(t)) locals.set(lm[1], t);
    }
    const exprType = (expr: string): string | undefined => {
      const parts = expr.split(/\s*\.\s*/).filter(Boolean);
      let t: string | undefined = parts[0] === 'this' ? type?.node.name : locals.get(parts[0]) ?? (type ? idx.fieldType(type.node.name, parts[0]) : undefined);
      for (const p of parts.slice(1)) t = t ? idx.fieldType(t, p) : undefined;
      return t && idx.type(t) ? t : undefined;
    };
    // auto x = repo.find(1) / this->items_.begin() / xs.front() / xs[0]: tipo de retorno del método, o el
    // elemento si es un método de contenedor/iterador/puntero inteligente sobre una colección de un tipo del proyecto
    const autoCall = /\bauto\s*[*&]*\s*([A-Za-z_]\w*)\s*=\s*([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*?)\s*(?:\.\s*([A-Za-z_]\w*)\s*\(|(\[))/g;
    while ((lm = autoCall.exec(body))) {
      if (locals.has(lm[1])) continue;
      const recv = exprType(lm[2]);
      if (!recv) continue;
      if (lm[4]) {
        const op = idx.findMethod(recv, 'operator[]');
        locals.set(lm[1], (op.length && retOf.get(op[0])) || recv);
        continue;
      }
      const m = idx.findMethod(recv, lm[3]);
      const rt = m.map((id) => retOf.get(id)).find(Boolean);
      if (rt) locals.set(lm[1], rt);
      else if (!m.length && ELEMENT_METHODS.has(lm[3])) locals.set(lm[1], recv);
    }
    // lambdas: `[&](const Order& o) { … }`; con `auto` toma el elemento de la colección del algoritmo
    // (`std::for_each(xs.begin(), xs.end(), [](auto& o) { … })`)
    const lambdaRe = /\[[^\[\]]*\]\s*\(([^()]*)\)/g;
    while ((lm = lambdaRe.exec(body))) {
      const stmt = body.slice(Math.max(body.lastIndexOf(';', lm.index), body.lastIndexOf('{', lm.index), body.lastIndexOf('}', lm.index)) + 1, lm.index);
      const coll = [...stmt.matchAll(/([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*\.\s*c?r?begin\s*\(|(?:ranges\s*\.\s*\w+|views\s*\.\s*\w+)\s*\(\s*([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)/g)].pop();
      const elem = coll ? exprType(coll[1] ?? coll[2]) : undefined;
      for (const p of splitTopLevel(lm[1])) {
        const pm = /([A-Za-z_]\w*)\s*$/.exec(p.trim());
        if (!pm) continue;
        const tdecl = p.trim().slice(0, pm.index);
        const tt = /\bauto\b/.test(tdecl) ? elem : mainTypeName(cleanType(tdecl), idx);
        if (tt && idx.type(tt)) locals.set(pm[1], tt);
      }
    }
    const ctx = { ownerId: node.id, typeName: type?.node.name, locals, selfWords: ['this'], file: f.ft.file };
    // variables (parámetros y campos) cuyo tipo es un parámetro de plantilla: `T& shape`, `T item_;`
    const tvars = new Map<string, string | undefined>();
    if (f.tparams) {
      const tpOf = (t: string) => {
        const w = cleanType(t).trim();
        return f.tparams!.has(w) ? w : undefined;
      };
      for (const tn of f.tparams.keys()) tvars.set(tn, f.tparams.get(tn));
      for (const p of splitTopLevel(f.params)) {
        const pm = /([A-Za-z_]\w*)\s*(?:=[\s\S]*)?$/.exec(p.trim());
        const tp = pm && tpOf(p.trim().slice(0, pm.index));
        if (pm && tp) tvars.set(pm[1], f.tparams.get(tp));
      }
      const decl = types.find((t) => t.info === type);
      for (const fd of decl?.fields ?? []) {
        const tp = tpOf(fd.type);
        if (tp) tvars.set(fd.name, f.tparams.get(tp));
      }
    }
    const throughTemplate = (c: { chain: string[]; name: string }): string[] | undefined => {
      const recv = c.chain[0] === 'this' ? c.chain.slice(1) : c.chain;
      if (recv.length !== 1 || !tvars.has(recv[0]) || locals.has(recv[0])) return undefined;
      const bound = tvars.get(recv[0]);
      // `template<Shape T>` con Shape del proyecto: el método de Shape (y sus implementaciones)
      if (bound && idx.type(bound)) return idx.findMethod(bound, c.name);
      // sin restricción: cualquier tipo del proyecto con ese método puede ser T
      const cands = idx.methodsNamed(c.name);
      return cands.length <= 6 ? cands : [];
    };
    for (const c of findCalls(body, f.bodyStart, { newKeyword: true })) {
      if (CONTROL.has(c.name)) continue;
      const viaT = tvars.size ? throughTemplate(c) : undefined;
      if (viaT) {
        for (const id of viaT) g.edge(node.id, id, 'call', g.line(f.ft, c.pos));
        continue;
      }
      const open = f.ft.masked.indexOf('(', c.pos);
      if (c.chain.length === 0 && locals.has(c.name)) {
        // `Foo x(...)` ya se trató como declaración; `fn(x)` con `fn` de un tipo con operator() lo llama
        if (!declNames.has(c.pos)) {
          const op = idx.findMethod(locals.get(c.name)!, 'operator()');
          if (op.length) {
            g.edge(node.id, op.length > 1 ? pickOverload(op, f.ft, open, locals) : op[0], 'call', g.line(f.ft, c.pos));
            continue;
          }
        }
        if (!idx.functions.has(c.name)) continue;
      }
      for (const r of resolveCall(idx, ctx, c)) {
        const group = r.kind === 'call' ? groupOf(r.id) : undefined;
        const id = group ? pickOverload(group, f.ft, open, locals) : r.id;
        if (id !== node.id || r.kind === 'call') g.edge(node.id, id, r.kind, g.line(f.ft, c.pos));
      }
    }
    // funciones pasadas como valor (punteros a función, callbacks, std::function): `std::sort(…, by_price)`,
    // `b.handler = on_click`, `&notify`, `&Sorter::cmp` -> se llamarán a través del puntero
    const paramNames = new Set(splitTopLevel(f.params).map((p) => /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:=[\s\S]*)?$/.exec(p.trim())?.[1] ?? ''));
    const refRe = /&\s*([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)(?!\s*[\w(.])|([A-Za-z_]\w*)(?=\s*[,);=}\]]|\s*$)/g;
    let rm: RegExpExecArray | null;
    while ((rm = refRe.exec(body))) {
      let k = rm.index - 1;
      while (k >= 0 && /\s/.test(body[k])) k--;
      const line = g.line(f.ft, f.bodyStart + rm.index);
      if (rm[1]) {
        const ti = idx.type(rm[1], f.ft.file);
        const ms = ti ? idx.findMethod(rm[1], rm[2]) : [];
        for (const id of ms.slice(0, 1)) if (id !== node.id) g.edge(node.id, id, 'call', line);
        continue;
      }
      const name = rm[3];
      if (body[k] === '.' || locals.has(name) || paramNames.has(name) || tvars.has(name)) continue;
      // tras una palabra (`int on = 0`, `Foo x;`) es una declaración, salvo `return by_price;`
      if (/\w/.test(body[k] ?? '') && !/\breturn$/.test(body.slice(Math.max(0, k - 6), k + 1))) continue;
      const fnIds = idx.functions.get(name);
      if (!fnIds?.length || macroByName.has(name)) continue;
      const target = fnIds.find((id) => idx.nodes.get(id)?.file === f.ft.file) ?? fnIds[0];
      if (target !== node.id) g.edge(node.id, target, 'call', line);
    }
    // operadores sobrecargados: `a + b`, `a == b`, `v[i]`, `out << x` con `a`/`x` de un tipo del proyecto
    const typeOfExpr = (expr: string | undefined): string | undefined => {
      if (!expr) return undefined;
      const parts = expr.split(/\s*\.\s*/);
      let t: string | undefined = parts[0] === 'this' ? type?.node.name : locals.get(parts[0]) ?? (type ? idx.fieldType(type.node.name, parts[0]) : undefined);
      for (const p of parts.slice(1)) t = t ? idx.fieldType(t, p) : undefined;
      return t && idx.type(t) ? t : undefined;
    };
    let om: RegExpExecArray | null;
    OPS.lastIndex = 0;
    while ((om = OPS.exec(body))) {
      const opName = 'operator' + (om[2] === '[' ? '[]' : om[2]);
      const lt = typeOfExpr(om[1]);
      const rt = typeOfExpr(om[3]);
      if (!lt && !rt) continue;
      const line = g.line(f.ft, f.bodyStart + om.index + om[0].indexOf(om[2], om[1].length));
      const member = lt ? idx.findMethod(lt, opName) : [];
      if (member.length) {
        for (const id of member.slice(0, 1)) if (id !== node.id) g.edge(node.id, id, 'call', line);
        continue;
      }
      // operador libre: `Money operator+(const Money&, const Money&)`, `ostream& operator<<(ostream&, const Money&)`
      const free = (idx.functions.get(opName) ?? []).filter((id) => {
        const ps = paramsOf(id) ?? [];
        const k0 = ps[0] && paramKind(ps[0]);
        const k1 = ps[1] && paramKind(ps[1]);
        return (!lt || k0 === lt || !k0) && (!rt || k1 === rt || !k1) && (k0 === lt || k1 === rt);
      });
      for (const id of free.slice(0, 1)) if (id !== node.id) g.edge(node.id, id, 'call', line);
    }
  }
  // cuerpos de las macros: llamadas a funciones (y a otras macros); los parámetros y `a##b` no cuentan
  for (const { node, d } of macroNodes) {
    const body = d.body.replace(/\w*\s*##\s*\w*/g, (s) => ' '.repeat(s.length)).replace(/->/g, '. ').replace(/::/g, '. ');
    const ctx = { ownerId: node.id, locals: new Map<string, string>(), selfWords: ['this'], file: d.ft.file };
    for (const c of findCalls(body, d.bodyStart, { newKeyword: true })) {
      if (CONTROL.has(c.name) || (c.chain.length === 0 && d.params.includes(c.name))) continue;
      for (const r of resolveCall(idx, ctx, c)) if (r.id !== node.id) g.edge(node.id, r.id, r.kind, g.line(d.ft, c.pos));
    }
  }
  for (const u of generatedUses) g.edge(u.from, u.to, 'uses', u.line);
  return g.result(files);
}

/** `static const Foo& ns::A::f(int x, Bar* b) const noexcept -> T` -> nombre (cadena), parámetros y tipo de retorno. */
function parseFuncHeader(header: string): { chain: string[]; params: string; ret: string } | undefined {
  const h = header.replace(/\s+/g, ' ');
  // primer '(' a nivel superior (ignorando <…> de plantillas)
  let depth = 0;
  let open = -1;
  // el nombre `operator<<` / `operator()` no abre plantillas ni parámetros
  const opm = /\boperator\s*(?:\(\)|[^\s(]+)/.exec(h);
  for (let i = 0; i < h.length; i++) {
    if (opm && i >= opm.index && i < opm.index + opm[0].length) continue;
    const c = h[i];
    if (c === '<') depth++;
    else if (c === '>' && h[i - 1] !== '-') depth = Math.max(0, depth - 1);
    else if (c === '=' && depth === 0 && h[i + 1] !== '=' && !/operator\s*\S?$/.test(h.slice(0, i))) return undefined;
    else if (c === '(' && depth === 0) {
      open = i;
      break;
    }
  }
  if (open < 0) return undefined;
  const before = h.slice(0, open).trimEnd();
  // `template<> void print<int>(…)`: especialización de una función plantilla (el `<int>` no es parte del nombre)
  const nm = /((?:[A-Za-z_]\w*(?:<[^()]*>)?\s*::\s*)*(?:operator\s*(?:\(\)|[^\s(]+)|~?[A-Za-z_]\w*(?:\s*<[^()]*>)?))$/.exec(before);
  if (!nm) return undefined;
  const chain = nm[1]
    .split('::')
    .map((s) => (/^\s*operator\b/.test(s) ? s.replace(/\s+/g, '') : s.replace(/<[\s\S]*$/, '').trim()));
  const name = chain[chain.length - 1];
  if (CONTROL.has(name)) return undefined;
  const ret = before.slice(0, nm.index).trim();
  // una llamada suelta (macro) sin tipo de retorno solo cuenta si es un constructor/destructor calificado
  if (!ret && chain.length === 1 && !name.startsWith('~')) {
    // en una clase, `Foo(...)` sin tipo es el constructor: lo decide el llamador comparando nombres
  }
  let d = 0;
  let close = open;
  for (; close < h.length; close++) {
    if (h[close] === '(') d++;
    else if (h[close] === ')' && --d === 0) break;
  }
  const params = h.slice(open + 1, close);
  const rest = h.slice(close + 1);
  // tras los parámetros solo pueden ir calificadores, `-> T`, `: init(…)` o `= 0`
  if (rest.trim() && !/^\s*(const|noexcept|override|final|volatile|&|&&|->|:|throw|try|requires|\[\[|=|[A-Z_]+\b)/.test(rest)) return undefined;
  const arrow = /->\s*([^{:]+)/.exec(rest);
  return { chain, params, ret: arrow && /\bauto\b/.test(ret) ? arrow[1] : ret };
}
