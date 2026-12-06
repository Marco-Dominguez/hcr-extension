/**
 * Elixir: módulos (`defmodule A.B do … end`) y sus funciones (`def`, `defp`, también de
 * una línea con `, do:`). Las cláusulas de una misma función se unen en un solo bloque.
 *
 * Llamadas: `funcion(…)` del mismo módulo (o importado), `Modulo.funcion(…)` (también
 * con alias: `alias Shop.Inventory` permite `Inventory.reserve(…)`), los pipes
 * `|> funcion(…)` y las capturas `&funcion/1`. `%Struct{}` usa el módulo del struct.
 */
import { FileText, GraphBuilder, fileText } from './graphBuilder';
import { blank } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

export function maskElixir(src: string): string {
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
    } else if (src.startsWith('"""', i) || src.startsWith("'''", i)) {
      const q = src.slice(i, i + 3);
      const e = src.indexOf(q, i + 3);
      const end = e < 0 ? n : e + 3;
      out += q[0] + blank(src.slice(i + 1, end - 1)) + q[0];
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      const end = Math.min(n, j + 1);
      out += c + blank(src.slice(i + 1, end - 1)) + c;
      i = end;
    } else if (c === '~' && /^~[a-zA-Z][([{<|/"']/.test(src.slice(i, i + 3))) {
      const open = src[i + 2];
      const close = ({ '(': ')', '[': ']', '{': '}', '<': '>' } as Record<string, string>)[open] ?? open;
      const e = src.indexOf(close, i + 3);
      const end = e < 0 ? n : e + 1;
      out += src.slice(i, i + 3) + blank(src.slice(i + 3, end - 1)) + close;
      i = end;
    } else if (c === '?' && /[\w\\]/.test(src[i + 1] ?? '') && !/\w/.test(src[i - 1] ?? '')) {
      out += '? ';
      i += 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

interface Block {
  start: number;
  end: number;
}

/** Empareja `do`/`fn` con su `end`. Devuelve el bloque que abre cada `do` por posición. */
function elixirBlocks(m: string): Map<number, Block> {
  const out = new Map<number, Block>();
  const stack: number[] = [];
  const re = /(?<![\w.:])(do|fn|end)(?![\w?!:])/g;
  let t: RegExpExecArray | null;
  while ((t = re.exec(m))) {
    if (t[1] === 'end') {
      const s = stack.pop();
      if (s !== undefined) out.set(s, { start: s, end: t.index + 3 });
    } else stack.push(t.index);
  }
  return out;
}

interface Mod {
  name: string;
  node: CodeNode;
  ft: FileText;
  start: number;
  end: number;
  aliases: Map<string, string>;
  functions: Map<string, CodeNode>;
  /** `use X`: módulos cuyo `__using__` inyecta funciones */
  uses: string[];
  /** `import Mod, only: […]`: funciones que se pueden llamar sin módulo */
  imports: Array<{ name: string; only?: Set<string>; except?: Set<string> }>;
}

export function analyzeElixir(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('elixir');
  const modules: Mod[] = [];
  const byName = new Map<string, Mod>();
  const bodies: Array<{ node: CodeNode; mod: Mod; ft: FileText; start: number; end: number }> = [];
  /** defimpl -> protocolo y @behaviour -> behaviour */
  const implementsOf: Array<{ mod: string; iface: string; line: number }> = [];

  for (const f of files) {
    const ft = fileText(f, maskElixir);
    const m = ft.masked;
    const blocks = elixirBlocks(m);
    // defmodule / defprotocol (interfaz) / defimpl Proto, for: Tipo (implementación)
    const mre = /(?:^|\n)[ \t]*(defmodule|defprotocol|defimpl)\s+([A-Z][\w.]*)(?:\s*,\s*for:\s*([A-Z][\w.]*))?\s+do\b/g;
    let mm: RegExpExecArray | null;
    const found: Array<{ name: string; start: number; end: number; kw: string; proto?: string; forType?: string }> = [];
    while ((mm = mre.exec(m))) {
      const start = mm.index + mm[0].indexOf(mm[1]);
      const doPos = mm.index + mm[0].length - 2;
      const b = blocks.get(doPos);
      const isImpl = mm[1] === 'defimpl';
      found.push({ name: isImpl ? `${mm[2]}.${mm[3] ?? 'Any'}` : mm[2], start, end: b ? b.end : m.length, kw: mm[1], proto: isImpl ? mm[2] : undefined, forType: mm[3] });
    }
    for (const fm of found) {
      // módulo anidado: nombre completo con el del padre (defimpl lleva su propio nombre Proto.Tipo)
      const parent = found.filter((o) => o !== fm && o.start < fm.start && o.end > fm.end).sort((a, b) => b.start - a.start)[0];
      const full = parent && fm.kw !== 'defimpl' ? `${parent.name}.${fm.name}` : fm.name;
      fm.name = full;
    }
    for (const fm of found) {
      const isStruct = /\bdefstruct\b/.test(m.slice(fm.start, fm.end));
      const kind = fm.kw === 'defprotocol' ? 'interface' : isStruct ? 'struct' : 'class';
      const signature = fm.kw === 'defimpl' ? `defimpl ${fm.proto}, for: ${fm.forType ?? 'Any'}` : `${fm.kw} ${fm.name}`;
      const node = g.add(ft, { name: fm.name.split('.').pop()!, label: fm.name, kind, start: fm.start, end: fm.end, signature, exported: true, code: g.code(ft, fm.start, fm.end) });
      if (fm.proto) implementsOf.push({ mod: fm.name, iface: fm.proto, line: node.line });
      for (const bm of m.slice(fm.start, fm.end).matchAll(/@behaviour\s+([A-Z][\w.]*)/g)) implementsOf.push({ mod: fm.name, iface: bm[1], line: node.line });
      const mod: Mod = { name: fm.name, node, ft, start: fm.start, end: fm.end, aliases: new Map(), functions: new Map(), uses: [], imports: [] };
      for (const um of m.slice(fm.start, fm.end).matchAll(/(?:^|\n)[ \t]*use\s+([A-Z][\w.]*)/g)) mod.uses.push(um[1]);
      // `import Mod` / `import Mod, only: [f: 1, g: 2]` / `except: [...]`
      for (const im of m.slice(fm.start, fm.end).matchAll(/(?:^|\n)[ \t]*import\s+([A-Z][\w.]*)(?:\s*,\s*(only|except):\s*\[([^\]]*)\])?/g)) {
        const names = im[3] ? new Set([...im[3].matchAll(/([a-z_]\w*[?!]?)\s*:/g)].map((x) => x[1])) : undefined;
        mod.imports.push({ name: im[1], only: im[2] === 'only' ? names : undefined, except: im[2] === 'except' ? names : undefined });
      }
      modules.push(mod);
      byName.set(fm.name, mod);
      // alias A.B / alias A.B, as: C / alias A.{B, C}
      const are = /\balias\s+([A-Z][\w.]*)(?:\.\{([^}]*)\})?(?:\s*,\s*as:\s*([A-Z]\w*))?/g;
      let am: RegExpExecArray | null;
      while ((am = are.exec(m.slice(fm.start, fm.end)))) {
        if (am[2]) for (const part of am[2].split(',').map((s) => s.trim()).filter(Boolean)) mod.aliases.set(part.split('.').pop()!, `${am[1]}.${part}`);
        else mod.aliases.set(am[3] ?? am[1].split('.').pop()!, am[1]);
      }
    }
    // funciones
    const fre = /(?:^|\n)[ \t]*(defp?|defmacrop?)\s+([a-z_]\w*[?!]?)\s*(\(|,|\s+do\b|\s+when\b)/g;
    let fm2: RegExpExecArray | null;
    while ((fm2 = fre.exec(m))) {
      const start = fm2.index + fm2[0].indexOf(fm2[1]);
      const mod = modules.filter((md) => md.ft === ft && md.start < start && md.end > start).sort((a, b) => b.start - a.start)[0];
      if (!mod) continue;
      // fin: bloque do…end o `, do:` de una línea
      let end: number;
      const lineEnd = m.indexOf('\n', start) < 0 ? m.length : m.indexOf('\n', start);
      const doMatch = /(?<![\w:])do(?![\w:])/.exec(m.slice(start));
      const inlineDo = /,\s*do:/.exec(m.slice(start, lineEnd + 200));
      if (inlineDo && (!doMatch || inlineDo.index < doMatch.index)) {
        // hasta el final de la expresión: la siguiente línea que no siga indentada más
        end = lineEnd;
        const indent = /^[ \t]*/.exec(m.slice(m.lastIndexOf('\n', start - 1) + 1))![0].length;
        let p = lineEnd;
        while (p < m.length) {
          const next = m.indexOf('\n', p + 1) < 0 ? m.length : m.indexOf('\n', p + 1);
          const line = m.slice(p + 1, next);
          if (!line.trim() || /^[ \t]*/.exec(line)![0].length <= indent) break;
          end = next;
          p = next;
        }
      } else if (doMatch) {
        const b = blocks.get(start + doMatch.index);
        end = b ? b.end : lineEnd;
      } else end = lineEnd;
      const name = fm2[2];
      const existing = mod.functions.get(name);
      if (existing) {
        // otra cláusula de la misma función
        existing.code += '\n\n' + g.code(ft, start, end);
        existing.endLine = Math.max(existing.endLine, g.line(ft, end));
      } else {
        const node = g.add(ft, { name, label: `${mod.name}.${name}`, kind: 'function', start, end, parent: mod.node.id, exported: fm2[1] === 'def' || fm2[1] === 'defmacro' });
        mod.functions.set(name, node);
      }
      // el cuerpo empieza justo después del nombre (así la cabecera no cuenta como llamada a sí misma)
      const afterName = fm2.index + fm2[0].length - fm2[3].length;
      bodies.push({ node: mod.functions.get(name)!, mod, ft, start: afterName, end });
      // dentro de `__using__` se siguen buscando las funciones del `quote` (las que se inyectan con `use`)
      if (name !== '__using__') fre.lastIndex = Math.max(fre.lastIndex, end);
    }
  }

  const resolveModule = (mod: Mod, name: string): Mod | undefined => {
    if (name === '__MODULE__') return mod;
    const first = name.split('.')[0];
    const aliased = mod.aliases.get(first);
    const full = aliased ? aliased + name.slice(first.length) : name;
    return byName.get(full) ?? byName.get(name) ?? modules.find((x) => x.name.endsWith('.' + name));
  };

  for (const b of bodies) {
    const text = b.ft.masked.slice(b.start, b.end);
    const call = /(?<![\w.:@])(?:(__MODULE__|[A-Z][\w.]*)\.)?([a-z_]\w*[?!]?)\s*\(|&(?:(__MODULE__|[A-Z][\w.]*)\.)?([a-z_]\w*[?!]?)\/\d/g;
    let m: RegExpExecArray | null;
    while ((m = call.exec(text))) {
      const modName = m[1] ?? m[3];
      const fn = m[2] ?? m[4];
      const target = modName ? resolveModule(b.mod, modName) : b.mod;
      let node = target?.functions.get(fn);
      // sin módulo y no es propia: funciones inyectadas por `use X` (definidas en el `quote` del `__using__` de X)
      if (!node && !modName)
        for (const u of b.mod.uses) {
          const um = resolveModule(b.mod, u);
          node = um?.functions.has('__using__') ? um.functions.get(fn) : undefined;
          if (node) break;
        }
      // o importadas con `import Mod` (respetando `only:` / `except:`)
      if (!node && !modName)
        for (const imp of b.mod.imports) {
          if (imp.only && !imp.only.has(fn)) continue;
          if (imp.except?.has(fn)) continue;
          const node2 = resolveModule(b.mod, imp.name)?.functions.get(fn);
          if (node2 && node2.exported !== false) {
            node = node2;
            break;
          }
        }
      if (node) g.edge(b.node.id, node.id, 'call', g.line(b.ft, b.start + m.index));
    }
    // GenServer / Agent: `GenServer.call(__MODULE__, msg)` -> handle_call del módulo destino (cast -> handle_cast)
    for (const gm of text.matchAll(/\bGenServer\.(call|cast|start_link|start)\(\s*(__MODULE__|[A-Z][\w.]*)/g)) {
      const dest = resolveModule(b.mod, gm[2]);
      const cb = dest?.functions.get(gm[1] === 'call' ? 'handle_call' : gm[1] === 'cast' ? 'handle_cast' : 'init');
      if (cb && cb.id !== b.node.id) g.edge(b.node.id, cb.id, 'call', g.line(b.ft, b.start + (gm.index ?? 0)));
    }
    // `apply(Mod, :fun, args)` / `Kernel.apply(__MODULE__, :fun, [x])` con módulo y átomo escritos tal cual
    for (const am of text.matchAll(/(?<![\w.:])(?:Kernel\.)?apply\(\s*(__MODULE__|[A-Z][\w.]*)\s*,\s*:([a-z_]\w*[?!]?)/g)) {
      const node = resolveModule(b.mod, am[1])?.functions.get(am[2]);
      if (node && node.id !== b.node.id) g.edge(b.node.id, node.id, 'call', g.line(b.ft, b.start + (am.index ?? 0)));
    }
    const struct = /%([A-Z][\w.]*|__MODULE__)\{/g;
    while ((m = struct.exec(text))) {
      const target = resolveModule(b.mod, m[1]);
      if (target && target !== b.mod) g.edge(b.node.id, target.node.id, 'uses', g.line(b.ft, b.start + m.index));
    }
  }
  // protocolos y behaviours: el módulo implementa la interfaz y cada función del protocolo (o `@callback`)
  // llama a la del mismo nombre en cada implementación (como con las interfaces de los otros lenguajes)
  // `use X` con un `__using__` propio: el módulo extiende a X
  for (const mod of modules)
    for (const u of mod.uses) {
      const um = resolveModule(mod, u);
      if (um && um !== mod) g.edge(mod.node.id, um.node.id, 'extends', mod.node.line);
    }
  for (const im of implementsOf) {
    const mod = byName.get(im.mod);
    const iface = mod && resolveModule(mod, im.iface);
    if (!mod || !iface || iface === mod) continue;
    g.edge(mod.node.id, iface.node.id, 'implements', im.line);
    const callbacks = new Set([...iface.functions.keys(), ...[...iface.ft.masked.slice(iface.start, iface.end).matchAll(/@(?:macro)?callback\s+([a-z_]\w*[?!]?)/g)].map((x) => x[1])]);
    for (const name of callbacks) {
      const impl = mod.functions.get(name);
      const decl = iface.functions.get(name);
      if (impl) g.edge(decl ? decl.id : iface.node.id, impl.id, 'call', impl.line);
    }
  }
  return g.result(files);
}
