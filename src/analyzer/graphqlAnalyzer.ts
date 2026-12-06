/**
 * GraphQL: tipos del esquema (`type`, `interface`, `input`, `enum`, `union`) en el carril
 * de datos, con flechas hacia los tipos de sus campos y argumentos, `implements` y los
 * miembros de las uniones. `extend type X` se une al tipo original.
 *
 * Las operaciones (`query`, `mutation`, `subscription`) y los fragmentos van al carril de
 * flujo: recorren su selección con los tipos del esquema y apuntan a cada tipo que tocan;
 * `...Fragmento` es una llamada al fragmento.
 */
import { FileText, GraphBuilder, fileText } from './graphBuilder';
import { blank, matchClose } from './heuristic';
import { CodeGraph, CodeNode, NodeKind, SourceFile } from './model';

export function maskGraphql(src: string): string {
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
    } else if (src.startsWith('"""', i)) {
      const e = src.indexOf('"""', i + 3);
      const end = e < 0 ? n : e + 3;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== '"' && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += '"' + blank(src.slice(i + 1, end - 1)) + '"';
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const BUILTIN = new Set(['String', 'Int', 'Float', 'Boolean', 'ID']);

interface SchemaType {
  node: CodeNode;
  /** campo -> tipo con nombre (sin `!` ni `[]`) */
  fields: Map<string, string>;
  ft: FileText;
}

export function analyzeGraphql(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('graphql');
  const types = new Map<string, SchemaType>();
  const refs: Array<{ owner: string; type: string; line: number; kind: 'uses' | 'implements' }> = [];
  const ops: Array<{ node: CodeNode; ft: FileText; root?: string; open: number; close: number }> = [];
  const fragments = new Map<string, CodeNode>();

  const named = (t: string) => /[A-Za-z_]\w*/.exec(t)?.[0];

  /** Directivas declaradas (`directive @auth(requires: Role) on FIELD_DEFINITION`) y dónde se usan. */
  const directives = new Map<string, CodeNode>();
  const directiveUses: Array<{ ft: FileText; pos: number; name: string; type: string }> = [];
  /** unión o interfaz -> tipos concretos posibles (miembros de la unión / tipos que la implementan) */
  const possible = new Map<string, string[]>();

  for (const f of files) {
    const ft = fileText(f, maskGraphql);
    const m = ft.masked;
    for (const d of m.matchAll(/(^|\n)([ \t]*)directive\s+@([A-Za-z_]\w*)[^\n]*/g)) {
      const start = (d.index ?? 0) + d[1].length + d[2].length;
      let end = (d.index ?? 0) + d[0].length;
      const paren = m.indexOf('(', start);
      if (paren >= 0 && paren < end) end = Math.max(end, m.indexOf('\n', matchClose(m, paren)) < 0 ? m.length : m.indexOf('\n', matchClose(m, paren)));
      if (directives.has(d[3])) continue;
      const node = g.add(ft, { name: `@${d[3]}`, kind: 'type', start, end, signature: ft.src.slice(start, end).replace(/\s+/g, ' ').trim() });
      directives.set(d[3], node);
      // tipos de sus argumentos
      const args = paren >= 0 && paren < end ? m.slice(paren + 1, matchClose(m, paren)) : '';
      for (const a of args.matchAll(/:\s*\[?\s*([A-Za-z_]\w*)/g)) refs.push({ owner: node.id, type: a[1], line: g.line(ft, start), kind: 'uses' });
    }
    const re = /(^|\n)[ \t]*(?:(extend)\s+)?(type|interface|input|enum|union|scalar|schema|query|mutation|subscription|fragment)\b([^{=\n]*)(=|\{)?/g;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(m))) {
      const start = mm.index + mm[1].length + (mm[0].slice(mm[1].length).length - mm[0].slice(mm[1].length).trimStart().length);
      const kw = mm[3];
      const head = mm[4].trim();
      const name = named(head.replace(/^on\b/, '')) ?? '';
      let end = mm.index + mm[0].length;
      let open = -1;
      let close = -1;
      if (mm[5] === '{') {
        open = end - 1;
        close = matchClose(m, open);
        end = close + 1;
      } else if (mm[5] === '=') {
        // union U = A | B (puede seguir en varias líneas que empiezan con |)
        const tail = /^[^\n]*(?:\n\s*\|[^\n]*)*/.exec(m.slice(end))![0];
        end += tail.length;
      }
      const line = g.line(ft, start);
      const isOp = kw === 'query' || kw === 'mutation' || kw === 'subscription' || kw === 'fragment';
      for (const d of m.slice(start, end).matchAll(/@([A-Za-z_]\w*)/g)) directiveUses.push({ ft, pos: start + (d.index ?? 0), name: d[1], type: isOp ? '' : name });

      if (kw === 'query' || kw === 'mutation' || kw === 'subscription' || kw === 'fragment') {
        if (open < 0) {
          re.lastIndex = end;
          continue;
        }
        const label = kw === 'fragment' ? `fragment ${name}` : `${kw} ${name || '(anónima)'}`;
        const node = g.add(ft, { name: name || kw, label, kind: 'function', start, end, signature: ft.src.slice(start, open).trim() });
        const root = kw === 'fragment' ? /\bon\s+([A-Za-z_]\w*)/.exec(head)?.[1] : kw === 'query' ? 'Query' : kw === 'mutation' ? 'Mutation' : 'Subscription';
        ops.push({ node, ft, root, open, close });
        if (kw === 'fragment') fragments.set(name, node);
        re.lastIndex = end;
        continue;
      }
      if (kw === 'scalar' && name && !types.has(name)) {
        // escalar personalizado: bloque propio en el carril de datos
        const node = g.add(ft, { name, kind: 'type', start, end: start + mm[0].trim().length, signature: `scalar ${name}` });
        types.set(name, { node, fields: new Map(), ft });
      }
      if (kw === 'schema' || kw === 'scalar' || !name) {
        re.lastIndex = end;
        continue;
      }

      let t = types.get(name);
      if (!t) {
        const kind: NodeKind = kw === 'interface' ? 'interface' : kw === 'enum' ? 'enum' : kw === 'input' ? 'record' : kw === 'union' ? 'type' : 'class';
        const node = g.add(ft, { name, kind, start, end, signature: `${kw} ${name}` });
        t = { node, fields: new Map(), ft };
        types.set(name, t);
      } else if (mm[2]) {
        // extend type: se añade el código al bloque original
        t.node.code += '\n\n' + g.code(ft, start, end);
      }
      const impl = /\bimplements\s+([^{]*)/.exec(head);
      if (impl)
        for (const i of impl[1].split(/[&,\s]+/).filter(Boolean)) {
          refs.push({ owner: t.node.id, type: i, line, kind: 'implements' });
          possible.set(i, [...(possible.get(i) ?? []), name]);
        }
      if (mm[5] === '=') {
        for (const u of m.slice(mm.index + mm[0].length, end).split('|')) {
          const un = named(u);
          if (un) refs.push({ owner: t.node.id, type: un, line, kind: 'uses' });
          if (un) possible.set(name, [...(possible.get(name) ?? []), un]);
        }
      }
      if (open >= 0 && kw !== 'enum') {
        // campos: nombre(args): Tipo
        const body = m.slice(open + 1, close);
        const fre = /([A-Za-z_]\w*)\s*(\(([^)]*)\))?\s*:\s*([\[\]!\w\s]+?)(?=\s*(?:@|[A-Za-z_]\w*\s*[(:]|$|\n))/g;
        let fm: RegExpExecArray | null;
        while ((fm = fre.exec(body))) {
          const ftype = named(fm[4]);
          if (!ftype) continue;
          t.fields.set(fm[1], ftype);
          const fl = g.line(ft, open + 1 + fm.index);
          refs.push({ owner: t.node.id, type: ftype, line: fl, kind: 'uses' });
          for (const a of (fm[3] ?? '').matchAll(/:\s*\[?\s*([A-Za-z_]\w*)/g)) refs.push({ owner: t.node.id, type: a[1], line: fl, kind: 'uses' });
        }
      }
      re.lastIndex = end;
    }
  }

  for (const r of refs) {
    const target = types.get(r.type);
    if (target && !BUILTIN.has(r.type)) g.edge(r.owner, target.node.id, r.kind, r.line);
  }
  // `@auth` en un tipo, campo u operación -> usa la directiva
  for (const u of directiveUses) {
    const d = directives.get(u.name);
    const owner = types.get(u.type)?.node ?? ops.find((o) => o.ft === u.ft && o.node.line <= g.line(u.ft, u.pos) && g.line(u.ft, u.pos) <= o.node.endLine)?.node;
    if (d && owner && owner.id !== d.id) g.edge(owner.id, d.id, 'uses', g.line(u.ft, u.pos));
  }

  // Operaciones: recorrer la selección con los tipos del esquema
  for (const op of ops) {
    const m = op.ft.masked;
    const walk = (open: number, close: number, typeName: string | undefined) => {
      let i = open + 1;
      while (i < close) {
        const rest = m.slice(i, close);
        const spread = /^\s*\.\.\.\s*(?:on\s+([A-Za-z_]\w*)|([A-Za-z_]\w*))?/.exec(rest);
        if (spread && rest.trimStart().startsWith('...')) {
          i += spread[0].length;
          if (spread[2]) {
            const frag = fragments.get(spread[2]);
            if (frag) g.edge(op.node.id, frag.id, 'call', g.line(op.ft, i));
          } else if (spread[1]) {
            const t = types.get(spread[1]);
            if (t) g.edge(op.node.id, t.node.id, 'uses', g.line(op.ft, i));
            const b = m.indexOf('{', i);
            if (b >= 0 && b < close) {
              const e = matchClose(m, b);
              walk(b, e, spread[1]);
              i = e + 1;
            }
          }
          continue;
        }
        const fm = /^\s*(?:[A-Za-z_]\w*\s*:\s*)?([A-Za-z_]\w*)/.exec(rest);
        if (!fm) {
          i++;
          continue;
        }
        const fieldPos = i + fm[0].length;
        i = fieldPos;
        const fieldType = typeName ? types.get(typeName)?.fields.get(fm[1]) : undefined;
        if (fieldType && types.has(fieldType)) g.edge(op.node.id, types.get(fieldType)!.node.id, 'uses', g.line(op.ft, fieldPos));
        // argumentos y directivas
        let j = i;
        while (j < close && /\s/.test(m[j])) j++;
        if (m[j] === '(') {
          j = matchClose(m, j) + 1;
          while (j < close && /\s/.test(m[j])) j++;
        }
        while (m[j] === '@') {
          const d = /^@\w+\s*/.exec(m.slice(j));
          j += d ? d[0].length : 1;
          if (m[j] === '(') j = matchClose(m, j) + 1;
          while (j < close && /\s/.test(m[j])) j++;
        }
        if (m[j] === '{') {
          const e = matchClose(m, j);
          // unión/interfaz sin `... on Tipo`: puede ser cualquiera de sus tipos concretos (se marcan todos)
          if (fieldType && possible.has(fieldType) && !/\.\.\.\s*on\b/.test(m.slice(j, e)))
            for (const c of possible.get(fieldType)!) {
              const ct = types.get(c);
              if (ct) g.edge(op.node.id, ct.node.id, 'uses', g.line(op.ft, fieldPos));
            }
          walk(j, e, fieldType);
          i = e + 1;
        } else i = j;
      }
    };
    if (op.root && types.has(op.root)) g.edge(op.node.id, types.get(op.root)!.node.id, 'uses', op.node.line);
    walk(op.open, op.close, op.root);
  }
  return g.result(files);
}
