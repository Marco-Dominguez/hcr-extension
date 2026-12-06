/**
 * Ruby: clases, módulos y métodos (`def x`, `def self.x`, `initialize`), con bloques
 * cerrados por `end`. Como en Ruby las llamadas no necesitan paréntesis, una palabra cuenta
 * como llamada cuando coincide con un método conocido:
 * - sin receptor (`total`, `self.total`): método de la propia clase o función suelta;
 * - `Clase.new` (constructor `initialize`) y `Clase.metodo` (método de clase);
 * - `@campo.metodo` y `variable.metodo` cuando se conoce el tipo (`@inv = Inventory.new`);
 * - con receptor desconocido, solo si el nombre es único en el proyecto.
 * El código suelto del archivo aparece como un bloque «▶ archivo.rb».
 */
import { FileText, GraphBuilder, fileText, linesOutside } from './graphBuilder';
import { CallSite, SymbolIndex, TypeInfo, blank, matchClose, resolveCall } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

export function maskRuby(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  const heredocs: string[] = [];
  while (i < n) {
    const c = src[i];
    if (c === '\n' && heredocs.length) {
      out += '\n';
      i++;
      while (heredocs.length && i < n) {
        const e = src.indexOf('\n', i);
        const end = e < 0 ? n : e;
        const line = src.slice(i, end);
        out += blank(line);
        i = end;
        if (line.trim() === heredocs[0]) heredocs.shift();
        if (i < n) {
          out += '\n';
          i++;
        }
      }
      continue;
    }
    if (c === '=' && src.startsWith('=begin', i) && (i === 0 || src[i - 1] === '\n')) {
      const e = src.indexOf('\n=end', i);
      const end = e < 0 ? n : e + 5;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '#' && src[i + 1] !== '{') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '<' && src[i + 1] === '<' && /^<<[~-]?(['"]?)([A-Z_]\w*)\1/.test(src.slice(i, i + 40))) {
      const m = /^<<[~-]?(['"]?)([A-Z_]\w*)\1/.exec(src.slice(i))!;
      heredocs.push(m[2]);
      out += m[0];
      i += m[0].length;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += c + blank(src.slice(i + 1, end - 1)) + c;
      i = end;
    } else if (c === '%' && /^%[wiqQ]?[([{<|!\/]/.test(src.slice(i, i + 3))) {
      const m = /^%[wiqQ]?([([{<|!\/])/.exec(src.slice(i))!;
      const open = m[1];
      const close = ({ '(': ')', '[': ']', '{': '}', '<': '>' } as Record<string, string>)[open] ?? open;
      const e = src.indexOf(close, i + m[0].length);
      const end = e < 0 ? n : e + 1;
      out += src.slice(i, i + m[0].length) + blank(src.slice(i + m[0].length, end - 1)) + close;
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

interface Block {
  kw: string;
  start: number;
  end: number;
  header: string;
}

/** Empareja `class/module/def/if/…/do` con su `end` en texto enmascarado. */
export function rubyBlocks(m: string): Block[] {
  const out: Block[] = [];
  const stack: Array<{ kw: string; start: number; header: string }> = [];
  const re = /(?<![\w.:@$])(class|module|def|if|unless|while|until|case|begin|for|do|end)(?![\w?!:])/g;
  let t: RegExpExecArray | null;
  while ((t = re.exec(m))) {
    const kw = t[1];
    const lineStart = Math.max(m.lastIndexOf('\n', t.index - 1), m.lastIndexOf(';', t.index - 1)) + 1;
    const before = m.slice(lineStart, t.index);
    const lineEnd = m.indexOf('\n', t.index) < 0 ? m.length : m.indexOf('\n', t.index);
    const header = m.slice(t.index, lineEnd);
    if (kw === 'end') {
      const b = stack.pop();
      if (b) out.push({ kw: b.kw, start: b.start, end: t.index + 3, header: b.header });
      continue;
    }
    if (kw === 'do') {
      // `while x do` / `for x in y do`: el do pertenece al bucle
      if (/^\s*(while|until|for)\b/.test(m.slice(lineStart, t.index))) continue;
      stack.push({ kw, start: t.index, header });
      continue;
    }
    if (['if', 'unless', 'while', 'until'].includes(kw) && !/(^\s*|[=(,!]\s*|\b(?:return|and|or|not)\s+|&&\s*|\|\|\s*)$/.test(before)) continue; // modificador
    if (kw === 'def' && /^def\s+[\w.?!]+[?!]?\s*(\([^)]*\))?\s*=(?!=)/.test(header)) continue; // método de una línea
    if (kw === 'class' && /^class\s*$/.test(header)) continue;
    stack.push({ kw, start: t.index, header });
  }
  return out;
}

const KEYWORDS = new Set(['if', 'unless', 'while', 'until', 'case', 'when', 'then', 'else', 'elsif', 'end', 'do', 'return', 'yield', 'self', 'super', 'nil', 'true', 'false', 'and', 'or', 'not', 'begin', 'rescue', 'ensure', 'def', 'class', 'module', 'puts', 'print', 'require', 'require_relative', 'attr_reader', 'attr_writer', 'attr_accessor', 'private', 'protected', 'public', 'raise', 'new', 'lambda', 'proc', 'loop', 'in']);

export function analyzeRuby(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('ruby');
  const idx = new SymbolIndex();
  const bodies: Array<{ node: CodeNode; ft: FileText; start: number; end: number; type?: TypeInfo; params: string }> = [];
  const modules: Array<{ node: CodeNode; ft: FileText; lines: number[] }> = [];
  const methodNames = new Set<string>();

  for (const f of files) {
    const ft = fileText(f, maskRuby);
    const blocks = rubyBlocks(ft.masked);
    const typeBlocks = blocks.filter((b) => b.kw === 'class' || b.kw === 'module');
    const infoOf = new Map<Block, TypeInfo>();
    for (const b of typeBlocks.sort((a, c) => a.start - c.start)) {
      const hm = /^(class|module)\s+([A-Z][\w:]*)(?:\s*<\s*([A-Z][\w:]*))?/.exec(b.header);
      if (!hm) continue;
      const name = hm[2].split('::').pop()!;
      const outer = typeBlocks.filter((o) => o !== b && o.start < b.start && o.end > b.end).sort((x, y) => y.start - x.start)[0];
      const outerInfo = outer ? infoOf.get(outer) : undefined;
      const node = g.add(ft, {
        name,
        label: outerInfo ? `${outerInfo.node.name}::${name}` : hm[2],
        kind: 'class',
        start: b.start,
        end: b.end,
        signature: b.header.trim(),
        exported: true,
        code: collapse(ft, b, blocks),
      });
      idx.nodes.set(node.id, node);
      const info: TypeInfo = { node, bases: hm[3] ? [hm[3].split('::').pop()!] : [], fields: new Map(), methods: new Map() };
      if (hm[3]) g.edge(node.id, `?${hm[3]}`, 'extends'); // se resuelve abajo
      // mixins: `include Loggable` / `extend Finders` / `prepend Audited` aportan sus métodos a la clase
      for (const im of ft.masked.slice(b.start, b.end).matchAll(/(?:^|\n)[ \t]*(?:include|extend|prepend)\s+([A-Z][\w:]*(?:\s*,\s*[A-Z][\w:]*)*)/g))
        for (const mod of im[1].split(',')) {
          const mn = mod.trim().split('::').pop()!;
          info.bases.push(mn);
          g.edge(node.id, `?${mn}`, 'implements');
        }
      infoOf.set(b, info);
      idx.addType(info);
    }
    const ranges: Array<[number, number]> = [];
    // métodos (también los de una línea: def x = …)
    const defs: Array<{ start: number; end: number; header: string }> = blocks.filter((b) => b.kw === 'def');
    const oneLine = /(?:^|\n)[ \t]*(def\s+[\w.?!]+[?!]?\s*(?:\([^)]*\))?\s*=(?!=)[^\n]*)/g;
    let om: RegExpExecArray | null;
    while ((om = oneLine.exec(ft.masked))) {
      const s = om.index + om[0].indexOf('def');
      defs.push({ start: s, end: s + om[1].length, header: om[1] });
    }
    for (const d of defs) {
      const dm = /^def\s+(self\.)?([\w]+[?!=]?)\s*(\(([^)]*)\)|[^\n=;]*)?/.exec(d.header);
      if (!dm) continue;
      const owner = typeBlocks.filter((b) => b.start < d.start && b.end > d.end).sort((a, c) => c.start - a.start)[0];
      const type = owner ? infoOf.get(owner) : undefined;
      const isCtor = dm[2] === 'initialize' && !!type;
      const name = isCtor ? 'constructor' : dm[2];
      const node = g.add(ft, {
        name,
        label: type ? `${type.node.name}${dm[1] ? '.' : '#'}${name}` : name,
        kind: isCtor ? 'constructor' : type ? 'method' : 'function',
        start: d.start,
        end: d.end,
        parent: type?.node.id,
        signature: d.header.trim(),
        exported: true,
      });
      idx.nodes.set(node.id, node);
      if (type) {
        if (isCtor) type.ctor = node.id;
        else type.methods.set(name, [...(type.methods.get(name) ?? []), node.id]);
      } else idx.addFunction(node);
      methodNames.add(name);
      const bodyStart = ft.masked.indexOf('\n', d.start);
      bodies.push({ node, ft, start: bodyStart < 0 || bodyStart > d.end ? d.start + dm[0].length : bodyStart, end: d.end, type, params: dm[4] ?? dm[3] ?? '' });
      if (!type) ranges.push([g.line(ft, d.start), g.line(ft, d.end)]);
    }
    // `define_method(:ship) do |x| … end` / `define_method :ship do … end`: método con nombre escrito tal cual
    for (const dm of ft.masked.matchAll(/\bdefine_method\s*\(?\s*:([A-Za-z_]\w*[?!=]?)\s*\)?\s*(do\b|\{)/g)) {
      const at = dm.index ?? 0;
      const owner = typeBlocks.filter((b) => b.start < at && b.end > at).sort((a, c) => c.start - a.start)[0];
      const type = owner ? infoOf.get(owner) : undefined;
      const open = at + dm[0].length - dm[2].length;
      const end = dm[2] === '{' ? matchClose(ft.masked, open) + 1 : (blocks.find((b) => b.kw === 'do' && b.start === open)?.end ?? at + dm[0].length);
      const name = dm[1];
      const node = g.add(ft, {
        name,
        label: type ? `${type.node.name}#${name}` : name,
        kind: type ? 'method' : 'function',
        start: at,
        end,
        parent: type?.node.id,
        signature: `define_method(:${name})`,
        exported: true,
      });
      idx.nodes.set(node.id, node);
      if (type) type.methods.set(name, [...(type.methods.get(name) ?? []), node.id]);
      else idx.addFunction(node);
      methodNames.add(name);
      bodies.push({ node, ft, start: open + dm[2].length, end, type, params: '' });
    }
    for (const b of typeBlocks) ranges.push([g.line(ft, b.start), g.line(ft, b.end)]);
    const top = linesOutside(ft.lines.length, ranges);
    const mod = g.addModule(ft, top);
    if (mod) modules.push({ node: mod, ft, lines: top });
  }
  idx.finalize();

  // tipos de parámetros y retorno documentados encima del método:
  // YARD `# @param order [Order]` / `# @return [Invoice]` y Sorbet `sig { params(order: Order).returns(Invoice) }`
  const paramTypes = new Map<string, Map<string, string>>(); // id del método -> parámetro -> tipo
  const returnOf = new Map<string, string>(); // id del método -> tipo
  const known = (t: string) => {
    const n = t.replace(/^T\.nilable\(|\)$/g, '').split('::').pop()!.trim();
    return idx.type(n) ? n : undefined;
  };
  for (const b of bodies) {
    const def = b.node.line;
    const lines: string[] = [];
    for (let l = def - 1; l >= 0 && l >= def - 30; l--) {
      const s = b.ft.lines[l].trim();
      if (s.startsWith('#') || /^sig\b/.test(s) || (lines.length && /^[a-z_]+\(|^\.|^\}|^end$|^returns/.test(s))) lines.unshift(s);
      else break;
    }
    const doc = lines.join('\n');
    if (!doc) continue;
    const pt = new Map<string, string>();
    for (const m of doc.matchAll(/@param\s+([a-z_]\w*)\s+\[([A-Z][\w:]*)/g)) if (known(m[2])) pt.set(m[1], known(m[2])!);
    for (const m of doc.matchAll(/@param\s+\[([A-Z][\w:]*)[^\]]*\]\s+([a-z_]\w*)/g)) if (known(m[1])) pt.set(m[2], known(m[1])!);
    const sig = /params\(([\s\S]*?)\)\s*(?:\.\s*returns\(([^)]*)\))?/.exec(doc);
    if (sig) for (const m of sig[1].matchAll(/([a-z_]\w*)\s*:\s*((?:T\.nilable\()?[A-Z][\w:]*)/g)) if (known(m[2])) pt.set(m[1], known(m[2])!);
    if (pt.size) paramTypes.set(b.node.id, pt);
    const ret = /@return\s+\[([A-Z][\w:]*)/.exec(doc)?.[1] ?? sig?.[2] ?? /\breturns\(\s*([A-Z][\w:]*)/.exec(doc)?.[1];
    if (ret && known(ret)) returnOf.set(b.node.id, known(ret)!);
  }
  /** tipo que devuelve `metodo` (del tipo dado o, si no, de cualquier tipo con un solo método con ese nombre) */
  const returnType = (name: string, typeName?: string) => {
    const ids = typeName ? idx.findMethod(typeName, name) : idx.methodsNamed(name);
    const ts = new Set(ids.map((id) => returnOf.get(id)).filter(Boolean));
    return ts.size === 1 ? [...ts][0] : undefined;
  };

  // campos: @x = Clase.new(...) / @x = parametro_con_tipo
  for (const b of bodies) {
    if (!b.type) continue;
    const re = /@([a-z_]\w*)\s*=\s*([A-Z]\w*)(?:::[A-Z]\w*)*\.new\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(b.ft.masked.slice(b.start, b.end)))) if (idx.type(m[2])) b.type.fields.set(m[1], m[2]);
    const pt = paramTypes.get(b.node.id);
    if (pt) for (const fm of b.ft.masked.slice(b.start, b.end).matchAll(/@([a-z_]\w*)\s*=\s*([a-z_]\w*)\s*$/gm)) if (pt.has(fm[2])) b.type.fields.set(fm[1], pt.get(fm[2])!);
  }
  const scan = (owner: CodeNode, ft: FileText, start: number, end: number, type: TypeInfo | undefined, params = '') => {
    const text = ft.masked.slice(start, end);
    const locals = new Map<string, string>(paramTypes.get(owner.id));
    // `x = buscar(…)` / `x = repo.find(…)` con `@return [Tipo]` documentado
    for (const am of text.matchAll(/(?<![\w@.])([a-z_]\w*)\s*=(?![=~>])\s*(?:(self|@?[a-z_]\w*)\s*\.\s*)?([a-z_]\w*[?!]?)\b(?!\s*=)/g)) {
      const recv = !am[2] || am[2] === 'self' ? type?.node.name : am[2].startsWith('@') ? type?.fields.get(am[2].slice(1)) : locals.get(am[2]);
      const t = am[2] && am[2] !== 'self' && !recv ? undefined : returnType(am[3], recv) ?? (!am[2] ? returnType(am[3]) : undefined);
      if (t) locals.set(am[1], t);
    }
    const assigned = new Set<string>();
    // parámetros del método y de bloques (`|line, i|`): una palabra suelta con ese nombre es la variable, no una llamada
    for (const pm of params.matchAll(/(?:^|,)\s*[*&]{0,2}([a-z_]\w*)/g)) assigned.add(pm[1]);
    for (const bm of text.matchAll(/\|([^|\n]*)\|/g)) for (const pm of bm[1].matchAll(/(?:^|,)\s*[*&(]{0,2}([a-z_]\w*)/g)) assigned.add(pm[1]);
    let lm: RegExpExecArray | null;
    const lre = /(?<![\w@.])([a-z_]\w*)\s*=(?![=~>])\s*([A-Z]\w*)?/g;
    while ((lm = lre.exec(text))) {
      assigned.add(lm[1]);
      if (lm[2] && idx.type(lm[2]) && /^\s*\.new\b/.test(text.slice(lm.index + lm[0].length))) locals.set(lm[1], lm[2]);
    }
    const ctx = { ownerId: owner.id, typeName: type?.node.name, locals, selfWords: ['self'], file: ft.file };
    const re = /(?<![\w@$:.])(@?[A-Za-z_]\w*)((?:\s*&?\.\s*[A-Za-z_]\w*[?!]?|::[A-Z]\w*)*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const head = m[1];
      const parts = m[2].split(/\s*&?\.\s*|::/).filter(Boolean);
      const after = text.slice(m.index + m[0].length);
      let site: CallSite | undefined;
      const pos = start + m.index;
      if (!parts.length) {
        if (head.startsWith('@') || /^[A-Z]/.test(head) || KEYWORDS.has(head) || assigned.has(head)) continue;
        if (!methodNames.has(head) || /^\s*(=(?![=~])|:(?!:))/.test(after)) continue;
        site = { chain: [], name: head, isNew: false, pos };
      } else {
        const name = parts[parts.length - 1];
        const chain = [head.startsWith('@') ? 'self' : head, ...(head.startsWith('@') ? [head.slice(1)] : []), ...parts.slice(0, -1)];
        if (name === 'new' && /^[A-Z]/.test(chain[chain.length - 1])) site = { chain: [], name: chain[chain.length - 1], isNew: true, pos };
        else if (methodNames.has(name)) site = { chain, name, isNew: false, pos };
        else if (methodNames.has('method_missing') && chain.length === 1) {
          // método inexistente sobre un objeto de tipo conocido que define `method_missing` -> va a method_missing
          const recv = chain[0] === 'self' ? type?.node.name : locals.get(chain[0]);
          const mm = recv && !/^(new|class|to_s|to_h|to_a|inspect|nil\?|is_a\?|respond_to\?|each|map|freeze|dup)$/.test(name) ? idx.findMethod(recv, 'method_missing') : [];
          for (const id of mm ?? []) if (id !== owner.id) g.edge(owner.id, id, 'call', g.line(ft, pos));
        }
      }
      if (!site) continue;
      for (const r of resolveCall(idx, ctx, site)) if (r.id !== owner.id || r.kind === 'call') g.edge(owner.id, r.id, r.kind, g.line(ft, pos));
    }
    // `items.sum(&:line_total)` / `method(:foo)` / `send(:foo)`: el símbolo nombra un método.
    // El enmascarado deja `:nombre` intacto; sin tipo del receptor, solo si el nombre es de un único método.
    const sym = /(?:&|\bmethod\(\s*|\b(?:public_)?send\(\s*):([a-z_]\w*[?!]?)/g;
    while ((m = sym.exec(text))) {
      if (!methodNames.has(m[1])) continue;
      const pos = start + m.index;
      const own = type ? idx.findMethod(type.node.name, m[1]) : [];
      const cands = !m[0].startsWith('&') && own.length ? own : idx.methodsNamed(m[1]);
      if (cands.length === 1 && cands[0] !== owner.id) g.edge(owner.id, cands[0], 'call', g.line(ft, pos));
    }
  };
  for (const b of bodies) scan(b.node, b.ft, b.start, b.end, b.type, b.params);
  for (const md of modules) for (const l of md.lines) scan(md.node, md.ft, md.ft.starts[l], md.ft.starts[l + 1] ?? md.ft.masked.length, undefined);

  // herencia `class A < B`: se añadió como arista provisional hacia "?B"
  const result = g.result(files);
  result.edges = result.edges.flatMap((e) => {
    if (!e.to.startsWith('?')) return [e];
    const t = idx.type(e.to.slice(1).split('::').pop());
    return t ? [{ ...e, to: t.node.id }] : [];
  });
  return result;
}

/** Código de la clase con los cuerpos de sus métodos colapsados. */
function collapse(ft: FileText, b: Block, blocks: Block[]): string {
  const defs = blocks.filter((d) => d.kw === 'def' && d.start > b.start && d.end <= b.end).sort((x, y) => x.start - y.start);
  let out = '';
  let pos = ft.src.lastIndexOf('\n', b.start - 1) + 1;
  for (const d of defs) {
    if (d.start < pos) continue;
    const hdrEnd = ft.src.indexOf('\n', d.start);
    if (hdrEnd < 0 || hdrEnd >= d.end - 3) continue;
    out += ft.src.slice(pos, hdrEnd) + ' … end';
    pos = d.end;
  }
  out += ft.src.slice(pos, b.end);
  const lines = out.split('\n');
  let min = Infinity;
  for (const l of lines) if (l.trim()) min = Math.min(min, /^[ \t]*/.exec(l)![0].length);
  return lines.map((l) => l.slice(Math.min(isFinite(min) ? min : 0, /^[ \t]*/.exec(l)![0].length))).join('\n').trimEnd();
}
