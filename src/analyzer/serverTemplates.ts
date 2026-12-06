/**
 * Plantillas de servidor: Razor / Blazor (.cshtml, .razor), Blade (.blade.php), Jinja / Django (.jinja, .j2, .html con
 * `{% … %}`) y Twig (.twig).
 *
 * Cada plantilla es un bloque de entrada «▶ vista» (las macros de Jinja/Twig, bloques propios) con flechas hacia:
 * - los métodos que usa: `@Model.Total()`, `@onclick="Save"`, métodos de `@inject`, `$order->total()`, macros…;
 * - otras vistas: `@await Html.PartialAsync("_Cart")`, `<partial>`, componentes Blazor `<Counter />`, `@include('x')`,
 *   `<x-alert>`, `{% include %}`, `{% extends %}`…;
 * - acciones y rutas: `asp-action` / `Url.Action(…)` -> CartController.Checkout, `route('cart.show')` -> la acción de
 *   routes/*.php, `{% url 'checkout' %}` -> urls.py, `url_for('checkout')`, `path('x')` de Symfony; filtros y tags propios.
 * Y al revés: el método que la muestra (`return View()`, `view('orders.index')`, `render_template(…)`, `render(…)`,
 * `template_name = …`, `$this->render(…)`) llama a la vista.
 *
 * El C# de `@code { … }` / `@functions { … }` se analiza con el analizador de C# como una clase con el nombre del archivo.
 */
import * as path from 'path';
import { CodeGraph, CodeNode, EdgeSet, FLOW_KINDS, Language, SourceFile } from './model';

export type Engine = 'razor' | 'blade' | 'jinja';

/** Extensiones propias de plantillas (Blade usa .php y Django .html). */
export const TEMPLATE_EXT_RE = /\.(cshtml|razor|jinja2?|j2|twig)$/i;

export function templateEngineOf(file: string, text: string): Engine | undefined {
  if (/\.(cshtml|razor)$/i.test(file)) return 'razor';
  if (/\.blade\.php$/i.test(file)) return 'blade';
  if (/\.(jinja2?|j2|twig)$/i.test(file)) return 'jinja';
  // Django / Jinja con extensión .html: tienen etiquetas de bloque
  if (/\.html?$/i.test(file) && /\{%-?\s*(?:extends|block|load|include|if|for|macro|set|url|with|trans)\b/.test(text)) return 'jinja';
  return undefined;
}

const languageOf = (engine: Engine, file: string): Language =>
  engine === 'razor' ? 'csharp' : engine === 'blade' || /\.twig$/i.test(file) ? 'php' : 'python';

const baseName = (p: string) => p.replace(/\\/g, '/').split('/').pop()!;
const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
const lineAt = (text: string, pos: number) => {
  let n = 0;
  for (let i = 0; i < pos && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};

/** Fin (exclusivo) del bloque que abre `text[open]` (`{` o `(`), saltando cadenas. */
function closeOf(text: string, open: number): number {
  const o = text[open];
  const c = o === '{' ? '}' : ')';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      for (i++; i < text.length && text[i] !== ch && text[i] !== '\n'; i++) if (text[i] === '\\') i++;
    } else if (ch === o) depth++;
    else if (ch === c && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Cadenas literales de una lista de argumentos. */
const stringArgs = (args: string) => [...args.matchAll(/(['"])((?:\\.|(?!\1).)*)\1/g)].map((m) => m[2]);

// ------------------------------------------------------------------ Razor: C# de @code / @functions

const razorClassName = (file: string) => baseName(file).replace(/\..*$/, '').replace(/[^\w]/g, '_').replace(/^(\d)/, '_$1');

/** Regiones `@code { … }` / `@functions { … }` (de la llave de apertura al cierre). */
function razorCodeRegions(text: string): Array<{ open: number; end: number; at: number }> {
  const out: Array<{ open: number; end: number; at: number }> = [];
  for (const m of text.matchAll(/@(?:code|functions)\s*\{/g)) {
    const open = m.index! + m[0].length - 1;
    out.push({ at: m.index!, open, end: closeOf(text, open) });
  }
  return out;
}

/** El C# de una plantilla Razor como una clase con el nombre del archivo, con los mismos números de línea. */
export function razorCSharp(file: SourceFile): SourceFile | undefined {
  const src = file.text.replace(/\r/g, '');
  const regions = razorCodeRegions(src);
  if (!regions.length) return undefined;
  const lines = src.split('\n').map(() => '');
  const usings = [...src.matchAll(/^\s*@using\s+([\w.]+)\s*$/gm)];
  for (const u of usings) lines[lineAt(src, u.index!)] = `using ${u[1]};`;
  regions.forEach((r, k) => {
    const open = r.open;
    const inner = src.slice(open + 1, r.end - 1);
    const first = lineAt(src, open);
    const innerLines = inner.split('\n');
    innerLines.forEach((l, i) => (lines[first + i] = (lines[first + i] ? lines[first + i] + ' ' : '') + l));
    if (k === 0) lines[first] = `public partial class ${razorClassName(file.path)} { ` + lines[first];
    if (k === regions.length - 1) lines[first + innerLines.length - 1] += ' }';
  });
  return { path: file.path, text: lines.join('\n'), language: 'csharp' };
}

// ------------------------------------------------------------------ referencias de una plantilla

type Ref =
  | { t: 'call'; chain: string[]; pos: number }
  | { t: 'view'; name: string; pos: number }
  | { t: 'action'; action: string; controller?: string; pos: number }
  | { t: 'route'; name: string; pos: number }
  | { t: 'component'; name: string; pos: number }
  | { t: 'viewComponent'; name: string; pos: number }
  | { t: 'handler'; name: string; pos: number }
  | { t: 'filter'; name: string; pos: number }
  | { t: 'tag'; name: string; pos: number }
  | { t: 'classMethod'; cls: string; method: string; pos: number };

interface Template {
  file: SourceFile;
  engine: Engine;
  node: CodeNode;
  refs: Ref[];
  /** Razor: tipo de @model y variables de @inject */
  model?: string;
  injects: Map<string, string>;
  /** Jinja/Twig: macros del archivo e importaciones */
  macros: Array<{ name: string; node: CodeNode; start: number; end: number }>;
  imports: Map<string, string>; // alias -> plantilla
  fromImports: Map<string, { view: string; name: string }>;
}

const RAZOR_KEYWORDS = new Set(['code', 'functions', 'model', 'inject', 'using', 'page', 'layout', 'inherits', 'namespace', 'implements', 'attribute', 'section', 'if', 'else', 'foreach', 'for', 'while', 'switch', 'do', 'try', 'catch', 'finally', 'lock', 'await', 'typeparam', 'rendermode', 'preservewhitespace']);

/** Llamadas `a.b.c(args)` dentro de `code` (posiciones absolutas desde `off`), con sus argumentos. */
function calls(code: string, off: number, sep: RegExp = /\s*\.\s*/): Array<{ chain: string[]; args: string; pos: number }> {
  const out: Array<{ chain: string[]; args: string; pos: number }> = [];
  for (const m of code.matchAll(/(?<![\w$.>:])([A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*)\s*(?:<[\w.,\s<>]*>)?\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const end = closeOf(code, open);
    out.push({ chain: m[1].split(sep).map((s) => s.trim()), args: code.slice(open + 1, end - 1), pos: off + m.index! });
  }
  return out;
}

function razorRefs(t: Template) {
  const text = t.file.text;
  const skip = razorCodeRegions(text);
  const outside = (i: number) => !skip.some((r) => i >= r.at && i < r.end);
  const mm = /@model\s+([\w.]+)/.exec(text);
  if (mm) t.model = mm[1].split('.').pop();
  for (const m of text.matchAll(/@inject\s+([\w.]+)(?:<[^>]*>)?\s+(\w+)/g)) t.injects.set(m[2], m[1].split('.').pop()!);
  const push = (r: Ref) => outside(r.pos) && t.refs.push(r);
  const addCalls = (code: string, off: number) => {
    for (const c of calls(code, off)) {
      const last = c.chain[c.chain.length - 1];
      const str = stringArgs(c.args);
      if (/^(Partial|PartialAsync|RenderPartial|RenderPartialAsync)$/.test(last) && str[0]) push({ t: 'view', name: str[0], pos: c.pos });
      else if (last === 'ActionLink' && str[1]) push({ t: 'action', action: str[1], controller: str[2], pos: c.pos });
      else if (/^(Action|BeginForm|RouteUrl)$/.test(last) && c.chain.length > 1 && str[0]) push({ t: 'action', action: str[0], controller: str[1], pos: c.pos });
      else if (last === 'InvokeAsync' && c.chain[0] === 'Component' && str[0]) push({ t: 'viewComponent', name: str[0], pos: c.pos });
      else push({ t: 'call', chain: c.chain, pos: c.pos });
    }
  };
  // @expresión implícita, @( … ), @{ … } y las condiciones de @if/@foreach/…
  for (const m of text.matchAll(/@(?:(\()|(\{)|([A-Za-z_]\w*))/g)) {
    const at = m.index!;
    if (text[at - 1] === '@' || /[\w.]/.test(text[at - 1] ?? '')) continue; // @@ o correo
    if (m[1] || m[2]) {
      const open = at + 1;
      addCalls(text.slice(open, closeOf(text, open)), open);
    } else if (m[3] === 'await') {
      // @await Component.InvokeAsync("x") / @await Html.PartialAsync("x")
      const start = at + 1 + m[3].length + (/^\s*/.exec(text.slice(at + 6))![0].length);
      const expr = /^[A-Za-z_]\w*(?:(?:\.[A-Za-z_]\w*)|(?:\((?:[^()]|\([^()]*\))*\)))*/.exec(text.slice(start))?.[0] ?? '';
      if (expr.includes('(')) addCalls(expr, start);
    } else if (RAZOR_KEYWORDS.has(m[3])) {
      const paren = /^\s*\(/.exec(text.slice(at + 1 + m[3].length));
      if (paren && /^(if|foreach|for|while|switch|using|lock)$/.test(m[3])) {
        const open = at + 1 + m[3].length + paren[0].length - 1;
        addCalls(text.slice(open, closeOf(text, open)), open);
      }
    } else {
      // @Model.Items.Count(), @Html.Partial("x"), @Total
      const expr = /^[A-Za-z_]\w*(?:(?:\.[A-Za-z_]\w*)|(?:\((?:[^()]|\([^()]*\))*\))|(?:\[[^\]]*\]))*/.exec(text.slice(at + 1))![0];
      if (/\($/.test(expr) || /\)/.test(expr)) addCalls(expr, at + 1);
    }
  }
  // atributos de componentes y tag helpers
  for (const tag of text.matchAll(/<([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    const pos = tag.index!;
    if (!outside(pos)) continue;
    const name = tag[1];
    const attrs = new Map<string, string>();
    for (const a of tag[2].matchAll(/([@\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const v = a[2] ?? a[3] ?? '';
      attrs.set(a[1].toLowerCase(), v);
      const vpos = pos + 1 + name.length + a.index! + a[0].indexOf(v);
      if (/^@(on\w+|bind[\w:-]*)$/i.test(a[1])) {
        const bare = /^\s*@?([A-Za-z_]\w*)\s*$/.exec(v);
        if (bare) push({ t: 'call', chain: [bare[1]], pos: vpos });
        else addCalls(v, vpos);
      } else if (v.startsWith('@')) addCalls(v.slice(1), vpos + 1);
    }
    if (/^[A-Z]/.test(name) && !name.includes(':')) push({ t: 'component', name: name.split('.').pop()!, pos });
    if (/^vc:/i.test(name)) push({ t: 'viewComponent', name: name.slice(3).split('-').map((s) => s[0].toUpperCase() + s.slice(1)).join(''), pos });
    if (name.toLowerCase() === 'partial' && attrs.get('name')) push({ t: 'view', name: attrs.get('name')!, pos });
    if (attrs.get('asp-action')) push({ t: 'action', action: attrs.get('asp-action')!, controller: attrs.get('asp-controller'), pos });
    if (attrs.get('asp-page-handler')) push({ t: 'handler', name: attrs.get('asp-page-handler')!, pos });
  }
}

function bladeRefs(t: Template) {
  const text = t.file.text.replace(/\{\{--[\s\S]*?--\}\}/g, (s) => s.replace(/[^\n]/g, ' '));
  const exprs: Array<{ code: string; off: number }> = [];
  for (const m of text.matchAll(/\{\{([\s\S]*?)\}\}|\{!!([\s\S]*?)!!\}/g)) {
    const code = m[1] ?? m[2];
    exprs.push({ code, off: m.index! + m[0].indexOf(code) });
  }
  for (const m of text.matchAll(/@(\w+)\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const args = text.slice(open + 1, closeOf(text, open) - 1);
    if (/^(include|includeIf|includeWhen|includeUnless|includeFirst|extends|each|component|livewire)$/.test(m[1])) {
      for (const s of stringArgs(args)) t.refs.push({ t: 'view', name: s, pos: m.index! });
    } else exprs.push({ code: args, off: open + 1 });
  }
  for (const m of text.matchAll(/@php\b([\s\S]*?)@endphp/g)) exprs.push({ code: m[1], off: m.index! + 4 });
  // <x-alert> / <x-forms.input> (componentes) y sus :props
  for (const tag of text.matchAll(/<x-([\w.-]+)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    t.refs.push({ t: 'component', name: tag[1], pos: tag.index! });
    for (const a of tag[2].matchAll(/\s:[\w-]+\s*=\s*"([^"]*)"/g)) exprs.push({ code: a[1], off: tag.index! + tag[0].indexOf(a[0]) });
  }
  for (const e of exprs) {
    for (const m of e.code.matchAll(/\b(route|view|action|to_route)\s*\(/g)) {
      const open = m.index! + m[0].length - 1;
      const args = e.code.slice(open + 1, closeOf(e.code, open) - 1);
      const pos = e.off + m.index!;
      const cls = /\[\s*\\?([\w\\]+)::class\s*,\s*['"](\w+)['"]/.exec(args) ?? /^\s*['"]\\?([\w\\]+)@(\w+)['"]/.exec(args);
      if (m[1] === 'action' && cls) t.refs.push({ t: 'classMethod', cls: cls[1].split('\\').pop()!, method: cls[2], pos });
      else if (stringArgs(args)[0]) t.refs.push(m[1] === 'view' ? { t: 'view', name: stringArgs(args)[0], pos } : { t: 'route', name: stringArgs(args)[0], pos });
    }
    for (const m of e.code.matchAll(/->\s*(\w+)\s*\(/g)) t.refs.push({ t: 'call', chain: ['*', m[1]], pos: e.off + m.index! });
    for (const m of e.code.matchAll(/\\?([A-Z]\w*)::(\w+)\s*\(/g)) t.refs.push({ t: 'classMethod', cls: m[1], method: m[2], pos: e.off + m.index! });
    for (const m of e.code.matchAll(/(?<![\w$>:\\])([a-z_]\w*)\s*\(/g))
      if (!/^(route|view|action|to_route|isset|empty|count|e|__|trans|old|asset|url|config|session|auth|csrf_token|now)$/.test(m[1])) t.refs.push({ t: 'call', chain: [m[1]], pos: e.off + m.index! });
  }
}

const JINJA_TAGS = new Set(['if', 'elif', 'else', 'endif', 'for', 'endfor', 'empty', 'block', 'endblock', 'extends', 'include', 'import', 'from', 'macro', 'endmacro', 'call', 'endcall', 'set', 'endset', 'with', 'endwith', 'filter', 'endfilter', 'raw', 'endraw', 'load', 'url', 'static', 'trans', 'blocktrans', 'endblocktrans', 'csrf_token', 'comment', 'endcomment', 'autoescape', 'endautoescape', 'spaceless', 'endspaceless', 'verbatim', 'endverbatim', 'now', 'cycle', 'firstof', 'ifchanged', 'endifchanged', 'regroup', 'widthratio', 'embed', 'endembed', 'use', 'apply', 'endapply', 'do', 'flush', 'sandbox', 'endsandbox', 'deprecated', 'guard', 'endguard', 'translate', 'endtranslate', 'pluralize', 'break', 'continue', 'debug', 'templatetag', 'lorem', 'querystring', 'partialdef', 'endpartialdef', 'partial']);

function jinjaRefs(t: Template) {
  const text = t.file.text.replace(/\{#[\s\S]*?#\}/g, (s) => s.replace(/[^\n]/g, ' '));
  // macros
  for (const m of text.matchAll(/\{%-?\s*macro\s+(\w+)\s*\(/g)) {
    const end = text.indexOf('endmacro', m.index!);
    const stop = end < 0 ? text.length : text.indexOf('%}', end) + 2;
    const line = lineAt(text, m.index!);
    const endLine = lineAt(text, stop);
    const node: CodeNode = {
      id: `${t.file.path}#macro:${m[1]}`,
      name: m[1],
      label: `macro ${m[1]}`,
      kind: 'function',
      file: t.file.path,
      language: t.node.language,
      line,
      endLine,
      code: t.file.text.replace(/\r/g, '').split('\n').slice(line, endLine + 1).join('\n'),
      signature: `{% macro ${m[1]}(…) %}`,
    };
    t.macros.push({ name: m[1], node, start: m.index!, end: stop });
  }
  for (const m of text.matchAll(/\{%-?\s*import\s+['"]([^'"]+)['"]\s+as\s+(\w+)/g)) t.imports.set(m[2], m[1]);
  for (const m of text.matchAll(/\{%-?\s*from\s+['"]([^'"]+)['"]\s+import\s+([\w\s,]+?)\s*-?%\}/g))
    for (const part of m[2].split(',')) {
      const [name, alias] = part.trim().split(/\s+as\s+/);
      if (name) t.fromImports.set((alias ?? name).trim(), { view: m[1], name: name.trim() });
    }
  for (const m of text.matchAll(/\{%-?\s*(extends|include|import|from|embed|use|include_relative)\s+['"]([^'"]+)['"]/g)) t.refs.push({ t: 'view', name: m[2], pos: m.index! });
  for (const m of text.matchAll(/\{%-?\s*url\s+['"]([^'"]+)['"]/g)) t.refs.push({ t: 'route', name: m[1], pos: m.index! });
  for (const m of text.matchAll(/\{%-?\s*(\w+)/g)) if (!JINJA_TAGS.has(m[1])) t.refs.push({ t: 'tag', name: m[1], pos: m.index! });
  for (const m of text.matchAll(/\{\{([\s\S]*?)\}\}|\{%([\s\S]*?)%\}/g)) {
    const code = m[1] ?? m[2];
    const off = m.index! + 2;
    for (const f of code.matchAll(/(?<!\|)\|\s*(\w+)/g)) t.refs.push({ t: 'filter', name: f[1], pos: off + f.index! });
    for (const c of calls(code, off, /\./)) {
      const str = stringArgs(c.args);
      const last = c.chain[c.chain.length - 1];
      if ((last === 'url_for' || last === 'path' || last === 'url') && c.chain.length === 1 && str[0]) t.refs.push({ t: 'route', name: str[0], pos: c.pos });
      else t.refs.push({ t: 'call', chain: c.chain, pos: c.pos });
    }
  }
}

// ------------------------------------------------------------------ grafo

/** Nombre lógico de una vista para buscarla: 'orders.index' (Blade), 'shop/cart.html' (Jinja/Twig). */
function viewKeys(t: { file: SourceFile; engine: Engine }): string[] {
  const p = norm(t.file.path);
  if (t.engine === 'blade') {
    const i = p.lastIndexOf('/views/');
    const rel = (i >= 0 ? p.slice(i + 7) : baseName(p)).replace(/\.blade\.php$/, '');
    return [rel.replace(/\//g, '.')];
  }
  if (t.engine === 'jinja') {
    const i = p.lastIndexOf('/templates/');
    return [i >= 0 ? p.slice(i + 11) : baseName(p)];
  }
  return [p];
}

/** Lo que una plantilla nombra fuera de sí misma (para buscar sus dependencias sin analizar todo el proyecto). */
export interface TemplateSummary {
  engine: Engine;
  /** Nombres con los que el código la muestra: 'orders.index', 'shop/cart.html', '_Summary'… */
  keys: string[];
  views: string[];
  components: string[];
  viewComponents: string[];
  controllers: string[];
  routes: string[];
  filters: string[];
  tags: string[];
  /** Blade: métodos llamados con `->`; Razor: tipo de @model y de los @inject */
  methods: string[];
  types: string[];
}

export function templateSummary(file: SourceFile): TemplateSummary | undefined {
  const engine = templateEngineOf(file.path, file.text);
  if (!engine) return undefined;
  const node = { language: languageOf(engine, file.path) } as CodeNode;
  const t: Template = { file, engine, node, refs: [], injects: new Map(), macros: [], imports: new Map(), fromImports: new Map() };
  if (engine === 'razor') razorRefs(t);
  else if (engine === 'blade') bladeRefs(t);
  else jinjaRefs(t);
  const of = <K extends Ref['t']>(k: K) => t.refs.filter((r): r is Extract<Ref, { t: K }> => r.t === k);
  const uniq = (a: Array<string | undefined>) => [...new Set(a.filter((x): x is string => !!x))];
  const folder = baseName(path.dirname(file.path));
  return {
    engine,
    keys: engine === 'razor' ? [baseName(file.path).replace(/\.\w+$/, '')] : viewKeys(t),
    views: uniq([...of('view').map((r) => r.name), ...[...t.imports.values()], ...[...t.fromImports.values()].map((v) => v.view)]),
    components: uniq(of('component').map((r) => r.name)),
    viewComponents: uniq(of('viewComponent').map((r) => r.name)),
    controllers: uniq([...of('action').map((r) => r.controller ?? folder), ...of('classMethod').map((r) => r.cls)]),
    routes: uniq(of('route').map((r) => r.name)),
    filters: uniq(of('filter').map((r) => r.name)),
    tags: uniq(of('tag').map((r) => r.name)),
    methods: uniq(of('call').filter((r) => r.chain[0] === '*').map((r) => r.chain[1])),
    types: uniq([t.model, ...t.injects.values()]),
  };
}

export function addServerTemplates(graph: CodeGraph, templates: Array<{ file: SourceFile; engine: Engine }>, sources: SourceFile[]): void {
  if (!templates.length) return;
  const edges = new EdgeSet();
  const added: CodeNode[] = [];
  const tpls: Template[] = templates.map(({ file, engine }) => {
    const lines = file.text.replace(/\r/g, '').split('\n');
    const node: CodeNode = {
      id: `${file.path}#<view>`,
      name: '<view>',
      label: `▶ ${baseName(file.path)}`,
      kind: 'function',
      file: file.path,
      language: languageOf(engine, file.path),
      line: 0,
      endLine: Math.max(0, lines.length - 1),
      code: lines.join('\n').replace(/\s+$/, ''),
      signature: `${baseName(file.path)} — vista (${engine === 'razor' ? 'Razor' : engine === 'blade' ? 'Blade' : /\.twig$/i.test(file.path) ? 'Twig' : 'Jinja / Django'})`,
    };
    added.push(node);
    return { file, engine, node, refs: [], injects: new Map(), macros: [], imports: new Map(), fromImports: new Map() };
  });
  for (const t of tpls) {
    if (t.engine === 'razor') razorRefs(t);
    else if (t.engine === 'blade') bladeRefs(t);
    else jinjaRefs(t);
    added.push(...t.macros.map((m) => m.node));
  }

  // --- índices del resto del grafo
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const classes = new Map<string, CodeNode[]>();
  for (const n of graph.nodes)
    if (!FLOW_KINDS.has(n.kind)) {
      const list = classes.get(n.name) ?? [];
      list.push(n);
      classes.set(n.name, list);
    }
  const byIdAll = new Map(graph.nodes.map((n) => [n.id, n]));
  const membersOf = (cls: string | undefined, lang?: Language) => {
    const out = new Map<string, CodeNode>();
    if (!cls) return out;
    const own = (classes.get(cls) ?? []).filter((c) => !lang || c.language === lang);
    // una interfaz sin métodos propios en el grafo: los de sus implementaciones (y los heredados de la base)
    const related = graph.edges.filter((e) => (e.kind === 'implements' || e.kind === 'extends') && own.some((c) => c.id === e.to)).map((e) => byIdAll.get(e.from)!).filter(Boolean);
    for (const c of [...own, ...related]) for (const n of graph.nodes) if (n.parent === c.id && FLOW_KINDS.has(n.kind) && !out.has(n.name)) out.set(n.name, n);
    return out;
  };
  const byName = new Map<string, CodeNode[]>();
  for (const n of graph.nodes)
    if (FLOW_KINDS.has(n.kind)) {
      const list = byName.get(n.name) ?? [];
      list.push(n);
      byName.set(n.name, list);
    }
  /** Único método/función con ese nombre en el lenguaje (si hay varios, no se adivina). */
  const unique = (name: string, lang: Language, topLevel = false) => {
    const list = (byName.get(name) ?? []).filter((n) => n.language === lang && (!topLevel || !n.parent || byId.get(n.parent)?.name === '<module>'));
    return list.length === 1 ? list[0] : undefined;
  };
  const views = new Map<string, Template>();
  for (const t of tpls) for (const k of viewKeys(t)) views.set(k, t);
  const findView = (name: string, from: Template): Template | undefined => {
    const n = norm(name).replace(/^~?\//, '');
    if (from.engine === 'blade') return views.get(n.replace(/::/g, '.'));
    if (from.engine === 'jinja') return views.get(n) ?? tpls.find((t) => t.engine === 'jinja' && norm(t.file.path).endsWith('/' + n));
    // Razor: ruta completa, misma carpeta, Shared, cualquier otra
    const withExt = /\.(cshtml|razor)$/.test(n) ? n : `${n}.cshtml`;
    const dir = norm(path.dirname(from.file.path));
    const razor = tpls.filter((t) => t.engine === 'razor');
    return (
      razor.find((t) => norm(t.file.path).endsWith('/' + withExt) && n.includes('/')) ??
      razor.find((t) => norm(t.file.path) === `${dir}/${withExt}`) ??
      razor.find((t) => norm(t.file.path).endsWith(`/shared/${withExt}`)) ??
      razor.find((t) => baseName(norm(t.file.path)) === baseName(withExt))
    );
  };
  const fileText = new Map(sources.map((f) => [f.path, f.text]));
  const leading = (n: CodeNode) => {
    const text = fileText.get(n.file);
    if (!text) return n.signature ?? '';
    // decoradores / atributos pegados a la función (encima) y su cabecera (la línea del nodo puede ser el decorador)
    const lines = text.replace(/\r/g, '').split('\n');
    let start = n.line;
    while (start > 0 && /^\s*(@|#\[|\*|\/\*\*)/.test(lines[start - 1])) start--;
    let end = n.line;
    while (end < lines.length - 1 && end < n.line + 6 && /^\s*(@|#\[)/.test(lines[end])) end++;
    return lines.slice(start, end + 1).join('\n');
  };

  // rutas con nombre -> método (Laravel, Django, Flask, Symfony) y filtros/tags propios
  const routes = new Map<string, CodeNode>();
  const filters = new Map<string, CodeNode>();
  const tags = new Map<string, CodeNode>();
  for (const f of sources) {
    // rutas: archivos que a veces no tienen bloques propios (routes/web.php, urls.py): por extensión
    const lang = /\.php$/i.test(f.path) && !/\.blade\.php$/i.test(f.path) ? 'php' : /\.pyw?$/i.test(f.path) ? 'python' : undefined;
    if (lang === 'php' && /Route::/.test(f.text)) {
      for (const st of f.text.split(/;\s*/)) {
        const r = /Route::(\w+)\s*\(([\s\S]*)/.exec(st);
        if (!r) continue;
        const h = /\[\s*\\?([\w\\]+)::class\s*,\s*['"](\w+)['"]\s*\]/.exec(st) ?? /['"]\\?([\w\\]+)@(\w+)['"]/.exec(st);
        if (r[1] === 'resource' || r[1] === 'apiResource') {
          const res = /^\s*['"]([\w.\/-]+)['"]\s*,\s*\\?([\w\\]+)::class/.exec(r[2]);
          if (res)
            for (const a of ['index', 'create', 'store', 'show', 'edit', 'update', 'destroy']) {
              const m = membersOf(res[2].split('\\').pop()!, 'php').get(a);
              if (m) routes.set(`${res[1].replace(/\//g, '.')}.${a}`, m);
            }
          continue;
        }
        const name = /->\s*name\(\s*['"]([^'"]+)['"]/.exec(st);
        if (!name) continue;
        const inv = /,\s*\\?([\w\\]+)::class\s*\)/.exec(st);
        const target = h ? membersOf(h[1].split('\\').pop()!, 'php').get(h[2]) : inv ? membersOf(inv[1].split('\\').pop()!, 'php').get('__invoke') : undefined;
        if (target) routes.set(name[1], target);
      }
    }
    if (lang === 'python' && /urlpatterns/.test(f.text)) {
      for (const m of f.text.matchAll(/\b(?:path|re_path|url)\s*\(\s*r?['"][^'"]*['"]\s*,\s*([\w.]+)(?:\.as_view\([^)]*\))?[^)]*?\bname\s*=\s*['"]([^'"]+)['"]/g)) {
        const target = m[1].split('.').pop()!;
        const n = unique(target, 'python', true) ?? classes.get(target)?.find((c) => c.language === 'python');
        if (n) routes.set(m[2], n);
      }
    }
  }
  for (const n of graph.nodes) {
    if (!FLOW_KINDS.has(n.kind)) continue;
    const lead = leading(n);
    if (n.language === 'python') {
      if (/@\w+\.route\(|@(?:app|bp|blueprint|\w+_bp)\.(?:get|post|put|delete|patch)\(/.test(lead)) routes.set(n.name, n);
      const flt = /@(?:register\.filter|\w+\.template_filter)\s*(?:\(\s*(?:name\s*=\s*)?['"]?(\w*)['"]?)?/.exec(lead);
      if (flt) filters.set(flt[1] || n.name, n);
      const tag = /@register\.(?:simple_tag|inclusion_tag|tag)\b(?:\([^)]*name\s*=\s*['"](\w+)['"])?/.exec(lead);
      if (tag) tags.set(tag[1] || n.name, n);
    }
    if (n.language === 'php') {
      const sym = /#\[Route\([^\]]*name\s*:\s*['"]([^'"]+)['"]/.exec(lead) ?? /@Route\([^)]*name\s*=\s*"([^"]+)"/.exec(lead);
      if (sym) routes.set(sym[1], n);
    }
  }
  for (const f of sources) {
    for (const m of f.text.matchAll(/\.filters\[\s*['"](\w+)['"]\s*\]\s*=\s*(\w+)/g)) {
      const n = unique(m[2], 'python');
      if (n) filters.set(m[1], n);
    }
    for (const m of f.text.matchAll(/new\s+TwigFilter\(\s*['"](\w+)['"]\s*,\s*\[\s*\$this\s*,\s*['"](\w+)['"]/g)) {
      const n = unique(m[2], 'php');
      if (n) filters.set(m[1], n);
    }
  }

  // --- flechas desde cada plantilla
  for (const t of tpls) {
    const lang = t.node.language;
    const owner = (pos: number) => t.macros.find((m) => pos >= m.start && pos < m.end)?.node.id ?? t.node.id;
    const at = (pos: number) => lineAt(t.file.text, pos);
    const add = (pos: number, target: CodeNode | undefined, kind: 'call' | 'uses' = 'call') => {
      if (!target) return;
      const from = owner(pos);
      if (from !== target.id) edges.add(from, target.id, FLOW_KINDS.has(target.kind) ? kind : 'uses', at(pos));
    };
    const ownCode = membersOf(t.engine === 'razor' ? razorClassName(t.file.path) : undefined, 'csharp');
    const modelMembers = membersOf(t.model, 'csharp');
    const folder = baseName(path.dirname(t.file.path));
    const macroOf = (view: string | undefined, name: string) => {
      const v = view ? findView(view, t) : t;
      return v?.macros.find((m) => m.name === name)?.node;
    };
    for (const r of t.refs) {
      switch (r.t) {
        case 'view': {
          const v = findView(r.name, t);
          if (v && v !== t) add(r.pos, v.node);
          break;
        }
        case 'component': {
          if (t.engine === 'blade') {
            const v = views.get(`components.${r.name.replace(/::/g, '.')}`);
            const cls = r.name.split('.').pop()!.split('-').map((s) => s[0].toUpperCase() + s.slice(1)).join('');
            add(r.pos, v?.node ?? membersOf(cls, 'php').get('render') ?? classes.get(cls)?.find((c) => c.language === 'php'));
          } else {
            const v = tpls.find((x) => x.engine === 'razor' && /\.razor$/i.test(x.file.path) && razorClassName(x.file.path) === r.name);
            add(r.pos, v?.node);
          }
          break;
        }
        case 'viewComponent': {
          const m = membersOf(`${r.name}ViewComponent`, 'csharp');
          add(r.pos, m.get('InvokeAsync') ?? m.get('Invoke'));
          break;
        }
        case 'action': {
          const ctrl = r.controller ?? folder;
          add(r.pos, membersOf(`${ctrl}Controller`, 'csharp').get(r.action));
          break;
        }
        case 'handler': {
          const m = modelMembers;
          add(r.pos, m.get(`OnPost${r.name}`) ?? m.get(`OnPost${r.name}Async`) ?? m.get(`OnGet${r.name}`) ?? m.get(`OnGet${r.name}Async`));
          break;
        }
        case 'route': {
          add(r.pos, routes.get(r.name) ?? routes.get(r.name.split(/[:.]/).pop()!));
          break;
        }
        case 'filter':
          add(r.pos, filters.get(r.name));
          break;
        case 'tag':
          add(r.pos, tags.get(r.name));
          break;
        case 'classMethod':
          add(r.pos, membersOf(r.cls, lang).get(r.method));
          break;
        case 'call': {
          const c = r.chain;
          if (t.engine === 'razor') {
            if (c.length === 1) add(r.pos, ownCode.get(c[0]));
            else if (c.length === 2 && c[0] === 'Model') add(r.pos, modelMembers.get(c[1]));
            else if (c.length === 2 && t.injects.has(c[0])) add(r.pos, membersOf(t.injects.get(c[0]), 'csharp').get(c[1]));
          } else if (t.engine === 'blade') {
            add(r.pos, c[0] === '*' ? unique(c[1], 'php') : unique(c[0], 'php', true));
          } else {
            // macros: propias, importadas con alias o con from … import; _self.x en Twig
            if (c.length === 1) add(r.pos, macroOf(undefined, c[0]) ?? (t.fromImports.has(c[0]) ? macroOf(t.fromImports.get(c[0])!.view, t.fromImports.get(c[0])!.name) : undefined));
            else if (c.length === 2 && c[0] === '_self') add(r.pos, macroOf(undefined, c[1]));
            else if (c.length === 2 && t.imports.has(c[0])) add(r.pos, macroOf(t.imports.get(c[0]), c[1]));
          }
          break;
        }
      }
    }
  }

  // --- el método que muestra la vista -> la vista
  const innermost = (file: string, line: number) => {
    let best: CodeNode | undefined;
    for (const n of graph.nodes) {
      if (n.file !== file || line < n.line || line > n.endLine || n.name === '<module>') continue;
      const better = !best || (FLOW_KINDS.has(n.kind) && !FLOW_KINDS.has(best.kind)) || (FLOW_KINDS.has(n.kind) === FLOW_KINDS.has(best.kind) && n.endLine - n.line < best.endLine - best.line);
      if (better) best = n;
    }
    return best;
  };
  const link = (file: string, text: string, pos: number, view: Template | undefined) => {
    if (!view) return;
    const n = innermost(file, lineAt(text, pos));
    if (n) edges.add(n.id, view.node.id, FLOW_KINDS.has(n.kind) ? 'call' : 'uses', lineAt(text, pos));
  };
  const anyRazor = tpls.find((t) => t.engine === 'razor');
  const anyBlade = tpls.find((t) => t.engine === 'blade');
  const anyJinja = tpls.find((t) => t.engine === 'jinja');
  for (const f of sources) {
    const text = f.text;
    if (/\.cs$/i.test(f.path) && anyRazor) {
      for (const m of text.matchAll(/\b(View|PartialView)\s*\(\s*(?:"([^"]*)")?/g)) {
        const n = innermost(f.path, lineAt(text, m.index!));
        const cls = n?.parent ? byId.get(n.parent)?.name : undefined;
        if (!n || !cls) continue;
        const name = m[2] ?? n.name;
        let v: Template | undefined;
        if (/[\/~]/.test(name)) v = findView(name, anyRazor);
        else if (cls.endsWith('ViewComponent')) v = tpls.find((t) => t.engine === 'razor' && norm(t.file.path).endsWith(norm(`/Components/${cls.replace(/ViewComponent$/, '')}/${m[2] ?? 'Default'}.cshtml`)));
        else {
          const ctrl = cls.replace(/Controller$/, '');
          v = tpls.find((t) => t.engine === 'razor' && norm(t.file.path).endsWith(norm(`/Views/${ctrl}/${name}.cshtml`))) ?? tpls.find((t) => t.engine === 'razor' && norm(t.file.path).endsWith(norm(`/Views/Shared/${name}.cshtml`)));
        }
        link(f.path, text, m.index!, v);
      }
    }
    if (/\.php$/i.test(f.path) && !/\.blade\.php$/i.test(f.path)) {
      if (anyBlade) for (const m of text.matchAll(/\b(?:view|View::make|->view)\s*\(\s*['"]([\w.:\/-]+)['"]/g)) link(f.path, text, m.index!, findView(m[1], anyBlade));
      if (anyJinja) for (const m of text.matchAll(/->\s*(?:render|renderView|renderBlock)\s*\(\s*['"]([^'"]+\.twig)['"]|#\[Template\(\s*['"]([^'"]+)['"]/g)) link(f.path, text, m.index!, findView(m[1] ?? m[2], anyJinja));
    }
    if (/\.pyw?$/i.test(f.path) && anyJinja) {
      for (const m of text.matchAll(/\b(?:render_template|get_template|select_template|render_to_string|render_to_response)\s*\(\s*['"]([^'"]+)['"]|\b(?:render|TemplateResponse)\s*\(\s*\w+\s*,\s*['"]([^'"]+)['"]|\btemplate_name\s*=\s*['"]([^'"]+)['"]/g))
        link(f.path, text, m.index!, findView(m[1] ?? m[2] ?? m[3], anyJinja));
    }
  }

  graph.nodes.push(...added);
  graph.edges.push(...edges.values());
}
