/**
 * Analizador heurístico de C#. No compila: enmascara comentarios/strings y recorre
 * bloques por llaves para detectar namespaces, tipos, métodos, constructores,
 * propiedades y campos. Luego resuelve llamadas usando tipos de campos, parámetros y locales.
 */
import { CodeGraph, CodeNode, EdgeSet, NodeKind, SourceFile, oneLine } from './model';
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

const TYPE_RE = /(?:^|\s)(class|interface|struct|enum|record(?:\s+class|\s+struct)?)\s+([A-Za-z_]\w*)\s*(<[^>]*>)?\s*(\(([\s\S]*?)\))?\s*(?::\s*([\s\S]*?))?\s*(\bwhere\b[\s\S]*)?$/;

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
  const nodes: CodeNode[] = [];
  const edges = new EdgeSet();
  const warnings: string[] = [];
  const idx = new SymbolIndex();
  const pending: PendingMember[] = [];
  /** menciones de tipos a resolver al final (cuando ya se conocen todos los tipos) */
  const mentions: Array<{ owner: string; text: string; file: string; line: number; kind: 'uses' | 'extends' | 'implements' }> = [];
  const ids = new Set<string>();

  const uniqueId = (base: string) => {
    let id = base;
    let i = 2;
    while (ids.has(id)) id = `${base}~${i++}`;
    ids.add(id);
    return id;
  };

  for (const f of files) {
    try {
      const masked = maskCSharp(f.text.replace(/\r\n?/g, '\n'));
      const src = f.text.replace(/\r\n?/g, '\n');
      parseScope({ file: f.path, src, masked, starts: lineIndex(src) }, 0, masked.length, undefined);
    } catch (e) {
      warnings.push(`Error analizando ${f.path}: ${String(e)}`);
    }
  }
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
      // quitar atributos [Foo(...)]
      let hdrOffset = 0;
      const attr = /^\s*(\[[^\]]*\]\s*)+/.exec(rawHeader);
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
      language: 'csharp',
      line,
      endLine,
      code: summarize(fc, hStart, (close ?? endPos) + 1),
      signature: oneLine(header.replace(/\s*:\s*[\s\S]*$/, '').replace(/\([\s\S]*\)/, '(…)')),
      exported: /\bpublic\b/.test(header),
    };
    nodes.push(node);
    idx.nodes.set(id, node);
    const info: TypeInfo = { node, bases: [], fields: new Map(), methods: new Map() };
    const baseList = tm[6] ? splitTopLevel(tm[6]) : [];
    baseList.forEach((b, i) => {
      const bn = mainTypeName(b);
      if (!bn) return;
      info.bases.push(bn);
      const isIface = /^I[A-Z]/.test(bn) || kind === 'interface';
      mentions.push({ owner: id, text: bn, file: fc.file, line, kind: isIface || i > 0 ? (kind === 'interface' ? 'extends' : 'implements') : 'extends' });
    });
    // record primary constructor: record Order(int Id, List<OrderItem> Items)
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

  function summarize(fc: FileCtx, start: number, end: number): string {
    // Colapsa cuerpos de métodos a { … } para la tarjeta de la clase
    const m = fc.masked;
    let out = '';
    let pos = fc.src.lastIndexOf('\n', start - 1) + 1;
    const open = m.indexOf('{', start);
    if (open < 0 || open > end) return code(fc, start, end);
    // Recorremos miembros de primer nivel
    let i = open + 1;
    out += fc.src.slice(pos, i);
    pos = i;
    const close = matchClose(m, open);
    while (i < close) {
      const st = nextStatement(m, i, close);
      if (st.delim === '{') {
        const c = matchClose(m, st.at);
        const hdr = m.slice(i, st.at);
        const multi = fc.src.slice(st.at, c).includes('\n');
        if (multi && /\)\s*(:\s*(base|this)\s*\([\s\S]*\))?\s*(where[\s\S]*)?$/.test(hdr.trim()) && !TYPE_RE.test(hdr.trim())) {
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

  function handleBlock(fc: FileCtx, header: string, hStart: number, open: number, close: number, container: TypeInfo | undefined) {
    if (/^(\w+\s+)*namespace\s+[\w.]+$/.test(header) || /^namespace\b/.test(header)) {
      parseScope(fc, open + 1, close, undefined);
      return;
    }
    if (TYPE_RE.test(header) && !/^[^(]*\([^)]*\)\s*$/.test(header.split(/\b(class|interface|struct|enum|record)\b/)[0])) {
      handleType(fc, header, hStart, close, open, close, container);
      return;
    }
    if (!container) {
      // Top-level statements (C# 9+): bloque suelto, lo ignoramos
      return;
    }
    const parenIdx = topLevelParen(header);
    if (parenIdx >= 0) {
      handleMethod(fc, header, hStart, parenIdx, open + 1, close, close, container);
    } else {
      // propiedad con accesores
      handleProperty(fc, header, hStart, container, open, close);
    }
  }

  function handleSemicolon(fc: FileCtx, header: string, hStart: number, at: number, container: TypeInfo | undefined) {
    if (!header) return;
    if (/^(global\s+)?using\b/.test(header) || /^namespace\b/.test(header)) return;
    if (TYPE_RE.test(header) && !/=/.test(header.split(/\b(class|interface|struct|enum|record)\b/)[0])) {
      handleType(fc, header, hStart, at, undefined, undefined, container);
      return;
    }
    if (!container) return;
    if (/\b(delegate|event)\b/.test(header)) return;
    const arrow = topLevelArrow(header);
    const parenIdx = topLevelParen(header);
    if (parenIdx >= 0 && (arrow < 0 || parenIdx < arrow) && !/=/.test(header.slice(0, parenIdx).replace(/=>/g, ''))) {
      if (arrow >= 0) {
        // método con cuerpo de expresión
        handleMethod(fc, header.slice(0, arrow), hStart, parenIdx, hStart + arrow + 2, at, at, container);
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
    } else if (container.node.kind === 'enum') {
      // miembros de enum: nada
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

  function handleMethod(fc: FileCtx, header: string, hStart: number, parenIdx: number, bodyStart: number, bodyEnd: number, endPos: number, container: TypeInfo) {
    const before = header.slice(0, parenIdx);
    const nm = /(~?)([A-Za-z_]\w*)\s*(<[^()]*>)?\s*$/.exec(before);
    if (!nm) return;
    if (/\boperator\b/.test(before)) return;
    const name = nm[2];
    const isCtor = name === container.node.name && !nm[1];
    if (nm[1]) return; // destructor
    const closeParen = matchClose(header, parenIdx);
    const params = header.slice(parenIdx + 1, closeParen);
    const returnType = stripModifiers(before.slice(0, nm.index));
    const label = `${container.node.name}.${isCtor ? 'constructor' : name}`;
    const id = uniqueId(`${fc.file}#${label}`);
    const node: CodeNode = {
      id,
      name: isCtor ? 'constructor' : name,
      label,
      kind: isCtor ? 'constructor' : 'method',
      parent: container.node.id,
      file: fc.file,
      language: 'csharp',
      line: posToLine(fc.starts, hStart),
      endLine: posToLine(fc.starts, endPos),
      code: code(fc, hStart, endPos + 1),
      signature: oneLine(fc.src.slice(hStart, hStart + closeParen + 1)),
      exported: /\bpublic\b/.test(before),
      isAsync: /\basync\b/.test(before),
    };
    nodes.push(node);
    idx.nodes.set(id, node);
    edges.add(container.node.id, id, 'member');
    if (isCtor) container.ctor = id;
    else {
      const list = container.methods.get(name) ?? [];
      list.push(id);
      container.methods.set(name, list);
    }
    if (returnType) mentions.push({ owner: id, text: returnType, file: fc.file, line: node.line, kind: 'uses' });
    mentions.push({ owner: id, text: params, file: fc.file, line: node.line, kind: 'uses' });
    // : base(...) / : this(...)
    const after = header.slice(closeParen + 1);
    const chained = /:\s*(base|this)\s*\(/.exec(after);
    pending.push({ owner: node, type: container, bodyStart, bodyEnd, params, file: fc.file });
    if (chained) (node as CodeNode & { _chain?: string })._chain = chained[1];
  }

  // --- Segunda pasada: resolver menciones de tipos y llamadas --------------------
  for (const mt of mentions) addTypeMentions(idx, edges, mt.owner, mt.text, mt.file, mt.line, mt.kind);

  const fileText = new Map(files.map((f) => [f.path, f.text.replace(/\r\n?/g, '\n')]));
  const maskedByFile = new Map<string, { masked: string; starts: number[] }>();
  for (const [p, t] of fileText) maskedByFile.set(p, { masked: maskCSharp(t), starts: lineIndex(t) });

  for (const pm of pending) {
    const { masked, starts } = maskedByFile.get(pm.file)!;
    const body = masked.slice(pm.bodyStart, pm.bodyEnd);
    const locals = new Map<string, string>();
    // parámetros
    for (const p of splitTopLevel(pm.params)) {
      const mm = /([\s\S]*?)\s+([A-Za-z_]\w*)\s*(=[\s\S]*)?$/.exec(p.trim().replace(/^\[[^\]]*\]\s*/, ''));
      if (mm) {
        const t = mainTypeName(stripModifiers(mm[1]), idx);
        if (t) locals.set(mm[2], t);
      }
    }
    // locales: "Tipo x =", "var x = new Tipo(", "foreach (var x in ...)" (desconocido)
    const localRe = /\b([A-Z_a-z][\w.]*(?:<[^<>;()]*>)?\??)\s+([A-Za-z_]\w*)\s*(=|;|\bin\b)/g;
    let lm: RegExpExecArray | null;
    while ((lm = localRe.exec(body))) {
      const t = lm[1];
      if (t === 'var') {
        const rest = body.slice(lm.index + lm[0].length, lm.index + lm[0].length + 120);
        const nm = /^\s*(?:await\s+)?new\s+([A-Za-z_]\w*)/.exec(rest);
        if (nm) locals.set(lm[2], nm[1]);
        else {
          const sm = /^\s*(?:await\s+)?([A-Za-z_]\w*)\s*\(/.exec(rest);
          if (sm && idx.type(sm[1])) locals.set(lm[2], sm[1]);
        }
      } else if (!['return', 'new', 'await', 'else', 'case', 'throw', 'is', 'as', 'out', 'ref'].includes(t)) {
        const mt = mainTypeName(t, idx);
        if (mt) locals.set(lm[2], mt);
      }
      // los locales también pueden referenciar tipos
      addTypeMentions(idx, edges, pm.owner.id, t, pm.file, posToLine(starts, pm.bodyStart + lm.index));
    }
    // casts / genéricos / typeof dentro del cuerpo: menciones de tipos en "new X", "X." estáticos se resuelven como llamadas
    const ctx = { ownerId: pm.owner.id, typeName: pm.type?.node.name, locals, selfWords: ['this'], file: pm.file };
    for (const c of findCalls(body, pm.bodyStart, { newKeyword: true })) {
      for (const r of resolveCall(idx, ctx, c)) {
        if (r.id !== pm.owner.id || r.kind === 'call') edges.add(pm.owner.id, r.id, r.kind, posToLine(starts, c.pos));
      }
    }
    // constructor encadenado : base(...) / : this(...)
    const chain = (pm.owner as CodeNode & { _chain?: string })._chain;
    if (chain && pm.type) {
      const target = chain === 'this' ? pm.type : idx.type(pm.type.bases[0]);
      if (target?.ctor && target.ctor !== pm.owner.id) edges.add(pm.owner.id, target.ctor, 'call', pm.owner.line);
      delete (pm.owner as CodeNode & { _chain?: string })._chain;
    }
  }

  return { nodes, edges: edges.values(), files: files.map((f) => f.path), warnings };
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

const MODIFIERS = /\b(public|private|protected|internal|static|readonly|const|virtual|override|abstract|sealed|async|extern|unsafe|volatile|new|partial|required|file|fixed)\b/g;

function stripModifiers(s: string): string {
  return s.replace(MODIFIERS, ' ').replace(/\s+/g, ' ').trim();
}
