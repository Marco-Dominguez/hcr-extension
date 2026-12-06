/**
 * Protocol Buffers (.proto): mensajes (también anidados) y enums en el carril de datos,
 * con flechas hacia los tipos de sus campos (incluidos `repeated`, `map<K, V>` y `oneof`).
 * Cada `service` es una interfaz y cada `rpc` un método que usa su petición y su respuesta.
 */
import { FileText, GraphBuilder, fileText } from './graphBuilder';
import { blank, matchClose } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

export function maskProto(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += c + blank(src.slice(i + 1, end - 1)) + c;
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const SCALARS = new Set(['double', 'float', 'int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'bool', 'string', 'bytes']);

export function analyzeProtobuf(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('protobuf');
  /** nombre completo (Outer.Inner) y nombre corto -> nodo */
  const byName = new Map<string, CodeNode>();
  const refs: Array<{ owner: string; type: string; scope: string; line: number; pkg: string }> = [];
  /** paquete del archivo que se está leyendo (`package shop.v1;`) */
  let pkg = '';
  /** campo de un `extend` (opción personalizada) -> bloque del extend */
  const extFields = new Map<string, CodeNode>();
  const optionUses: Array<{ owner: string; name: string; line: number }> = [];

  const register = (full: string, node: CodeNode) => {
    byName.set(full, node);
    if (pkg) byName.set(`${pkg}.${full}`, node);
    const short = full.split('.').pop()!;
    if (!byName.has(short)) byName.set(short, node);
  };

  const parseBlock = (ft: FileText, from: number, to: number, scope: string, owner?: CodeNode) => {
    const m = ft.masked;
    const re = /\b(message|enum|service|oneof|extend)\s+([A-Za-z_][\w.]*)\s*\{|\brpc\s+([A-Za-z_]\w*)\s*\(\s*(?:stream\s+)?([\w.]+)\s*\)\s*returns\s*\(\s*(?:stream\s+)?([\w.]+)\s*\)\s*(\{|;)/g;
    re.lastIndex = from;
    let last = from;
    let mm: RegExpExecArray | null;
    const fieldsUntil = (end: number) => {
      // campos entre la última definición y esta: [repeated] Tipo nombre = n;  map<K, V> nombre = n;
      if (!owner) return;
      const chunk = m.slice(last, end);
      for (const om of chunk.matchAll(/\(\s*\.?([\w.]+)\s*\)\s*(?:\.\s*[\w.]+\s*)?=/g)) optionUses.push({ owner: owner.id, name: om[1], line: g.line(ft, last + (om.index ?? 0)) });
      const fre = /(?:^|[;{}\n])\s*(?:(?:repeated|optional|required)\s+)?(map\s*<\s*[\w.]+\s*,\s*([\w.]+)\s*>|([A-Za-z_][\w.]*))\s+[A-Za-z_]\w*\s*=\s*\d+/g;
      let fm: RegExpExecArray | null;
      while ((fm = fre.exec(chunk))) {
        const t = fm[2] ?? fm[3];
        if (t && !SCALARS.has(t)) refs.push({ owner: owner.id, type: t, scope, line: g.line(ft, last + fm.index), pkg });
      }
    };
    while ((mm = re.exec(m)) && mm.index < to) {
      fieldsUntil(mm.index);
      const start = mm.index;
      if (mm[3]) {
        // rpc dentro de un service
        const end = mm[6] === '{' ? matchClose(m, mm.index + mm[0].length - 1) + 1 : mm.index + mm[0].length;
        const node = g.add(ft, {
          name: mm[3],
          label: owner ? `${owner.name}.${mm[3]}` : mm[3],
          kind: 'method',
          start,
          end,
          parent: owner?.id,
          signature: ft.src.slice(start, mm.index + mm[0].length - 1).replace(/\s+/g, ' ').trim(),
        });
        for (const om of m.slice(mm.index, end).matchAll(/\(\s*\.?([\w.]+)\s*\)\s*(?:\.\s*[\w.]+\s*)?=/g)) optionUses.push({ owner: node.id, name: om[1], line: g.line(ft, mm.index + (om.index ?? 0)) });
        refs.push({ owner: node.id, type: mm[4], scope, line: node.line, pkg });
        refs.push({ owner: node.id, type: mm[5], scope, line: node.line, pkg });
        last = end;
        re.lastIndex = end;
        continue;
      }
      const open = mm.index + mm[0].length - 1;
      const close = matchClose(m, open);
      const kw = mm[1];
      if (kw === 'extend') {
        // `extend google.protobuf.FieldOptions { string rule = 50001; }` (opciones personalizadas) o
        // `extend Order { optional Note note = 100; }` (proto2): bloque propio que usa el tipo extendido;
        // sus campos son las opciones que se usan como `(rule)` / `[(rule) = …]`
        const ext = g.add(ft, { name: `extend ${mm[2]}`, kind: 'record', start, end: close + 1, signature: `extend ${mm[2]}` });
        refs.push({ owner: ext.id, type: mm[2], scope, line: ext.line, pkg });
        for (const fm of m.slice(open + 1, close).matchAll(/\b([A-Za-z_]\w*)\s*=\s*\d+/g)) {
          extFields.set(fm[1], ext);
          if (pkg) extFields.set(`${pkg}.${fm[1]}`, ext);
        }
        last = open + 1;
        parseBlock(ft, open + 1, close, scope, ext);
        last = close + 1;
        re.lastIndex = close + 1;
        continue;
      }
      if (kw === 'oneof') {
        // los campos de oneof pertenecen al mensaje actual
        last = open + 1;
        parseBlock(ft, open + 1, close, scope, owner);
        last = close + 1;
        re.lastIndex = close + 1;
        continue;
      }
      const full = scope ? `${scope}.${mm[2]}` : mm[2];
      const node = g.add(ft, {
        name: mm[2],
        label: full,
        kind: kw === 'enum' ? 'enum' : kw === 'service' ? 'interface' : 'record',
        start,
        end: close + 1,
        signature: `${kw} ${full}`,
        exported: true,
      });
      register(full, node);
      if (owner && kw !== 'service') refs.push({ owner: owner.id, type: full, scope: '', line: node.line, pkg });
      if (kw !== 'enum') {
        last = open + 1;
        parseBlock(ft, open + 1, close, kw === 'service' ? scope : full, node);
      }
      last = close + 1;
      re.lastIndex = close + 1;
    }
    fieldsUntil(to);
  };

  for (const f of files) {
    const ft = fileText(f, maskProto);
    pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(ft.masked)?.[1] ?? '';
    parseBlock(ft, 0, ft.masked.length, '');
  }

  for (const r of refs) {
    const t = r.type.replace(/^\./, '');
    // resolución por ámbito como protoc: Outer.Inner, luego dentro del paquete (y sus padres), luego el nombre
    // completo tal cual; el nombre corto solo si no está calificado con un paquete (evita que
    // `google.protobuf.Timestamp` caiga en un `Timestamp` propio)
    const pkgs: string[] = [];
    for (let p = r.pkg; p; p = p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : '') pkgs.push(p);
    const target =
      (r.scope && (byName.get(`${r.scope}.${t}`) || (r.pkg && byName.get(`${r.pkg}.${r.scope}.${t}`)))) ||
      pkgs.map((p) => byName.get(`${p}.${t}`)).find(Boolean) ||
      byName.get(t) ||
      (/^[A-Z]/.test(t) || !t.includes('.') ? byName.get(t.split('.').pop()!) : undefined);
    if (target && target.id !== r.owner) g.edge(r.owner, target.id, 'uses', r.line);
  }
  // `option (rule) = …` / `[(validate.rules).string = …]` -> el extend que declara la opción
  for (const u of optionUses) {
    const ext = extFields.get(u.name) ?? extFields.get(u.name.split('.').pop()!);
    if (ext && ext.id !== u.owner) g.edge(u.owner, ext.id, 'uses', u.line);
  }
  return g.result(files);
}
