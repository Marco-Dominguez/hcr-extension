/**
 * SQL (T-SQL, PL/pgSQL, MySQL, PL/SQL de forma aproximada).
 * - Tablas y vistas van al carril de datos; las claves foráneas (`REFERENCES`) y las tablas
 *   que lee una vista son flechas «usa».
 * - Procedimientos, funciones y triggers van al carril de flujo: `EXEC`/`CALL`/`PERFORM proc`
 *   y `funcion(...)` son llamadas; `FROM`/`JOIN`/`INTO`/`UPDATE`/`DELETE FROM`/`MERGE` marcan
 *   las tablas que usan. Un trigger usa la tabla sobre la que se define.
 * - Las sentencias sueltas del script forman el bloque «▶ archivo.sql».
 * Los nombres no distinguen mayúsculas y se resuelven con o sin esquema (`dbo.Orders` = `Orders`).
 */
import { FileText, GraphBuilder, fileText, linesOutside } from './graphBuilder';
import { blank } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

/** Comentarios `--` y `/* *\/` y literales '…' en blanco; identificadores "…", […] y `…` se conservan. */
export function maskSql(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '-' && src[i + 1] === '-') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === "'") {
      let j = i + 1;
      while (j < n) {
        if (src[j] === "'" && src[j + 1] === "'") j += 2;
        else if (src[j] === "'") break;
        else j++;
      }
      const end = Math.min(n, j + 1);
      out += "'" + blank(src.slice(i + 1, end - 1)) + (end - 1 > i ? "'" : '');
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Nombre de objeto, con esquema opcional y comillas de cualquier dialecto. */
const NAME = String.raw`(?:(?:"[^"\n]+"|\[[^\]\n]+\]|` + '`[^`\\n]+`' + String.raw`|[A-Za-z_#@][\w$#@]*)\s*\.\s*)*(?:"[^"\n]+"|\[[^\]\n]+\]|` + '`[^`\\n]+`' + String.raw`|[A-Za-z_#@][\w$#@]*)`;

const unquote = (s: string) => s.replace(/["`\[\]\s]/g, '');
const shortKey = (s: string) => unquote(s).split('.').pop()!.toLowerCase();
const fullKey = (s: string) => unquote(s).toLowerCase();

const CREATE_RE = new RegExp(
  String.raw`(?:^|\n)[ \t]*(?:CREATE|ALTER)\s+(?:OR\s+(?:REPLACE|ALTER)\s+)?(?:DEFINER\s*=\s*\S+\s+)?(?:(?:GLOBAL|LOCAL)\s+)?(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+|MATERIALIZED\s+|CONSTRAINT\s+)?(TABLE|VIEW|FUNCTION|PROCEDURE|PROC|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?(${NAME})`,
  'gi',
);

/** Inicio de la siguiente sentencia de nivel superior (CREATE/ALTER/DROP/GO al comienzo de línea). */
const NEXT_TOP_RE = /\n[ \t]*(?:CREATE|ALTER|DROP)\b|\n[ \t]*GO[ \t]*(?=\n|$)/gi;

/** Palabras que nunca son funciones definidas por el usuario aunque vayan seguidas de `(`. */
const NOT_FUNCS = new Set(
  'select from where and or not in exists values insert update delete into set join on as case when then else end if while return returns begin table view procedure function trigger cast convert coalesce isnull nullif count sum avg min max over partition row_number rank dense_rank substring trim upper lower len length concat now getdate date year month day round abs floor ceiling replace left right char varchar nvarchar int bigint decimal numeric float real text boolean bit datetime timestamp primary key foreign references unique check default index using with call exec execute perform raise declare cursor fetch open close print'.split(
    ' ',
  ),
);

interface Obj {
  node: CodeNode;
  kind: 'table' | 'view' | 'routine' | 'trigger';
  ft: FileText;
  /** cuerpo a recorrer en busca de referencias */
  bodyStart: number;
  end: number;
}

export function analyzeSql(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('sql');
  const tables = new Map<string, CodeNode>();
  const routines = new Map<string, CodeNode>();
  const objs: Obj[] = [];
  const modules: Array<{ ft: FileText; ranges: Array<[number, number]> }> = [];

  /** nombre -> rutinas con ese nombre y su número de parámetros (-1 si no se sabe) */
  const overloads = new Map<string, Array<{ node: CodeNode; n: number }>>();
  /** la sobrecarga con tantos parámetros como argumentos tiene la llamada (si no, la registrada) */
  const pickRoutine = (name: string, text: string, open: number): CodeNode | undefined => {
    const base = routines.get(fullKey(name)) ?? routines.get(shortKey(name));
    const list = overloads.get(fullKey(name)) ?? overloads.get(shortKey(name));
    if (!list || list.length < 2 || open < 0) return base;
    const n = countArgs(text, open);
    return list.find((o) => o.n === n)?.node ?? base;
  };
  const register = (map: Map<string, CodeNode>, name: string, node: CodeNode) => {
    map.set(fullKey(name), node);
    if (!map.has(shortKey(name))) map.set(shortKey(name), node);
  };

  for (const f of files) {
    const ft = fileText(f, maskSql);
    const m = ft.masked;
    const ranges: Array<[number, number]> = [];
    CREATE_RE.lastIndex = 0;
    let cm: RegExpExecArray | null;
    while ((cm = CREATE_RE.exec(m))) {
      const start = cm.index + (cm[0].startsWith('\n') ? 1 : 0);
      const kw = cm[1].toUpperCase();
      const name = cm[2];
      const headerEnd = cm.index + cm[0].length;
      const end = statementEnd(m, headerEnd, kw);
      const label = unquote(name);
      const kind: Obj['kind'] = kw === 'TABLE' ? 'table' : kw === 'VIEW' ? 'view' : kw === 'TRIGGER' ? 'trigger' : 'routine';
      const node = g.add(ft, {
        name: label.split('.').pop()!,
        label,
        kind: kind === 'table' || kind === 'view' ? 'record' : 'function',
        start,
        end,
        signature: ft.src.slice(start, Math.min(end, headerEnd + 200)).split(/\bAS\b|\bBEGIN\b|\n\s*\n/i)[0].replace(/\s+/g, ' ').trim().slice(0, 160),
        exported: true,
      });
      if (kind === 'table' || kind === 'view') register(tables, name, node);
      else if (kind === 'routine') {
        register(routines, name, node);
        // sobrecargas: mismo nombre con distinto número de parámetros
        const po = /^\s*\(/.exec(m.slice(headerEnd));
        const n = po ? countArgs(m, headerEnd + po[0].length - 1) : -1;
        for (const k of [fullKey(name), shortKey(name)]) overloads.set(k, [...(overloads.get(k) ?? []), { node, n }]);
      }
      objs.push({ node, kind, ft, bodyStart: headerEnd, end });
      ranges.push([g.line(ft, start), g.line(ft, end)]);
      CREATE_RE.lastIndex = Math.max(end, headerEnd);
    }
    // Oracle: cada PROCEDURE/FUNCTION de un `CREATE PACKAGE BODY pkg` es un bloque «pkg.rutina»
    for (const pk of m.matchAll(new RegExp(String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:NON)?EDITIONABLE\s+)?PACKAGE\s+BODY\s+(${NAME})\s+(?:AS|IS)\b`, 'gi'))) {
      const pkg = unquote(pk[1]);
      const pkgShort = pkg.split('.').pop()!;
      const from = (pk.index ?? 0) + pk[0].length;
      const endRe = new RegExp(String.raw`\bEND\s+${pkgShort.replace(/[$#]/g, '\\$&')}\s*;`, 'i');
      const em = endRe.exec(m.slice(from));
      const to = em ? from + em.index : m.length;
      const rre = /\b(PROCEDURE|FUNCTION)\s+([A-Za-z_][\w$#]*)/gi;
      rre.lastIndex = from;
      let rm: RegExpExecArray | null;
      while ((rm = rre.exec(m)) && rm.index < to) {
        const start = rm.index;
        const body = /\b(?:IS|AS)\b/i.exec(m.slice(start, to));
        const begin = body ? /\bBEGIN\b/i.exec(m.slice(start + body.index, to)) : null;
        if (!body || !begin) continue;
        // BEGIN … END [nombre]; con anidamiento
        const bre = /\b(BEGIN|CASE|END)\b(\s+(?:IF|LOOP|CASE|WHILE|FOR)\b)?/gi;
        bre.lastIndex = start + body.index + begin.index;
        let depth = 0;
        let end = to;
        let bm: RegExpExecArray | null;
        while ((bm = bre.exec(m)) && bm.index < to) {
          if (bm[2]) continue;
          if (bm[1].toUpperCase() !== 'END') depth++;
          else if (--depth === 0) {
            end = bre.lastIndex + (/^[ \t]*[\w$#]*[ \t]*;?/.exec(m.slice(bre.lastIndex))?.[0].length ?? 0);
            break;
          }
        }
        const label = `${pkgShort}.${rm[2]}`;
        const node = g.add(ft, { name: rm[2], label, kind: 'function', start, end, signature: ft.src.slice(start, start + body.index).replace(/\s+/g, ' ').trim().slice(0, 160), exported: true });
        register(routines, label, node);
        objs.push({ node, kind: 'routine', ft, bodyStart: start + rm[0].length, end });
        ranges.push([g.line(ft, start), g.line(ft, end)]);
        rre.lastIndex = end;
      }
    }
    modules.push({ ft, ranges });
  }

  /** tablas usadas que no se crean en los archivos analizados (se dibujan como «tabla externa» al final) */
  const missing: Array<{ owner: string; name: string; ft: FileText; pos: number }> = [];
  /** nombres de CTE (`WITH x AS (…)`, `, y AS (…)`): no son tablas */
  const ctes = new Set<string>();
  for (const f of files)
    for (const c of maskSql(f.text).matchAll(/(?:\bWITH(?:\s+RECURSIVE)?|,)\s*([A-Za-z_]\w*)\s*(?:\([^()]*\))?\s+AS\s*(?:NOT\s+)?(?:MATERIALIZED\s+)?\(/gi)) ctes.add(c[1].toLowerCase());
  // sinónimos (`CREATE SYNONYM s FOR db.dbo.t`) y esquema actual de cada archivo (`USE db`, `SET search_path TO a, b`,
  // `ALTER SESSION SET CURRENT_SCHEMA = x`), para resolver nombres como lo haría la base
  const synonyms = new Map<string, string>();
  const schemaAt = new Map<string, Array<{ pos: number; schemas: string[] }>>();
  for (const f of files) {
    const m = maskSql(f.text.replace(/\r\n?/g, '\n'));
    for (const s of m.matchAll(new RegExp(String.raw`\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:PUBLIC\s+)?SYNONYM\s+(${NAME})\s+FOR\s+(${NAME})`, 'gi'))) synonyms.set(fullKey(s[1]), fullKey(s[2]));
    const list: Array<{ pos: number; schemas: string[] }> = [];
    for (const s of m.matchAll(/\b(?:USE\s+([\w\[\]"`]+)|SET\s+search_path\s*(?:TO|=)\s*([^;\n]+)|SET\s+SCHEMA\s+'?(\w+)|CURRENT_SCHEMA\s*=\s*(\w+))/gi)) {
      const raw = s[1] ?? s[2] ?? s[3] ?? s[4];
      list.push({ pos: s.index ?? 0, schemas: raw.split(',').map((x) => unquote(x.replace(/'/g, '')).toLowerCase()).filter((x) => x && x !== '$user') });
    }
    schemaAt.set(f.path, list);
  }
  /** tabla por nombre: sinónimo -> nombre completo -> quitando la base/esquema de delante -> esquemas actuales -> corto */
  const findTable = (name: string, ft: FileText, pos: number): CodeNode | undefined => {
    let key = fullKey(name);
    key = synonyms.get(key) ?? synonyms.get(shortKey(name)) ?? key;
    const segs = key.split('.');
    // calificado: exacto y luego quitando segmentos de delante (`db.dbo.t` -> `dbo.t`)
    for (let i = 0; i < segs.length - 1; i++) {
      const t = tables.get(segs.slice(i).join('.'));
      if (t) return t;
    }
    const last = segs[segs.length - 1];
    if (segs.length === 1) {
      // sin calificar: primero en los esquemas activos en esa posición del archivo
      const ctx = (schemaAt.get(ft.file) ?? []).filter((s) => s.pos < pos).pop();
      for (const sc of ctx?.schemas ?? []) {
        const q = tables.get(`${sc}.${last}`);
        if (q) return q;
      }
    }
    return tables.get(last);
  };
  const tableRef = (owner: string, text: string, offset: number, ft: FileText) => {
    const re = new RegExp(String.raw`\b(?:FROM|JOIN|INTO|UPDATE|MERGE\s+INTO|MERGE|TRUNCATE\s+TABLE|REFERENCES|DELETE\s+FROM|DELETE)\s+(?:ONLY\s+)?(${NAME})`, 'gi');
    let tm: RegExpExecArray | null;
    while ((tm = re.exec(text))) {
      const t = findTable(tm[1], ft, offset + tm.index);
      if (t && t.id !== owner) g.edge(owner, t.id, 'uses', g.line(ft, offset + tm.index));
      if (!t) missing.push({ owner, name: tm[1], ft, pos: offset + tm.index + tm[0].length - tm[1].length });
      // FROM a, b, c
      if (/^FROM$/i.test(tm[0].split(/\s/)[0])) {
        const list = /^(?:\s*(?:AS\s+)?\w+)?(?:\s*,\s*([^\s,()]+)(?:\s+(?:AS\s+)?\w+)?)*/i.exec(text.slice(tm.index + tm[0].length));
        if (list) {
          for (const extra of list[0].split(',').slice(1)) {
            const nm = extra.trim().split(/\s+/)[0];
            const t2 = nm && findTable(nm, ft, offset + tm.index);
            if (t2 && t2.id !== owner) g.edge(owner, t2.id, 'uses', g.line(ft, offset + tm.index));
          }
        }
      }
    }
  };

  const routineCalls = (owner: string, text: string, offset: number, ft: FileText) => {
    const exec = new RegExp(String.raw`\b(?:EXEC(?:UTE)?|CALL|PERFORM)\s+(?:(?:FUNCTION|PROCEDURE)\s+)?(?:@\w+\s*=\s*)?(${NAME})`, 'gi');
    let em: RegExpExecArray | null;
    /** fin del nombre de cada EXEC/CALL, para no contar `CALL p(...)` dos veces */
    const seen = new Set<number>();
    while ((em = exec.exec(text))) {
      seen.add(em.index + em[0].length);
      const po = /^\s*\(/.exec(text.slice(em.index + em[0].length));
      const r = pickRoutine(em[1], text, po ? em.index + em[0].length + po[0].length - 1 : -1);
      if (r && r.id !== owner) g.edge(owner, r.id, 'call', g.line(ft, offset + em.index));
    }
    const fn = new RegExp(String.raw`(${NAME})\s*\(`, 'g');
    let fm: RegExpExecArray | null;
    while ((fm = fn.exec(text))) {
      const key = shortKey(fm[1]);
      if (NOT_FUNCS.has(key) || seen.has(fm.index + fm[1].length)) continue;
      const r = pickRoutine(fm[1], text, fm.index + fm[0].length - 1);
      if (r && r.id !== owner) g.edge(owner, r.id, 'call', g.line(ft, offset + fm.index));
    }
  };

  /**
   * SQL dinámico: el texto de los strings literales que se ejecutan (`EXEC('…')`, `EXEC sp_executesql N'…'`,
   * `EXECUTE '…'` / `EXECUTE format('…', …)`, `PREPARE s FROM '…'`) se lee como SQL. Las partes que se arman con
   * variables (`'… FROM ' + @tabla`) no se pueden resolver.
   */
  const dynamicSql = (owner: string, ft: FileText, from: number, to: number, routinesToo: boolean) => {
    const m = ft.masked.slice(from, to);
    const re = /\b(?:EXEC(?:UTE)?\s*\(\s*|(?:EXEC(?:UTE)?\s+)?sp_executesql\s+|EXECUTE\s+(?:IMMEDIATE\s+)?(?:format\s*\(\s*)?|PREPARE\s+\w+\s+FROM\s+)(?=N?')/gi;
    for (const dm of m.matchAll(re)) {
      // literales seguidos, unidos con + o ||, hasta que la expresión termina
      let p = from + (dm.index ?? 0) + dm[0].length;
      for (;;) {
        if (ft.src[p] === 'N' || ft.src[p] === 'n') p++;
        if (ft.src[p] !== "'") break;
        let q = p + 1;
        while (q < to && !(ft.src[q] === "'" && ft.src[q + 1] !== "'")) q += ft.src[q] === "'" ? 2 : 1;
        const lit = ft.src.slice(p + 1, q).replace(/''/g, "' ");
        tableRef(owner, lit, p + 1, ft);
        if (routinesToo) routineCalls(owner, lit, p + 1, ft);
        const next = /^\s*(?:\+|\|\|)\s*(?:@?\w+\s*(?:\+|\|\|)\s*)?/.exec(ft.src.slice(q + 1, to));
        if (!next) break;
        p = q + 1 + next[0].length;
      }
    }
  };

  for (const o of objs) {
    if (o.kind !== 'table') dynamicSql(o.node.id, o.ft, o.bodyStart, o.end, true);
    const text = o.ft.masked.slice(o.bodyStart, o.end);
    if (o.kind === 'trigger') {
      // CREATE TRIGGER t {BEFORE|AFTER|INSTEAD OF} … ON tabla
      const on = new RegExp(String.raw`\bON\s+(${NAME})`, 'i').exec(text);
      const t = on && findTable(on[1], o.ft, o.bodyStart + on.index);
      if (t) g.edge(o.node.id, t.id, 'uses', g.line(o.ft, o.bodyStart + on!.index));
    }
    tableRef(o.node.id, text, o.bodyStart, o.ft);
    if (o.kind !== 'table') routineCalls(o.node.id, text, o.bodyStart, o.ft);
  }

  for (const { ft, ranges } of modules) {
    const lines = linesOutside(ft.lines.length, ranges);
    const mod = g.addModule(ft, lines);
    if (!mod) continue;
    for (const l of lines) {
      const text = ft.masked.slice(ft.starts[l], ft.starts[l] + ft.lines[l].length);
      routineCalls(mod.id, text, ft.starts[l], ft);
      tableRef(mod.id, text, ft.starts[l], ft);
    }
  }
  // tablas externas: usadas pero no creadas aquí (otra base, otro repositorio, migraciones de un ORM…)
  const external = new Map<string, CodeNode>();
  for (const ms of missing) {
    const key = fullKey(ms.name);
    const short = shortKey(ms.name);
    if (ctes.has(short) || /^[@#:]/.test(short) || routines.has(key) || routines.has(short)) continue;
    if (/^(dual|inserted|deleted|new|old|excluded|unnest|generate_series|lateral|values|select|set|only)$/.test(short)) continue;
    if (/^(sys|information_schema|pg_catalog|mysql|performance_schema)\./.test(key)) continue;
    let node = external.get(key) ?? external.get(short);
    if (!node) {
      const label = unquote(ms.name);
      node = g.add(ms.ft, { name: label.split('.').pop()!, label, kind: 'record', start: ms.pos, end: ms.pos + ms.name.length, signature: `tabla externa ${label} (no se crea en los archivos analizados)`, exported: false, code: `-- tabla externa: ${label}` });
      external.set(key, node);
    }
    g.edge(ms.owner, node.id, 'uses', g.line(ms.ft, ms.pos));
  }
  return g.result(files);
}

/** Fin de la sentencia CREATE que empieza en `from` (posición tras el nombre). */
function statementEnd(m: string, from: number, kw: string): number {
  NEXT_TOP_RE.lastIndex = from;
  const nt = NEXT_TOP_RE.exec(m);
  const limit = nt ? nt.index : m.length;
  if (kw === 'TABLE' || kw === 'VIEW') return firstSemicolon(m, from, limit);
  // PL/pgSQL: cuerpo entre $$ … $$ (o $tag$ … $tag$)
  const dollar = /\bAS\s+(\$(?:[A-Za-z_]\w*)?\$)/i.exec(m.slice(from, limit));
  if (dollar) {
    const open = from + dollar.index + dollar[0].length;
    const close = m.indexOf(dollar[1], open);
    if (close > 0) return firstSemicolon(m, close + dollar[1].length, m.length);
  }
  // BEGIN … END con anidamiento (CASE … END también cierra; END IF/LOOP/WHILE no abren ni cierran nada)
  const re = /\b(BEGIN|CASE|END)\b(\s+(?:IF|LOOP|WHILE|REPEAT|FOR)\b)?/gi;
  re.lastIndex = from;
  let depth = 0;
  let mm: RegExpExecArray | null;
  while ((mm = re.exec(m)) && mm.index < limit) {
    const w = mm[1].toUpperCase();
    if (mm[2]) continue;
    if (w === 'BEGIN') {
      // BEGIN TRAN / BEGIN TRANSACTION / BEGIN TRY no cuentan como bloque en T-SQL (TRY sí tiene END TRY)
      if (/^\s*(TRAN|TRANSACTION)\b/i.test(m.slice(re.lastIndex, re.lastIndex + 14))) continue;
      depth++;
    } else if (w === 'CASE') depth++;
    else if (depth > 0) {
      depth--;
      if (depth === 0) {
        const after = /^[ \t]*(?:TRY|CATCH)?[ \t]*\$?\w*;?/i.exec(m.slice(re.lastIndex));
        return re.lastIndex + (after ? after[0].length : 0);
      }
    }
  }
  // sin BEGIN ni $$: hasta el GO si lo hay; si no, hasta el primer ';'
  return nt && /^\s*GO/i.test(nt[0]) ? trimEnd(m, from, limit) : firstSemicolon(m, from, limit);
}

/** Número de argumentos/parámetros entre el `(` de `open` y su cierre (comas de primer nivel). */
function countArgs(m: string, open: number): number {
  let depth = 0;
  let n = 0;
  let any = false;
  for (let i = open; i < m.length; i++) {
    const c = m[i];
    if (c === '(') depth++;
    else if (c === ')') {
      if (--depth === 0) return any ? n + 1 : 0;
    } else if (depth === 1) {
      if (c === ',') n++;
      else if (!/\s/.test(c)) any = true;
    }
  }
  return any ? n + 1 : 0;
}

function firstSemicolon(m: string, from: number, limit: number): number {
  let depth = 0;
  for (let i = from; i < limit; i++) {
    const c = m[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ';' && depth <= 0) return i + 1;
  }
  return trimEnd(m, from, limit);
}

function trimEnd(m: string, from: number, limit: number): number {
  let e = limit;
  while (e > from && /\s/.test(m[e - 1])) e--;
  return e;
}
