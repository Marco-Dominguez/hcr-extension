/**
 * Componentes de un solo archivo: Vue (.vue), Svelte (.svelte) y Astro (.astro).
 *
 * El código de <script> (y el frontmatter de Astro) se analiza con el compilador de
 * TypeScript. Para que posiciones y números de línea coincidan con el archivo original,
 * todo lo que no es script se sustituye por espacios conservando los saltos de línea.
 *
 * El template se representa como un bloque de entrada «template» con flechas hacia las
 * funciones del script que usa (eventos, interpolaciones) y hacia los componentes hijos.
 */
import * as path from 'path';
import { CodeEdge, CodeGraph, CodeNode, EdgeSet, Language, SourceFile } from './model';

export type Framework = 'vue' | 'svelte' | 'astro' | 'html';

export const COMPONENT_EXT = /\.(vue|svelte|astro|html)$/i;

/** `<script src>` local: ni URL absoluta ni de protocolo relativo. */
const isLocalSrc = (src: string) => !!src && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(src);

export function frameworkOf(path: string): Framework | undefined {
  const m = COMPONENT_EXT.exec(path);
  return m ? (m[1].toLowerCase() as Framework) : undefined;
}

interface Region {
  start: number;
  end: number;
}

export interface ExtractedComponent {
  framework: Framework;
  /** Texto del mismo largo que el original, con solo el código de script visible. */
  script: string;
  hasScript: boolean;
  language: Language;
  /** Región del template (o del marcado, en Svelte/Astro). */
  template?: Region;
  /** Expresiones dentro del template: [inicio, fin) absolutos. */
  expressions: Region[];
  /** Etiquetas de componentes usadas en el template: nombre + posición. */
  tags: Array<{ name: string; pos: number }>;
  /** Páginas HTML: `<script src="…">` locales (sin http/https ni //), con la posición de la etiqueta. */
  scriptSrcs: Array<{ src: string; pos: number }>;
}

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const STYLE_RE = /<style\b[^>]*>[\s\S]*?<\/style\s*>/gi;

function attr(attrs: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3]) : undefined;
}

/** ¿Es un <script> con código JS/TS? (no JSON, no plantillas, no src externo) */
function isCodeScript(attrs: string): boolean {
  if (attr(attrs, 'src')) return false;
  const type = attr(attrs, 'type');
  return !type || /^(module|text\/javascript|application\/javascript|text\/typescript|application\/typescript|text\/babel)$/i.test(type);
}

function isTsScript(attrs: string): boolean {
  const lang = attr(attrs, 'lang');
  const type = attr(attrs, 'type');
  return /^tsx?$/i.test(lang ?? '') || /typescript/i.test(type ?? '');
}

/** Copia `text` dejando visibles solo las regiones dadas. */
function mask(text: string, keep: Region[]): string {
  const out = text.split('');
  const visible = new Uint8Array(text.length);
  for (const r of keep) visible.fill(1, r.start, r.end);
  for (let i = 0; i < out.length; i++) if (!visible[i] && out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  return out.join('');
}

export function extractComponent(path: string, text: string): ExtractedComponent {
  const framework = frameworkOf(path) ?? 'vue';
  const keep: Region[] = [];
  const blocked: Region[] = []; // script/style: no son template
  let ts = framework === 'astro'; // el frontmatter y los <script> de Astro son TS

  if (framework === 'astro') {
    const fm = /^(\s*)---[^\S\r\n]*\r?\n([\s\S]*?)\r?\n---/.exec(text);
    if (fm) {
      const start = fm.index + fm[1].length + fm[0].slice(fm[1].length).indexOf('\n') + 1;
      keep.push({ start, end: start + fm[2].length });
      blocked.push({ start: fm.index, end: fm.index + fm[0].length });
    }
  }

  const scriptSrcs: Array<{ src: string; pos: number }> = [];
  SCRIPT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SCRIPT_RE.exec(text))) {
    const attrs = m[1];
    const bodyStart = m.index + m[0].indexOf('>') + 1;
    blocked.push({ start: m.index, end: m.index + m[0].length });
    const src = attr(attrs, 'src');
    if (framework === 'html' && src && isLocalSrc(src)) scriptSrcs.push({ src: src.split(/[?#]/)[0], pos: m.index });
    if (!isCodeScript(attrs)) continue;
    keep.push({ start: bodyStart, end: bodyStart + m[2].length });
    if (isTsScript(attrs)) ts = true;
  }
  STYLE_RE.lastIndex = 0;
  while ((m = STYLE_RE.exec(text))) blocked.push({ start: m.index, end: m.index + m[0].length });

  // --- template
  let template: Region | undefined;
  if (framework === 'vue') {
    const open = /<template\b[^>]*>/i.exec(text);
    if (open) {
      const start = open.index + open[0].length;
      const end = text.lastIndexOf('</template>');
      if (end > start) template = { start, end };
    }
  } else {
    // Svelte/Astro: el marcado es todo lo que no es script, style ni frontmatter
    const sorted = [...blocked].sort((a, b) => a.start - b.start);
    let first = -1;
    let last = -1;
    let pos = 0;
    for (const b of [...sorted, { start: text.length, end: text.length }]) {
      if (text.slice(pos, b.start).trim()) {
        if (first < 0) first = pos + (text.slice(pos, b.start).length - text.slice(pos, b.start).trimStart().length);
        last = b.start - (text.slice(pos, b.start).length - text.slice(pos, b.start).trimEnd().length);
      }
      pos = Math.max(pos, b.end);
    }
    if (first >= 0 && last > first) template = { start: first, end: last };
  }

  const inBlocked = (i: number) => blocked.some((b) => i >= b.start && i < b.end);
  const expressions: Region[] = [];
  const tags: Array<{ name: string; pos: number }> = [];
  if (template) {
    const t = text.slice(template.start, template.end);
    const off = template.start;
    const add = (start: number, end: number) => {
      if (!inBlocked(off + start)) expressions.push({ start: off + start, end: off + end });
    };
    let e: RegExpExecArray | null;
    if (framework === 'vue') {
      const mustache = /\{\{([\s\S]*?)\}\}/g;
      while ((e = mustache.exec(t))) add(e.index + 2, e.index + 2 + e[1].length);
      const directive = /\s(?:@|:|v-|#)[\w:.\-[\]]*\s*=\s*("([^"]*)"|'([^']*)')/g;
      while ((e = directive.exec(t))) {
        const v = e[2] ?? e[3] ?? '';
        const s = e.index + e[0].length - e[1].length + 1;
        add(s, s + v.length);
      }
    } else if (framework === 'html') {
      // manejadores en línea (onclick="…"), Alpine.js (@click, x-on:, x-data, x-init, :attr, x-model…) y htmx (hx-on:…)
      const handler = /\s(on[a-z]+|@[\w:.\-]+|x-[\w:.\-]+|:[\w.\-]+|hx-on[\w:.\-]*)\s*=\s*("([^"]*)"|'([^']*)')/gi;
      while ((e = handler.exec(t))) {
        const v = e[3] ?? e[4] ?? '';
        const s = e.index + e[0].length - e[2].length + 1;
        add(s, s + v.length);
      }
    } else {
      // {expresión} en Svelte y Astro (un nivel de llaves anidadas)
      const brace = /\{((?:[^{}]|\{[^{}]*\})*)\}/g;
      while ((e = brace.exec(t))) add(e.index + 1, e.index + 1 + e[1].length);
    }
    const tag = /<([A-Z][\w.]*|[a-z][a-z0-9]*(?:-[a-z0-9]+)+)(?=[\s/>])/g;
    if (framework !== 'html') while ((e = tag.exec(t))) if (!inBlocked(off + e.index)) tags.push({ name: e[1], pos: off + e.index });
  }

  return {
    framework,
    script: mask(text, keep),
    hasScript: keep.some((r) => text.slice(r.start, r.end).trim().length > 0),
    language: ts ? 'typescript' : 'javascript',
    template,
    expressions,
    tags,
    scriptSrcs,
  };
}

/** `order-row` -> `OrderRow`; `OrderRow` se queda igual. */
export function componentName(tagOrFile: string): string {
  const base = tagOrFile.replace(/\\/g, '/').split('/').pop()!.replace(COMPONENT_EXT, '');
  return base
    .split(/[-_.]/)
    .filter(Boolean)
    .map((p) => p[0].toUpperCase() + p.slice(1))
    .join('');
}

function lineAt(text: string, pos: number): number {
  let n = 0;
  for (let i = 0; i < pos && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * Añade al grafo un bloque «template» por componente, con flechas hacia las funciones
 * del script que usa y hacia los componentes hijos. Quita los que quedan aislados.
 */
export function addTemplateNodes(
  graph: CodeGraph,
  components: Array<{ path: string; text: string; info: ExtractedComponent }>,
): void {
  const edges = new EdgeSet();
  const added: CodeNode[] = [];
  const templateIdOf = new Map<string, string>(); // NombreComponente -> id
  const pages = new Set<string>(); // páginas HTML con bloque

  for (const c of components) {
    if (!c.info.template) continue;
    const { start, end } = c.info.template;
    const line = lineAt(c.text, start);
    const endLine = lineAt(c.text, end);
    const lines = c.text.replace(/\r/g, '').split('\n').slice(line, endLine + 1);
    const base = c.path.replace(/\\/g, '/').split('/').pop()!;
    const node: CodeNode = {
      id: `${c.path}#<template>`,
      name: '<template>',
      label: c.info.framework === 'html' ? `▶ ${base}` : `${componentName(c.path)} · template`,
      kind: 'function',
      file: c.path,
      language: c.info.language,
      line,
      endLine,
      code: lines.join('\n').replace(/\s+$/, ''),
      signature: c.info.framework === 'html' ? `${base} — página HTML` : `${base} — template (${c.info.framework})`,
    };
    added.push(node);
    if (c.info.framework === 'html') pages.add(node.id);
    else templateIdOf.set(componentName(c.path), node.id);
  }

  for (const c of components) {
    const tid = `${c.path}#<template>`;
    const isPage = pages.has(tid);
    if (!isPage && !templateIdOf.has(componentName(c.path))) continue;
    // funciones del script del mismo archivo (en una página, también las de sus <script src> locales)
    const key = (p: string) => path.resolve(p).toLowerCase();
    const srcFiles = new Map(c.info.scriptSrcs.map((s) => [key(path.resolve(path.dirname(c.path), s.src)), s.pos]));
    const own = (file: string) => file === c.path || (isPage && srcFiles.has(key(file)));
    const byName = new Map<string, string>();
    for (const n of graph.nodes) {
      if (!own(n.file) || n.name === '<module>') continue;
      if (n.kind === 'function' || (n.kind === 'method' && !byName.has(n.name))) {
        if (n.file === c.path || !byName.has(n.name)) byName.set(n.name, n.id);
      }
    }
    if (isPage) {
      // la página ejecuta el código de nivel superior de sus scripts (en línea y src)
      const base = c.path.replace(/\\/g, '/').split('/').pop()!;
      for (const n of graph.nodes) {
        if (n.name !== '<module>') continue;
        if (n.file === c.path) {
          n.label = `${base} · <script>`;
          edges.add(tid, n.id, 'call', n.line);
        } else if (srcFiles.has(key(n.file))) edges.add(tid, n.id, 'call', lineAt(c.text, srcFiles.get(key(n.file))!));
      }
    }
    for (const r of c.info.expressions) {
      const expr = c.text.slice(r.start, r.end);
      const id = /[A-Za-z_$][\w$]*/g;
      let m: RegExpExecArray | null;
      while ((m = id.exec(expr))) {
        if (expr[m.index - 1] === '.' && !/(^|[^\w$])this\.$/.test(expr.slice(0, m.index))) continue;
        const target = byName.get(m[0]);
        if (target) edges.add(tid, target, 'call', lineAt(c.text, r.start + m.index));
      }
    }
    // componentes hijos usados en el template
    for (const t of c.info.tags) {
      const child = templateIdOf.get(componentName(t.name));
      if (child && child !== tid) edges.add(tid, child, 'call', lineAt(c.text, t.pos));
    }
  }

  const newEdges: CodeEdge[] = edges.values();
  const connected = new Set<string>();
  for (const e of newEdges) {
    connected.add(e.from);
    connected.add(e.to);
  }
  graph.nodes.push(...added.filter((n) => connected.has(n.id)));
  graph.edges.push(...newEdges);
}

/**
 * Páginas HTML: los `<script src="…">` locales que aún no están en la lista (`/js/app.js` se busca desde `root`).
 * Nunca sale de `root`; `read` devuelve undefined si el archivo no existe.
 */
export async function htmlScriptFiles(
  files: SourceFile[],
  read: (file: string) => Promise<string | undefined>,
  rootOf: (file: string) => string | undefined = () => undefined,
): Promise<SourceFile[]> {
  const key = (p: string) => path.resolve(p).toLowerCase();
  const have = new Set(files.map((f) => key(f.path)));
  const out: SourceFile[] = [];
  for (const f of files) {
    if (frameworkOf(f.path) !== 'html') continue;
    const root = rootOf(f.path);
    for (const s of extractComponent(f.path, f.text).scriptSrcs) {
      if (!/\.(m|c)?[jt]sx?$/i.test(s.src)) continue;
      const p = s.src.startsWith('/') ? (root ? path.join(root, s.src) : undefined) : path.resolve(path.dirname(f.path), s.src);
      if (!p || have.has(key(p))) continue;
      if (root) {
        const rel = path.relative(root, p);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
      }
      const text = await read(p);
      if (text === undefined) continue;
      have.add(key(p));
      out.push({ path: p, text });
    }
  }
  return out;
}
