/**
 * Analizador heurístico de Python basado en indentación.
 * Detecta clases (dataclass, Enum, Protocol, TypedDict), funciones, métodos, __init__
 * y código de nivel superior; resuelve llamadas con anotaciones de tipo y asignaciones.
 */
import { CodeGraph, CodeNode, EdgeSet, NodeKind, SourceFile, oneLine } from './model';
import { SymbolIndex, TypeInfo, addTypeMentions, blank, dedentLines, findCalls, lineIndex, mainTypeName, resolveCall, splitTopLevel } from './heuristic';

export function maskPython(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '#') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
      continue;
    }
    const sm = /^([rRbBuUfF]{0,2})('''|"""|'|")/.exec(src.slice(i, i + 5));
    if (sm && (i === 0 || !/[\w]/.test(src[i - 1]) || sm[1] === '')) {
      const q = sm[2];
      let j = i + sm[0].length;
      const raw = /r/i.test(sm[1]);
      while (j < n) {
        if (!raw && src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src.startsWith(q, j)) break;
        if (q.length === 1 && src[j] === '\n') break;
        j++;
      }
      const end = Math.min(n, j + q.length);
      out += src.slice(i, i + sm[0].length) + blank(src.slice(i + sm[0].length, end - q.length)) + src.slice(end - q.length, end);
      i = end;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

interface PyDef {
  node: CodeNode;
  type?: TypeInfo;
  bodyStartLine: number;
  bodyEndLine: number;
  params: string;
}

export function analyzePython(files: SourceFile[]): CodeGraph {
  const nodes: CodeNode[] = [];
  const edges = new EdgeSet();
  const warnings: string[] = [];
  const idx = new SymbolIndex();
  /** Métodos con @property / @cached_property: `obj.total` (sin paréntesis) es una llamada. */
  const properties = new Set<string>();
  const defs: PyDef[] = [];
  const mentions: Array<{ owner: string; text: string; file: string; line: number; kind: 'uses' | 'extends' | 'implements' }> = [];
  const fileData = new Map<string, { lines: string[]; mlines: string[]; masked: string; starts: number[] }>();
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
      parseFile(f);
    } catch (e) {
      warnings.push(`Error analizando ${f.path}: ${String(e)}`);
    }
  }
  idx.finalize();

  function parseFile(f: SourceFile) {
    const src = f.text.replace(/\r\n?/g, '\n');
    const masked = maskPython(src);
    const lines = src.split('\n');
    const mlines = masked.split('\n');
    fileData.set(f.path, { lines, mlines, masked, starts: lineIndex(src) });
    const indentOf = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, '    ').length;
    const isBlank = (i: number) => !mlines[i].trim();

    /** último índice de línea del bloque que empieza tras `headerEnd` con sangría > baseIndent */
    const blockEnd = (headerEnd: number, baseIndent: number) => {
      let last = headerEnd;
      for (let j = headerEnd + 1; j < mlines.length; j++) {
        if (isBlank(j)) continue;
        if (indentOf(mlines[j]) <= baseIndent) break;
        last = j;
      }
      return last;
    };

    /** une líneas de una cabecera multilínea hasta balancear paréntesis y terminar en ':' */
    const headerEndLine = (i: number) => {
      let depth = 0;
      for (let j = i; j < mlines.length; j++) {
        for (const ch of mlines[j]) {
          if ('([{'.includes(ch)) depth++;
          else if (')]}'.includes(ch)) depth--;
        }
        if (depth <= 0 && /:\s*$/.test(mlines[j].replace(/#.*$/, ''))) return j;
        if (depth <= 0 && j > i + 30) return i;
      }
      return i;
    };

    const topLevelLines: number[] = [];

    const parseBlock = (from: number, to: number, baseIndent: number, container: TypeInfo | undefined) => {
      let i = from;
      while (i <= to) {
        if (isBlank(i)) {
          i++;
          continue;
        }
        const ind = indentOf(mlines[i]);
        if (ind !== baseIndent) {
          i++;
          continue;
        }
        const line = mlines[i].trim();
        // decoradores
        let decoStart = i;
        const decorators: string[] = [];
        while (/^@/.test(mlines[i]?.trim() ?? '')) {
          decorators.push(lines[i].trim());
          i++;
          while (i <= to && isBlank(i)) i++;
        }
        const cur = mlines[i]?.trim() ?? '';
        const cm = /^class\s+([A-Za-z_]\w*)\s*(\(([\s\S]*)\))?\s*:/.exec(joinHeader(i));
        const fm = /^(async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(cur);
        if (cm && /^class\s/.test(cur)) {
          const hEnd = headerEndLine(i);
          const end = blockEnd(hEnd, ind);
          const name = cm[1];
          const bases = cm[3] ? splitTopLevel(cm[3]).map((b) => b.trim()).filter((b) => !/=/.test(b)) : [];
          const baseNames = bases.map((b) => mainTypeName(b.replace(/['"]/g, '')) ?? b);
          let kind: NodeKind = 'class';
          if (baseNames.some((b) => /^(Enum|IntEnum|StrEnum|Flag|IntFlag)$/.test(b))) kind = 'enum';
          else if (baseNames.some((b) => /^(Protocol|ABC|TypedDict)$/.test(b))) kind = 'interface';
          else if (decorators.some((d) => /dataclass|attrs|define/.test(d))) kind = 'record';
          const id = uniqueId(`${f.path}#${container ? container.node.name + '.' : ''}${name}`);
          const node: CodeNode = {
            id,
            name,
            label: container ? `${container.node.name}.${name}` : name,
            kind,
            file: f.path,
            language: 'python',
            line: decoStart,
            endLine: end,
            code: summarizeClass(lines, mlines, decoStart, hEnd, end, ind),
            signature: oneLine(decorators.concat(lines.slice(i, hEnd + 1).map((l) => l.trim())).join(' ')),
          };
          nodes.push(node);
          idx.nodes.set(id, node);
          const info: TypeInfo = { node, bases: baseNames.filter((b) => !/^(object|Enum|IntEnum|StrEnum|Protocol|ABC|TypedDict|Generic)$/.test(b)), fields: new Map(), methods: new Map() };
          info.bases.forEach((b, k) => mentions.push({ owner: id, text: b, file: f.path, line: i, kind: k === 0 && kind !== 'interface' ? 'extends' : 'implements' }));
          idx.addType(info);
          // atributos de clase anotados:  name: Type = ...
          const bodyIndent = firstBodyIndent(hEnd, end);
          for (let j = hEnd + 1; j <= end; j++) {
            if (isBlank(j) || indentOf(mlines[j]) !== bodyIndent) continue;
            const am = /^([A-Za-z_]\w*)\s*:\s*([^=]+?)\s*(=.*)?$/.exec(lines[j].trim());
            if (am && !/^(def|class|return|if|for|while|else|elif|try|except|with)\b/.test(am[1])) {
              const t = am[2].replace(/['"]/g, '');
              info.fields.set(am[1], mainTypeName(t, idx) ?? t);
              mentions.push({ owner: id, text: t, file: f.path, line: j, kind: 'uses' });
            }
          }
          parseBlock(hEnd + 1, end, bodyIndent, info);
          i = end + 1;
        } else if (fm) {
          const hEnd = headerEndLine(i);
          const end = blockEnd(hEnd, ind);
          const name = fm[2];
          const header = lines.slice(i, hEnd + 1).join('\n');
          const pOpen = header.indexOf('(');
          const pClose = matchParen(header, pOpen);
          const params = header.slice(pOpen + 1, pClose);
          const ret = /->\s*([^:]+):\s*$/.exec(header.replace(/#.*$/gm, ''));
          const isInit = container && name === '__init__';
          const kind: NodeKind = container ? (isInit ? 'constructor' : 'method') : 'function';
          const label = container ? `${container.node.name}.${isInit ? 'constructor' : name}` : name;
          const id = uniqueId(`${f.path}#${label}`);
          const node: CodeNode = {
            id,
            name: isInit ? 'constructor' : name,
            label,
            kind,
            parent: container?.node.id,
            file: f.path,
            language: 'python',
            line: decoStart,
            endLine: end,
            code: dedentLines(lines.slice(decoStart, end + 1)),
            signature: oneLine(header.replace(/:\s*$/, '')),
            isAsync: !!fm[1],
            exported: !name.startsWith('_') || name.startsWith('__'),
          };
          nodes.push(node);
          idx.nodes.set(id, node);
          if (container && decorators.some((d) => /^@(?:\w+\.)*(?:property|cached_property|setter|getter)\b/.test(d))) properties.add(id);
          if (container) {
            edges.add(container.node.id, id, 'member');
            if (isInit) container.ctor = id;
            else {
              const list = container.methods.get(name) ?? [];
              list.push(id);
              container.methods.set(name, list);
            }
            // self.x: T = ...  /  self.x = T(...)
            for (let j = hEnd + 1; j <= end; j++) {
              const sm = /self\.([A-Za-z_]\w*)\s*(?::\s*([^=]+?))?\s*=\s*(.*)$/.exec(lines[j]);
              if (!sm) continue;
              if (sm[2]) {
                const t = sm[2].replace(/['"]/g, '');
                container.fields.set(sm[1], mainTypeName(t, idx) ?? t);
                mentions.push({ owner: container.node.id, text: t, file: f.path, line: j, kind: 'uses' });
              } else {
                const ctor = /^([A-Za-z_]\w*)\s*\(/.exec(sm[3].trim());
                if (ctor && !container.fields.has(sm[1])) container.fields.set(sm[1], ctor[1]);
                // self.x = param  -> tipo del parámetro
                const pm = /^([A-Za-z_]\w*)\s*$/.exec(sm[3].trim());
                if (pm && !container.fields.has(sm[1])) {
                  const ptype = paramTypes(params).get(pm[1]);
                  if (ptype) container.fields.set(sm[1], ptype);
                }
              }
            }
          } else idx.addFunction(node);
          mentions.push({ owner: id, text: params.replace(/['"]/g, '').replace(/=[^,]*/g, ''), file: f.path, line: i, kind: 'uses' });
          if (ret) mentions.push({ owner: id, text: ret[1].replace(/['"]/g, ''), file: f.path, line: i, kind: 'uses' });
          defs.push({ node, type: container, bodyStartLine: hEnd + 1, bodyEndLine: end, params });
          i = end + 1;
        } else {
          if (!container && !/^(import|from)\s/.test(line)) {
            // código de nivel superior (incluye if __name__ == "__main__":)
            const hEnd = /:\s*$/.test(line) ? headerEndLine(i) : i;
            const end = /:\s*$/.test(line) ? blockEnd(hEnd, ind) : i;
            for (let j = decoStart; j <= end; j++) topLevelLines.push(j);
            i = end + 1;
          } else i++;
        }
      }
    };

    const joinHeader = (i: number) => {
      const hEnd = headerEndLine(i);
      return lines.slice(i, hEnd + 1).map((l) => l.trim()).join(' ');
    };
    const firstBodyIndent = (hEnd: number, end: number) => {
      for (let j = hEnd + 1; j <= end; j++) if (!isBlank(j)) return indentOf(mlines[j]);
      return 0;
    };

    parseBlock(0, mlines.length - 1, 0, undefined);

    if (topLevelLines.length) {
      const id = uniqueId(`${f.path}#<module>`);
      const node: CodeNode = {
        id,
        name: '<module>',
        label: `▶ ${f.path.replace(/\\/g, '/').split('/').pop()}`,
        kind: 'function',
        file: f.path,
        language: 'python',
        line: topLevelLines[0],
        endLine: topLevelLines[topLevelLines.length - 1],
        code: dedentLines(topLevelLines.map((j) => lines[j])),
        signature: 'código de nivel superior',
      };
      nodes.push(node);
      idx.nodes.set(id, node);
      (node as CodeNode & { _lines?: number[] })._lines = topLevelLines;
      defs.push({ node, bodyStartLine: -1, bodyEndLine: -1, params: '' });
    }
  }

  // --- segunda pasada ----------------------------------------------------------
  for (const mt of mentions) addTypeMentions(idx, edges, mt.owner, mt.text, mt.file, mt.line, mt.kind);

  for (const d of defs) {
    const fd = fileData.get(d.node.file)!;
    const special = (d.node as CodeNode & { _lines?: number[] })._lines;
    const lineNums = special ?? range(d.bodyStartLine, d.bodyEndLine);
    delete (d.node as CodeNode & { _lines?: number[] })._lines;
    const locals = paramTypes(d.params, idx);
    for (const j of lineNums) {
      const raw = fd.lines[j];
      // x: T = ...
      const am = /^\s*([A-Za-z_]\w*)\s*:\s*([^=]+?)\s*=/.exec(raw);
      if (am) {
        const t = mainTypeName(am[2].replace(/['"]/g, ''), idx);
        if (t) locals.set(am[1], t);
        addTypeMentions(idx, edges, d.node.id, am[2].replace(/['"]/g, ''), d.node.file, j);
      }
      // x = T(...)
      const cm = /^\s*([A-Za-z_]\w*)\s*=\s*(?:await\s+)?([A-Za-z_]\w*)\s*\(/.exec(fd.mlines[j]);
      if (cm && idx.type(cm[2])) locals.set(cm[1], cm[2]);
      // for x in ...: sin tipo
    }
    const ctx = { ownerId: d.node.id, typeName: d.type?.node.name, locals, selfWords: ['self', 'cls'], file: d.node.file };
    for (const j of lineNums) {
      const ml = fd.mlines[j];
      if (/^\s*(async\s+)?def\s/.test(ml) || /^\s*class\s/.test(ml)) continue;
      for (const c of findCalls(ml, fd.starts[j], { newKeyword: false })) {
        for (const r of resolveCall(idx, ctx, c)) {
          if (r.id !== d.node.id || r.kind === 'call') edges.add(d.node.id, r.id, r.kind, j);
        }
      }
      // propiedades: self.total, order.subtotal (acceso sin paréntesis a un método @property)
      if (properties.size) {
        const pr = /(?<![\w.])((?:[A-Za-z_]\w*\.)+)([A-Za-z_]\w*)\b(?!\s*\()/g;
        let pm: RegExpExecArray | null;
        while ((pm = pr.exec(ml))) {
          const chain = pm[1].slice(0, -1).split('.');
          const site = { chain, name: pm[2], isNew: false, pos: fd.starts[j] + pm.index };
          for (const r of resolveCall(idx, ctx, site)) if (properties.has(r.id) && r.id !== d.node.id) edges.add(d.node.id, r.id, 'call', j);
        }
      }
      // funciones pasadas como argumento: map(calc_line, items)
      const argRe = /[(,]\s*([A-Za-z_]\w*)\s*(?=[,)])/g;
      let am: RegExpExecArray | null;
      while ((am = argRe.exec(ml))) {
        const fnIds = idx.functions.get(am[1]);
        if (fnIds?.length && !locals.has(am[1])) edges.add(d.node.id, fnIds[0], 'call', j);
      }
    }
  }

  // eliminar módulos sin llamadas
  const allEdges = edges.values();
  const drop = new Set(nodes.filter((n) => n.name === '<module>' && !allEdges.some((e) => e.from === n.id)).map((n) => n.id));
  return {
    nodes: nodes.filter((n) => !drop.has(n.id)),
    edges: allEdges.filter((e) => !drop.has(e.from) && !drop.has(e.to)),
    files: files.map((f) => f.path),
    warnings,
  };
}

function range(a: number, b: number): number[] {
  const out: number[] = [];
  for (let i = a; i <= b; i++) out.push(i);
  return out;
}

function matchParen(s: string, open: number): number {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return s.length;
}

function paramTypes(params: string, idx?: SymbolIndex): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of splitTopLevel(params)) {
    const m = /^\s*\**([A-Za-z_]\w*)\s*:\s*([^=]+)/.exec(p);
    if (m) {
      const t = mainTypeName(m[2].replace(/['"]/g, ''), idx);
      if (t) out.set(m[1], t);
    }
  }
  return out;
}

/** Código de la clase con los cuerpos de métodos reemplazados por `...` */
function summarizeClass(lines: string[], mlines: string[], start: number, hEnd: number, end: number, baseIndent: number): string {
  const out: string[] = lines.slice(start, hEnd + 1);
  const indentOf = (l: string) => /^[ \t]*/.exec(l)![0].replace(/\t/g, '    ').length;
  let j = hEnd + 1;
  while (j <= end) {
    const ml = mlines[j];
    const t = ml.trim();
    if (/^(async\s+)?def\s/.test(t)) {
      const ind = indentOf(ml);
      // cabecera (posible multilínea)
      let k = j;
      let depth = 0;
      for (; k <= end; k++) {
        for (const ch of mlines[k]) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
        if (depth <= 0 && /:\s*$/.test(mlines[k])) break;
      }
      out.push(...lines.slice(j, k + 1));
      let last = k;
      for (let q = k + 1; q <= end; q++) {
        if (!mlines[q].trim()) continue;
        if (indentOf(mlines[q]) <= ind) break;
        last = q;
      }
      if (last > k) out.push(' '.repeat(ind + 4) + '...');
      j = last + 1;
    } else {
      out.push(lines[j]);
      j++;
    }
  }
  void baseIndent;
  return dedentLines(out);
}
