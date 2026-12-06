/**
 * PowerShell: funciones y filtros (`function Get-Order { … }`), clases (PowerShell 5+)
 * con propiedades, constructores y métodos, y enums.
 *
 * Llamadas:
 * - a funciones: el nombre aparece como comando (sin distinguir mayúsculas), p. ej. en
 *   `Get-Order -Id 1 | Save-Order`;
 * - a clases: `[Tipo]::new()` (constructor), `[Tipo]::Metodo()` (estático),
 *   `$this.Metodo()` y `$variable.Metodo()` cuando se conoce el tipo de la variable.
 * El código suelto del script aparece como un bloque «▶ archivo.ps1».
 */
import { FileText, GraphBuilder, fileText, linesOutside } from './graphBuilder';
import { SymbolIndex, TypeInfo, addTypeMentions, blank, findCalls, mainTypeName, matchClose, resolveCall, splitTopLevel } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

export function maskPowerShell(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '<' && src[i + 1] === '#') {
      const e = src.indexOf('#>', i + 2);
      const end = e < 0 ? n : e + 2;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '#') {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '@' && (src[i + 1] === '"' || src[i + 1] === "'") && src[i + 2] === '\n') {
      const q = src[i + 1];
      const e = src.indexOf(`\n${q}@`, i + 2);
      const end = e < 0 ? n : e + 3;
      out += '@' + q + blank(src.slice(i + 2, end - 2)) + q + '@';
      i = end;
    } else if (c === "'") {
      let j = i + 1;
      while (j < n && !(src[j] === "'" && src[j + 1] !== "'")) j += src[j] === "'" ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += "'" + blank(src.slice(i + 1, end - 1)) + "'";
      i = end;
    } else if (c === '"') {
      out += '"';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '`') {
          out += '  ';
          i += 2;
        } else if (src[i] === '$' && src[i + 1] === '(') {
          const close = matchClose(src, i + 1);
          out += src.slice(i, close + 1);
          i = close + 1;
        } else {
          out += src[i] === '\n' ? '\n' : ' ';
          i++;
        }
      }
      if (i < n) {
        out += '"';
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * Normaliza un cuerpo para el resolutor genérico sin mover posiciones:
 * `[Tipo]::new(` -> `new Tipo   (`, `[Tipo]::M(` -> ` Tipo  .M(`, `$this.M(` -> ` this.M(`.
 */
function normalizeBody(s: string): string {
  return s
    .replace(/\[([A-Za-z_][\w.]*)\]::new\s*\(/gi, (m, t: string) => `new ${t}`.padEnd(m.length - 1, ' ') + '(')
    .replace(/\[([A-Za-z_][\w.]*)\]::/g, (m, t: string) => ` ${t} `.padEnd(m.length - 1, ' ') + '.')
    .replace(/\$/g, ' ');
}

const POWERSHELL_COMMAND_PREFIX = /(?:^|[;|({=]|\$\(|&|\.\s|\b(?:return|if|elseif|else|foreach|while|throw)\b[^\n]*?[({]\s*)\s*$/i;

function commandCallsPs(text: string, name: string): number[] {
  const esc = name.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const re = new RegExp(`(?<![\\w$.\\-:\\[])${esc}(?![\\w\\-:])`, 'gi');
  const out: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
    if (POWERSHELL_COMMAND_PREFIX.test(text.slice(lineStart, m.index))) out.push(m.index);
  }
  return out;
}

interface Body {
  owner: CodeNode;
  ft: FileText;
  start: number;
  end: number;
  type?: TypeInfo;
  params: string;
}

export function analyzePowerShell(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('powershell');
  const idx = new SymbolIndex();
  const bodies: Body[] = [];
  const funcs = new Map<string, CodeNode>(); // nombre en minúsculas -> función
  const allFuncs = new Map<string, CodeNode[]>(); // todas las definiciones de cada nombre
  const modules: Array<{ node: CodeNode; ft: FileText; lines: number[] }> = [];
  const mentions: Array<{ owner: string; text: string; file: string; line: number }> = [];

  for (const f of files) {
    const ft = fileText(f, maskPowerShell);
    const m = ft.masked;
    const ranges: Array<[number, number]> = [];
    const re = /(^|\n)[ \t]*(?:(function|filter|workflow)[ \t]+([\w:.\-]+)[ \t]*(\([^)]*\))?|(class|enum)[ \t]+([A-Za-z_]\w*)[ \t]*(?::[ \t]*([^{]+))?)\s*\{/gi;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(m))) {
      const start = mm.index + mm[1].length + (mm[0].slice(mm[1].length).length - mm[0].slice(mm[1].length).trimStart().length);
      const open = mm.index + mm[0].length - 1;
      const close = matchClose(m, open);
      if (mm[2]) {
        const name = mm[3].replace(/^(script|global|local|private):/i, '');
        const node = g.add(ft, { name, kind: 'function', start, end: close + 1, signature: `${mm[2].toLowerCase()} ${name}`, exported: true });
        funcs.set(name.toLowerCase(), node);
        allFuncs.set(name.toLowerCase(), [...(allFuncs.get(name.toLowerCase()) ?? []), node]);
        idx.nodes.set(node.id, node);
        idx.addFunction(node);
        const param = /^\s*(?:\[[^\]]*\]\s*)*param\s*\(/i.exec(m.slice(open + 1, close));
        let params = mm[4] ? mm[4].slice(1, -1) : '';
        if (param) {
          const ps = open + 1 + param[0].length - 1;
          params = m.slice(ps + 1, matchClose(m, ps));
        }
        bodies.push({ owner: node, ft, start: open + 1, end: close, params });
        mentions.push({ owner: node.id, text: typesIn(params), file: ft.file, line: node.line });
      } else {
        const isEnum = mm[5].toLowerCase() === 'enum';
        const name = mm[6];
        const node = g.add(ft, { name, kind: isEnum ? 'enum' : 'class', start, end: close + 1, signature: `${mm[5].toLowerCase()} ${name}`, code: g.code(ft, start, close + 1) });
        idx.nodes.set(node.id, node);
        const info: TypeInfo = { node, bases: [], fields: new Map(), methods: new Map() };
        for (const b of splitTopLevel(mm[7] ?? '')) {
          const bn = mainTypeName(b);
          if (bn) info.bases.push(bn);
        }
        idx.addType(info);
        if (!isEnum) parseClass(ft, info, open + 1, close);
      }
      ranges.push([g.line(ft, start), g.line(ft, close)]);
      re.lastIndex = close + 1;
    }
    const top = linesOutside(ft.lines.length, ranges);
    const mod = g.addModule(ft, top);
    if (mod) modules.push({ node: mod, ft, lines: top });
  }

  function typesIn(params: string): string {
    return (params.match(/\[[A-Za-z_][\w.]*(?:\[\])?\]/g) ?? []).join(' ');
  }

  function parseClass(ft: FileText, info: TypeInfo, start: number, end: number) {
    const m = ft.masked;
    let pos = start;
    while (pos < end) {
      const rest = m.slice(pos, end);
      const lead = rest.length - rest.trimStart().length;
      pos += lead;
      if (pos >= end) break;
      const head = m.slice(pos, end);
      // propiedad: [hidden] [static] [Tipo] $Nombre [= …]
      const pm = /^((?:(?:hidden|static)\s+)*)((?:\[[^\]]+\]\s*)*)\$([A-Za-z_]\w*)[^\n]*/i.exec(head);
      if (pm) {
        const t = (pm[2].match(/\[([^\]]+)\]/g) ?? []).map((x) => x.slice(1, -1)).filter((x) => !/^(ValidateNotNull|Parameter|hidden)/i.test(x)).pop();
        if (t) {
          info.fields.set(pm[3], mainTypeName(t) ?? t);
          mentions.push({ owner: info.node.id, text: t, file: ft.file, line: g.line(ft, pos) });
        }
        pos += pm[0].length;
        continue;
      }
      // método o constructor: [static] [Tipo] Nombre(params) { … }
      const mm = /^((?:(?:hidden|static)\s+)*)(\[[^\]]+\]\s*)?([A-Za-z_]\w*)\s*\(/i.exec(head);
      if (mm) {
        const parenOpen = pos + mm[0].length - 1;
        const parenClose = matchClose(m, parenOpen);
        const brace = m.indexOf('{', parenClose);
        if (brace < 0 || brace > end) break;
        const close = matchClose(m, brace);
        const isCtor = mm[3].toLowerCase() === info.node.name.toLowerCase();
        const name = isCtor ? 'constructor' : mm[3];
        const node = g.add(ft, {
          name,
          label: `${info.node.name}.${name}`,
          kind: isCtor ? 'constructor' : 'method',
          start: pos,
          end: close + 1,
          parent: info.node.id,
          signature: ft.src.slice(pos, parenClose + 1).replace(/\s+/g, ' '),
          exported: !/\bhidden\b/i.test(mm[1]),
        });
        idx.nodes.set(node.id, node);
        if (isCtor) info.ctor = node.id;
        else info.methods.set(name, [...(info.methods.get(name) ?? []), node.id]);
        const params = m.slice(parenOpen + 1, parenClose);
        bodies.push({ owner: node, ft, start: brace + 1, end: close, type: info, params });
        mentions.push({ owner: node.id, text: (mm[2] ?? '') + ' ' + typesIn(params), file: ft.file, line: node.line });
        pos = close + 1;
        continue;
      }
      const nl = m.indexOf('\n', pos);
      pos = nl < 0 || nl > end ? end : nl + 1;
    }
  }

  idx.finalize();
  for (const mt of mentions) addTypeMentions(idx, g.edges, mt.owner, mt.text.replace(/[[\]]/g, ' '), mt.file, mt.line);

  // Módulos: `Import-Module ./Orders` / `using module Orders` (-> Orders.psm1) y `. ./lib.ps1` (dot-source).
  // Si un nombre está definido en varios archivos gana el del mismo archivo, luego el de los archivos cargados
  // (directa o indirectamente) y luego cualquiera exportado. En un .psm1 con `Export-ModuleMember -Function a, b`
  // las demás funciones son privadas: no se ven desde otros archivos.
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  const baseOf = (p: string) => norm(p).split('/').pop()!.replace(/\.(ps1|psm1|psd1)$/, '');
  const loads = new Map<string, Set<string>>();
  const privateIds = new Set<string>();
  for (const f of files) {
    const src = f.text.replace(/<#[\s\S]*?#>/g, '').replace(/(^|\s)#.*$/gm, '$1');
    const set = new Set<string>();
    for (const m of src.matchAll(/(?:^|[;{(])[ \t]*(?:Import-Module|ipmo|using[ \t]+module|\.)[ \t]+(?:-Name[ \t]+)?["']?([^\s"';|)]+)/gim)) {
      const want = baseOf(m[1].replace(/\$\w+[\\/]?|\$\([^)]*\)[\\/]?/g, ''));
      const hit = files.find((o) => o !== f && baseOf(o.path) === want);
      if (hit) set.add(hit.path);
    }
    loads.set(f.path, set);
    const exp = /\bExport-ModuleMember\b[^\n]*?-Function[ \t]+((?:(?![ \t]-[A-Za-z])[^\n])+)/i.exec(src);
    if (exp && /\.psm1$/i.test(f.path)) {
      const names = new Set(exp[1].split(/[\s,'"@()]+/).filter(Boolean).map((x) => x.toLowerCase()));
      if (!names.has('*'))
        for (const n of allFuncs.values())
          for (const fn of n)
            if (fn.file === f.path && !names.has(fn.name.toLowerCase())) {
              privateIds.add(fn.id);
              fn.exported = false;
            }
    }
  }
  const reach = new Map<string, Set<string>>();
  const reachOf = (file: string) => {
    let seen = reach.get(file);
    if (seen) return seen;
    seen = new Set<string>();
    const stack = [...(loads.get(file) ?? [])];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      stack.push(...(loads.get(x) ?? []));
    }
    reach.set(file, seen);
    return seen;
  };
  /** Tipo que devuelve cada función: `[OutputType([Order])]`, `return [Order]::new(…)` o `New-Object Order`. */
  const fnReturn = new Map<string, string>();
  for (const b of bodies) {
    if (b.owner.kind !== 'function') continue;
    const head = b.ft.masked.slice(b.start, b.end);
    const out = /\[OutputType\(\s*\[([A-Za-z_][\w.]*)\]/i.exec(head) ?? /\[OutputType\(\s*['"]([A-Za-z_][\w.]*)/i.exec(b.ft.src.slice(b.start, b.end));
    const ret = out ?? /\breturn\s+(?:\[([A-Za-z_][\w.]*)\]::new\b|New-Object\s+(?:-TypeName\s+)?([A-Za-z_][\w.]*))/i.exec(head);
    const t = ret && (ret[1] ?? ret[2]);
    if (t && idx.type(t)) fnReturn.set(b.owner.name.toLowerCase(), t);
  }
  const pickFn = (lower: string, file: string): CodeNode | undefined => {
    const all = allFuncs.get(lower);
    if (!all) return undefined;
    const same = all.find((n) => n.file === file);
    if (same) return same;
    const visible = all.filter((n) => !privateIds.has(n.id));
    return visible.find((n) => reachOf(file).has(n.file)) ?? visible[0];
  };

  const scan = (owner: CodeNode, ft: FileText, start: number, end: number, params: string, type?: TypeInfo) => {
    const raw = ft.masked.slice(start, end);
    // funciones como comandos
    for (const lower of funcs.keys())
      for (const p of commandCallsPs(raw, lower)) g.edge(owner.id, pickFn(lower, ft.file)!.id, 'call', g.line(ft, start + p));
    // llamadas indirectas con el nombre escrito tal cual: `& 'Get-Order'`, `Invoke-Expression "Get-Order -Id 1"`,
    // `$f = 'Get-Order'` / `${function:Get-Order}` / `Get-Command Get-Order` y luego `& $f`, `$f.Invoke()`
    const src = ft.src.slice(start, end);
    const fnVars = new Map<string, CodeNode>();
    for (const m of src.matchAll(/\$([A-Za-z_]\w*)\s*=\s*(?:(['"])\s*([\w\-:]+)\s*\2|\$\{function:([\w\-:]+)\}|(?:Get-Command|gcm)\s+(?:-Name\s+)?['"]?([\w\-:]+))/gi)) {
      const t = pickFn((m[3] ?? m[4] ?? m[5]).toLowerCase(), ft.file);
      if (t) fnVars.set(m[1].toLowerCase(), t);
    }
    for (const m of src.matchAll(/(?:(?:^|[;|({=\s])[&.]|\b(?:Invoke-Expression|iex)\b)\s*(['"])\s*([\w\-:]+)/gim)) {
      const t = pickFn(m[2].toLowerCase(), ft.file);
      if (t) g.edge(owner.id, t.id, 'call', g.line(ft, start + m.index));
    }
    for (const m of src.matchAll(/(?:(?:^|[;|({=\s])[&.]\s*\$([A-Za-z_]\w*)|\$([A-Za-z_]\w*)\.Invoke\s*\(|\b(?:Invoke-Command|icm|Start-Job)\b[^\n|;]*?-ScriptBlock\s+\$([A-Za-z_]\w*))/gim)) {
      const t = fnVars.get((m[1] ?? m[2] ?? m[3]).toLowerCase());
      if (t) g.edge(owner.id, t.id, 'call', g.line(ft, start + m.index));
    }
    // métodos de clases
    const locals = new Map<string, string>();
    const typed = /\[([A-Za-z_][\w.]*)\]\s*\$([A-Za-z_]\w*)/g;
    let lm: RegExpExecArray | null;
    for (const src of [params, raw]) while ((lm = typed.exec(src))) if (idx.type(lm[1])) locals.set(lm[2], lm[1]);
    const assign = /\$([A-Za-z_]\w*)\s*=\s*(?:New-Object\s+(?:-TypeName\s+)?|\[)([A-Za-z_][\w.]*)/gi;
    while ((lm = assign.exec(raw))) if (idx.type(lm[2])) locals.set(lm[1], lm[2]);
    // variables sin tipo: `$o = Get-Order` (tipo de retorno de la función), `$r = $this.Repo` (tipo del campo),
    // `foreach ($o in $orders)` con `[Order[]]$orders`
    for (const m of raw.matchAll(/\$([A-Za-z_]\w*)\s*=\s*([A-Za-z][\w-]*)/g)) {
      const t = fnReturn.get(m[2].toLowerCase());
      if (t) locals.set(m[1], t);
    }
    if (type)
      for (const m of raw.matchAll(/\$([A-Za-z_]\w*)\s*=\s*\$this\.([A-Za-z_]\w*)(?!\s*\()/gi)) {
        const t = type.fields.get(m[2]);
        if (t && idx.type(t)) locals.set(m[1], t);
      }
    const arrays = new Map<string, string>();
    for (const src of [params, raw])
      for (const m of src.matchAll(/\[([A-Za-z_][\w.]*)\[\]\]\s*\$([A-Za-z_]\w*)/g)) if (idx.type(m[1])) arrays.set(m[2], m[1]);
    for (const m of raw.matchAll(/\bforeach\s*\(\s*\$([A-Za-z_]\w*)\s+in\s+\$([A-Za-z_]\w*)/gi)) {
      const t = arrays.get(m[2]);
      if (t) locals.set(m[1], t);
    }
    const body = normalizeBody(raw);
    const ctx = { ownerId: owner.id, typeName: type?.node.name, locals, selfWords: ['this'], file: ft.file };
    for (const c of findCalls(body, start, { newKeyword: true })) {
      if (c.chain.length === 0 && !c.isNew) continue; // las llamadas sin receptor son comandos (arriba)
      for (const r of resolveCall(idx, ctx, c)) g.edge(owner.id, r.id, r.kind, g.line(ft, c.pos));
    }
  };
  for (const b of bodies) scan(b.owner, b.ft, b.start, b.end, b.params, b.type);
  for (const md of modules)
    for (const l of md.lines) scan(md.node, md.ft, md.ft.starts[l], md.ft.starts[l + 1] ?? md.ft.masked.length, '');
  return g.result(files);
}
