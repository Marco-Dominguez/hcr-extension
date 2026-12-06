/**
 * Analizador heurístico de Go. Detecta `type X struct/interface`, otros tipos con nombre,
 * funciones y métodos con receptor (`func (s *Service) Run()`), y resuelve llamadas con
 * los tipos de receptores, parámetros, campos y variables locales (`x := NewX()`,
 * `x := &Order{}`, `var x T`). Las interfaces se implementan de forma implícita: un tipo
 * implementa una interfaz si tiene todos sus métodos.
 */
import { CodeGraph, CodeNode, EdgeSet, SourceFile, oneLine } from './model';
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

/** Enmascara comentarios, strings ("", ``) y runas (''). */
export function maskGo(src: string): string {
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
    } else if (c === '`') {
      const e = src.indexOf('`', i + 1);
      const end = e < 0 ? n : e + 1;
      out += '`' + blank(src.slice(i + 1, end - 1)) + '`';
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += c + blank(src.slice(i + 1, end - 1)) + (end > i + 1 ? c : '');
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

interface FuncDecl {
  node: CodeNode;
  recvName?: string;
  recvType?: string;
  params: string;
  results: string;
  bodyStart: number;
  bodyEnd: number;
  file: string;
}

interface FileData {
  file: string;
  src: string;
  masked: string;
  starts: number[];
}

const GO_BUILTIN_TYPES = new Set(
  'any bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr comparable'.split(' '),
);

/** Parámetros de Go (`a, b int, s *Store`) -> nombre -> texto del tipo. */
function goParams(params: string): Array<{ name: string; type: string }> {
  const parts = splitTopLevel(params).map((p) => p.trim()).filter(Boolean);
  const out: Array<{ name: string; type: string }> = [];
  let carry = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const m = /^([A-Za-z_]\w*)\s+(.+)$/.exec(parts[i]);
    if (m) {
      carry = m[2];
      out.unshift({ name: m[1], type: m[2] });
    } else if (/^[A-Za-z_]\w*$/.test(parts[i]) && carry) {
      out.unshift({ name: parts[i], type: carry });
    }
  }
  return out;
}

export function analyzeGo(files: SourceFile[]): CodeGraph {
  const nodes: CodeNode[] = [];
  const edges = new EdgeSet();
  const warnings: string[] = [];
  const idx = new SymbolIndex();
  const funcs: FuncDecl[] = [];
  const mentions: Array<{ owner: string; text: string; file: string; line: number }> = [];
  /** métodos declarados en interfaces: nombre de interfaz -> métodos */
  const ifaceMethods = new Map<string, string[]>();
  const ids = new Set<string>();
  const uniqueId = (base: string) => {
    let id = base;
    let i = 2;
    while (ids.has(id)) id = `${base}~${i++}`;
    ids.add(id);
    return id;
  };
  const fileData = new Map<string, FileData>();

  const code = (fd: FileData, start: number, end: number) => {
    const ls = fd.src.lastIndexOf('\n', start - 1) + 1;
    return dedentLines(fd.src.slice(ls, end).split('\n'));
  };

  for (const f of files) {
    try {
      const src = f.text.replace(/\r\n?/g, '\n');
      const fd: FileData = { file: f.path, src, masked: maskGo(src), starts: lineIndex(src) };
      fileData.set(f.path, fd);
      parseFile(fd);
    } catch (e) {
      warnings.push(`Error analizando ${f.path}: ${String(e)}`);
    }
  }

  function parseFile(fd: FileData) {
    const m = fd.masked;
    let pos = 0;
    const re = /(^|\n)[ \t]*(func|type)\b/g;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(m))) {
      const kwPos = mm.index + mm[0].length - mm[2].length;
      if (kwPos < pos) continue;
      if (mm[2] === 'func') pos = parseFunc(fd, kwPos);
      else pos = parseTypeDecl(fd, kwPos);
      re.lastIndex = Math.max(re.lastIndex, pos);
    }
  }

  function parseFunc(fd: FileData, start: number): number {
    const m = fd.masked;
    let i = start + 4;
    const skipWs = () => {
      while (i < m.length && /\s/.test(m[i])) i++;
    };
    skipWs();
    let recvName: string | undefined;
    let recvType: string | undefined;
    if (m[i] === '(') {
      const close = matchClose(m, i);
      const recv = m.slice(i + 1, close).trim();
      const rm = /^(?:([A-Za-z_]\w*)\s+)?\*?\s*([A-Za-z_]\w*)/.exec(recv);
      if (rm) {
        recvName = rm[1];
        recvType = rm[2];
      }
      i = close + 1;
      skipWs();
    }
    const nm = /^[A-Za-z_]\w*/.exec(m.slice(i));
    if (!nm) return i;
    const name = nm[0];
    i += name.length;
    skipWs();
    if (m[i] === '[') {
      i = matchClose(m, i) + 1; // parámetros de tipo
      skipWs();
    }
    if (m[i] !== '(') return i;
    const pClose = matchClose(m, i);
    const params = m.slice(i + 1, pClose);
    // resultado hasta '{' a nivel superior (o fin de línea: declaración sin cuerpo)
    let j = pClose + 1;
    let depth = 0;
    while (j < m.length) {
      const c = m[j];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (depth === 0 && (c === '{' || c === '\n')) break;
      j++;
    }
    if (m[j] !== '{') return j;
    const results = m.slice(pClose + 1, j).trim();
    const bodyEnd = matchClose(m, j);
    const label = recvType ? `${recvType}.${name}` : name;
    const node: CodeNode = {
      id: uniqueId(`${fd.file}#${label}`),
      name,
      label,
      kind: recvType ? 'method' : 'function',
      file: fd.file,
      language: 'go',
      line: posToLine(fd.starts, start),
      endLine: posToLine(fd.starts, bodyEnd),
      code: code(fd, start, bodyEnd + 1),
      signature: oneLine(fd.src.slice(start, j)),
      exported: /^[A-Z]/.test(name),
    };
    nodes.push(node);
    idx.nodes.set(node.id, node);
    funcs.push({ node, recvName, recvType, params, results, bodyStart: j + 1, bodyEnd, file: fd.file });
    mentions.push({ owner: node.id, text: params + ' ' + results, file: fd.file, line: node.line });
    return bodyEnd + 1;
  }

  function parseTypeDecl(fd: FileData, start: number): number {
    const m = fd.masked;
    let i = start + 4;
    while (i < m.length && /\s/.test(m[i])) i++;
    if (m[i] === '(') {
      // type ( A struct {...}; B int )
      const close = matchClose(m, i);
      let k = i + 1;
      while (k < close) {
        while (k < close && /\s/.test(m[k])) k++;
        if (k >= close) break;
        k = parseTypeSpec(fd, k, k, close);
      }
      return close + 1;
    }
    return parseTypeSpec(fd, i, start, m.length);
  }

  /** `Name [T any] struct {...}` | `Name interface {...}` | `Name = Other` | `Name Other` */
  function parseTypeSpec(fd: FileData, i: number, declStart: number, limit: number): number {
    const m = fd.masked;
    const hm = /^([A-Za-z_]\w*)\s*(\[[^\]]*\])?\s*(=\s*)?/.exec(m.slice(i, limit));
    if (!hm) {
      const nl = m.indexOf('\n', i);
      return nl < 0 || nl > limit ? limit : nl + 1;
    }
    const name = hm[1];
    let k = i + hm[0].length;
    const rest = m.slice(k, limit);
    const sm = /^(struct|interface)\s*\{/.exec(rest);
    let end: number;
    let bodyOpen = -1;
    if (sm) {
      bodyOpen = k + sm[0].length - 1;
      end = matchClose(m, bodyOpen);
    } else {
      const nl = m.indexOf('\n', k);
      end = (nl < 0 || nl > limit ? limit : nl) - 1;
    }
    const kind = sm?.[1] === 'struct' ? 'struct' : sm?.[1] === 'interface' ? 'interface' : 'type';
    const node: CodeNode = {
      id: uniqueId(`${fd.file}#${name}`),
      name,
      label: name,
      kind,
      file: fd.file,
      language: 'go',
      line: posToLine(fd.starts, declStart),
      endLine: posToLine(fd.starts, end),
      code: code(fd, declStart, end + 1),
      signature: oneLine(`type ${name} ${sm ? sm[1] : rest.split('\n')[0].trim()}`),
      exported: /^[A-Z]/.test(name),
    };
    nodes.push(node);
    idx.nodes.set(node.id, node);
    const info: TypeInfo = { node, bases: [], fields: new Map(), methods: new Map() };
    idx.addType(info);
    if (bodyOpen >= 0) {
      const body = m.slice(bodyOpen + 1, end);
      const bodyLine0 = posToLine(fd.starts, bodyOpen + 1);
      const lines = body.split(/\n|;/);
      let lineNo = bodyLine0;
      const methods: string[] = [];
      for (const raw of body.split('\n')) {
        for (const part of raw.split(';')) {
          const l = part.replace(/`[^`]*`/g, '').trim();
          if (!l) continue;
          if (kind === 'interface') {
            const mm = /^([A-Za-z_]\w*)\s*\(/.exec(l);
            if (mm) {
              methods.push(mm[1]);
              mentions.push({ owner: node.id, text: l.slice(mm[0].length - 1), file: fd.file, line: lineNo });
            } else {
              const emb = mainTypeName(l);
              if (emb) info.bases.push(emb);
            }
          } else {
            const fm = /^([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+(.+)$/.exec(l);
            if (fm) {
              for (const fname of fm[1].split(/\s*,\s*/)) info.fields.set(fname, fm[2]);
              mentions.push({ owner: node.id, text: fm[2], file: fd.file, line: lineNo });
            } else {
              // campo embebido: Base o *Base
              const emb = mainTypeName(l.replace(/^\*/, ''));
              if (emb) {
                info.bases.push(emb);
                info.fields.set(emb, emb);
                mentions.push({ owner: node.id, text: emb, file: fd.file, line: lineNo });
              }
            }
          }
        }
        lineNo++;
      }
      void lines;
      if (kind === 'interface') ifaceMethods.set(name, methods);
    } else {
      mentions.push({ owner: node.id, text: rest.split('\n')[0], file: fd.file, line: node.line });
    }
    return end + 1;
  }

  // Paquetes propios: `package orders` de cada archivo e imports (alias -> nombre del paquete)
  const pkgOf = new Map<string, string>();
  const importsOf = new Map<string, Map<string, string>>();
  for (const fd of fileData.values()) {
    pkgOf.set(fd.file, /^\s*package\s+(\w+)/m.exec(fd.src)?.[1] ?? '');
    const imp = new Map<string, string>();
    const specs: string[] = [];
    for (const m of fd.src.matchAll(/^\s*import\s+(?:\(([\s\S]*?)\)|([\w.]+\s+)?"[^"]+")/gm)) specs.push(...(m[1] ? m[1].split('\n') : [m[0].replace(/^\s*import\s+/, '')]));
    for (const spec of specs) {
      const sm = /^\s*([\w.]+\s+)?"([^"]+)"/.exec(spec);
      if (!sm) continue;
      const last = sm[2].split('/').pop()!.replace(/^go-|\.v\d+$/g, '');
      const alias = sm[1]?.trim();
      if (alias !== '_' && alias !== '.') imp.set(alias ?? last, last);
    }
    importsOf.set(fd.file, imp);
  }
  /** `paquete.Funcion` -> ids (solo funciones sin receptor de los archivos analizados) */
  const pkgFuncs = new Map<string, string[]>();

  // Métodos: asignarlos a su tipo receptor (puede estar en otro archivo)
  for (const fn of funcs) {
    if (!fn.recvType) {
      idx.addFunction(fn.node);
      const k = `${pkgOf.get(fn.file)}.${fn.node.name}`;
      pkgFuncs.set(k, [...(pkgFuncs.get(k) ?? []), fn.node.id]);
      continue;
    }
    const t = idx.type(fn.recvType, fn.file);
    if (!t) {
      idx.addFunction(fn.node);
      continue;
    }
    fn.node.parent = t.node.id;
    edges.add(t.node.id, fn.node.id, 'member');
    const list = t.methods.get(fn.node.name) ?? [];
    list.push(fn.node.id);
    t.methods.set(fn.node.name, list);
  }
  idx.finalize();

  // Interfaces implícitas: un tipo implementa la interfaz si tiene todos sus métodos
  for (const [iface, methods] of ifaceMethods) {
    if (!methods.length) continue;
    const it = idx.type(iface);
    if (!it) continue;
    for (const list of idx.types.values())
      for (const t of list) {
        if (t.node.kind === 'interface' || t === it) continue;
        if (methods.every((mn) => t.methods.has(mn))) {
          const arr = idx.implementors.get(iface) ?? [];
          if (!arr.includes(t.node.name)) arr.push(t.node.name);
          idx.implementors.set(iface, arr);
          edges.add(t.node.id, it.node.id, 'implements', t.node.line);
        }
      }
  }

  for (const mt of mentions) addTypeMentions(idx, edges, mt.owner, mt.text, mt.file, mt.line);

  // Tipo de resultado de cada función (para `x := NewInventory()`)
  const resultType = new Map<string, string>();
  for (const fn of funcs) {
    const first = splitTopLevel(fn.results.replace(/^\(|\)$/g, ''))[0];
    const t = first ? mainTypeName(first.trim().replace(/^[A-Za-z_]\w*\s+(?=\S)/, ''), idx) : undefined;
    if (t && idx.type(t)) resultType.set(fn.node.id, t);
  }

  for (const fn of funcs) {
    const fd = fileData.get(fn.file)!;
    // genéricos: `Map[int, string](…)` / `&Stack[int]{}` -> se borran los argumentos de tipo (mismo largo)
    const body = fd.masked
      .slice(fn.bodyStart, fn.bodyEnd)
      .replace(/\b([A-Za-z_]\w*)(\[[\w\s,*.\[\]]*?\])(?=\s*([({]))/g, (m, name: string, args: string, next: string) => {
        // `handlers[i](x)` / `xs[0](…)` es un índice, no un genérico
        const one = /^\[\s*([a-z_]\w*|\d+)\s*\]$/.exec(args);
        const isIndex = next === '(' && !!one && !GO_BUILTIN_TYPES.has(one[1]);
        return isIndex ? m : name + ' '.repeat(args.length);
      });
    const locals = new Map<string, string>();
    if (fn.recvName && fn.recvType) locals.set(fn.recvName, fn.recvType);
    for (const p of goParams(fn.params)) {
      const t = mainTypeName(p.type, idx);
      if (t) locals.set(p.name, t);
    }
    const lineOf = (off: number) => posToLine(fd.starts, fn.bodyStart + off);
    // x := &T{...} | x := T{...} | x := NewT(...) | var x T | var x = ...
    const short = /([A-Za-z_]\w*)(?:\s*,\s*[A-Za-z_]\w*)*\s*:=\s*&?\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)?)\s*([{(])/g;
    let lm: RegExpExecArray | null;
    while ((lm = short.exec(body))) {
      const callee = lm[2];
      if (lm[3] === '{' && idx.type(callee)) locals.set(lm[1], callee);
      else if (lm[3] === '(') {
        const f = idx.functions.get(callee.includes('.') ? callee.split('.')[1] : callee);
        const t = f?.length ? resultType.get(f[0]) : undefined;
        if (t) locals.set(lm[1], t);
        else if (idx.type(callee)) locals.set(lm[1], callee);
      }
    }
    const vre = /\bvar\s+([A-Za-z_]\w*)\s+([*\[\]\w.]+)/g;
    while ((lm = vre.exec(body))) {
      const t = mainTypeName(lm[2], idx);
      if (t) locals.set(lm[1], t);
    }
    // literales compuestos: T{...} o &T{...} -> usa T
    const lit = /(?:^|[^\w.])&?([A-Z]\w*)\s*\{/g;
    while ((lm = lit.exec(body))) {
      const t = idx.type(lm[1], fn.file);
      if (t && t.node.id !== fn.node.id) edges.add(fn.node.id, t.node.id, 'uses', lineOf(lm.index));
    }
    const ctx = { ownerId: fn.node.id, typeName: fn.recvType, locals, selfWords: fn.recvName ? [fn.recvName] : [], file: fn.file };
    for (const c of findCalls(body, fn.bodyStart, { newKeyword: false })) {
      // en Go una llamada sin receptor nunca es un método del tipo
      const ctxCall = c.chain.length === 0 ? { ...ctx, typeName: undefined } : ctx;
      // `orders.NewService()`: función de otro paquete propio importado
      const pkg = c.chain.length === 1 && !locals.has(c.chain[0]) ? importsOf.get(fn.file)?.get(c.chain[0]) : undefined;
      if (pkg !== undefined) {
        for (const id of pkgFuncs.get(`${pkg}.${c.name}`) ?? []) if (id !== fn.node.id) edges.add(fn.node.id, id, 'call', posToLine(fd.starts, c.pos));
        continue;
      }
      // `go f()` / `defer f()`: se marca la flecha (goroutine o diferida)
      const prefix = /\b(go|defer)\s+$/.exec(fd.masked.slice(Math.max(0, c.pos - 8), c.pos));
      for (const r of resolveCall(idx, ctxCall, c)) {
        if (r.id !== fn.node.id || r.kind === 'call') {
          edges.add(fn.node.id, r.id, r.kind, posToLine(fd.starts, c.pos));
          if (prefix && r.kind === 'call') edges.mark(fn.node.id, r.id, 'call', prefix[1] as 'go' | 'defer');
        }
      }
    }
  }

  return { nodes, edges: edges.values(), files: files.map((f) => f.path), warnings };
}
