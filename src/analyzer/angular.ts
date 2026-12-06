/**
 * Angular: plantillas de los componentes (`template: \`…\`` en el decorador o `templateUrl: './x.html'`).
 *
 * El TypeScript de los componentes lo analiza tsAnalyzer como cualquier clase. Aquí se añade, por componente,
 * un bloque «Componente · template» (como en Vue) con flechas hacia:
 * - los métodos de su clase que usa la plantilla: `(click)="save()"`, `{{ total() }}`, `[disabled]="isBusy()"`,
 *   `*ngIf="…"`, `@if (…)`, `@for (… of items(); …)`, `@let x = …;`…
 * - los componentes hijos por su selector (`<app-cart-item>`): a su plantilla, o a su clase si no tiene;
 * - las directivas de atributo (`[appHighlight]`, `appTooltip="…"`): a su clase;
 * - los pipes (`| money`): al `transform` de la clase `@Pipe({ name: 'money' })`.
 *
 * Los .html solo se usan si algún componente los nombra en `templateUrl` (ver `angularTemplateFiles`).
 */
import * as path from 'path';
import { CodeEdge, CodeGraph, CodeNode, EdgeSet, SourceFile } from './model';

export const HTML_RE = /\.html?$/i;

interface Decorated {
  kind: 'Component' | 'Directive' | 'Pipe';
  className: string;
  file: string;
  selector?: string;
  pipeName?: string;
  /** plantilla en línea: posición dentro del .ts */
  inline?: { start: number; end: number };
  templateUrl?: string;
}

const lineAt = (text: string, pos: number) => {
  let n = 0;
  for (let i = 0; i < pos && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};

/** Valor de una propiedad de texto del objeto del decorador: `selector: 'app-x'`. */
function stringProp(obj: string, name: string): string | undefined {
  const m = new RegExp(`\\b${name}\\s*:\\s*(['"\`])([^'"\`]*)\\1`).exec(obj);
  return m?.[2];
}

/** Fin del objeto `{ … }` que empieza en `open` (respeta cadenas y plantillas). */
function objectEnd(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return text.length;
}

/** Clases decoradas con @Component / @Directive / @Pipe de un archivo TS. */
function decoratedClasses(file: SourceFile): Decorated[] {
  const out: Decorated[] = [];
  const text = file.text;
  const re = /@(Component|Directive|Pipe)\s*\(\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const open = m.index + m[0].length - 1;
    const end = objectEnd(text, open);
    const obj = text.slice(open, end);
    const cls = /\bclass\s+([A-Za-z_$][\w$]*)/.exec(text.slice(end));
    if (!cls) continue;
    const d: Decorated = { kind: m[1] as Decorated['kind'], className: cls[1], file: file.path };
    d.selector = stringProp(obj, 'selector');
    if (d.kind === 'Pipe') d.pipeName = stringProp(obj, 'name');
    if (d.kind === 'Component') {
      d.templateUrl = stringProp(obj, 'templateUrl');
      const t = /\btemplate\s*:\s*(['"`])/.exec(obj);
      if (t) {
        const q = t[1];
        const start = open + t.index + t[0].length;
        let i = start;
        for (; i < text.length && text[i] !== q; i++) if (text[i] === '\\') i++;
        d.inline = { start, end: i };
      }
    }
    out.push(d);
    re.lastIndex = end;
  }
  return out;
}

/** .html que algún componente de `files` usa como templateUrl (rutas absolutas en minúsculas). */
export function angularTemplatePaths(files: SourceFile[]): Set<string> {
  const out = new Set<string>();
  for (const f of files)
    if (isAngular(f)) for (const d of decoratedClasses(f)) if (d.templateUrl) out.add(path.resolve(path.dirname(f.path), d.templateUrl).toLowerCase());
  return out;
}

const isAngular = (f: SourceFile) => /\.(m|c)?tsx?$/i.test(f.path) && /@(Component|Directive|Pipe)\s*\(/.test(f.text);

/**
 * .html de las plantillas (`templateUrl`) de los componentes de `files` que aún no están en la lista.
 * `read` devuelve undefined si el archivo no existe.
 */
export async function angularTemplateFiles(files: SourceFile[], read: (file: string) => Promise<string | undefined>): Promise<SourceFile[]> {
  const have = new Set(files.map((f) => path.resolve(f.path).toLowerCase()));
  const out: SourceFile[] = [];
  for (const f of files) {
    if (!isAngular(f)) continue;
    for (const d of decoratedClasses(f)) {
      if (!d.templateUrl || !HTML_RE.test(d.templateUrl)) continue;
      const p = path.resolve(path.dirname(f.path), d.templateUrl);
      if (have.has(p.toLowerCase())) continue;
      const text = await read(p);
      if (text === undefined) continue;
      have.add(p.toLowerCase());
      out.push({ path: p, text });
    }
  }
  return out;
}

interface Region {
  start: number;
  end: number;
}

/** Expresiones de una plantilla de Angular (posiciones dentro de `html`). */
function templateExpressions(html: string): { exprs: Region[]; tags: Array<{ name: string; pos: number }>; attrs: Array<{ name: string; pos: number }> } {
  const exprs: Region[] = [];
  const tags: Array<{ name: string; pos: number }> = [];
  const attrs: Array<{ name: string; pos: number }> = [];
  // comentarios fuera, conservando posiciones
  const src = html.replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, ' '));
  for (const m of src.matchAll(/\{\{([\s\S]*?)\}\}/g)) exprs.push({ start: m.index! + 2, end: m.index! + 2 + m[1].length });
  // bloques de control: @if (…) / @else if (…) / @for (…) / @switch (…) / @case (…) / @defer (…)
  for (const m of src.matchAll(/@(?:if|else\s+if|for|switch|case|defer)\s*\(/g)) {
    let depth = 1;
    let i = m.index! + m[0].length;
    const start = i;
    for (; i < src.length && depth; i++) if (src[i] === '(') depth++;
    else if (src[i] === ')') depth--;
    exprs.push({ start, end: i - 1 });
  }
  for (const m of src.matchAll(/@let\s+[\w$]+\s*=([^;]*);/g)) exprs.push({ start: m.index! + m[0].length - 1 - m[1].length, end: m.index! + m[0].length - 1 });
  // etiquetas y sus atributos
  for (const t of src.matchAll(/<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    tags.push({ name: t[1].toLowerCase(), pos: t.index! });
    const attrsStart = t.index! + 1 + t[1].length;
    for (const a of t[2].matchAll(/([^\s=/>]+)(?:\s*=\s*("([^"]*)"|'([^']*)'))?/g)) {
      const name = a[1];
      const pos = attrsStart + a.index!;
      const plain = name.replace(/^\[\(|\)\]$/g, '').replace(/^[[(*]|[\])]$/g, '').replace(/^(bind|on|bindon)-/, '');
      attrs.push({ name: plain.split('.')[0].toLowerCase(), pos });
      const value = a[3] ?? a[4];
      if (value === undefined) continue;
      const vStart = pos + a[0].indexOf(a[2]) + 1;
      if (/^(\[|\(|\*|bind-|on-|bindon-)/.test(name)) exprs.push({ start: vStart, end: vStart + value.length });
    }
  }
  return { exprs, tags, attrs };
}

/** Añade los bloques de plantilla de Angular y sus flechas. */
export function addAngularTemplates(graph: CodeGraph, tsFiles: SourceFile[], htmlFiles: SourceFile[]): void {
  const decorated = tsFiles.filter(isAngular).flatMap(decoratedClasses);
  if (!decorated.length) return;
  const htmlByPath = new Map(htmlFiles.map((f) => [path.resolve(f.path).toLowerCase(), f]));
  const tsByPath = new Map(tsFiles.map((f) => [f.path, f]));
  const classNode = (d: Decorated) => graph.nodes.find((n) => n.file === d.file && n.kind === 'class' && n.name === d.className);

  const edges = new EdgeSet();
  const added: CodeNode[] = [];
  type Tpl = { d: Decorated; node: CodeNode; text: string; offset: number; html: string };
  const templates: Tpl[] = [];
  for (const d of decorated) {
    if (d.kind !== 'Component') continue;
    let file: string, text: string, offset: number, html: string;
    if (d.inline) {
      text = tsByPath.get(d.file)!.text;
      file = d.file;
      offset = d.inline.start;
      html = text.slice(d.inline.start, d.inline.end);
    } else if (d.templateUrl) {
      const f = htmlByPath.get(path.resolve(path.dirname(d.file), d.templateUrl).toLowerCase());
      if (!f) continue;
      file = f.path;
      text = f.text;
      offset = 0;
      html = f.text;
    } else continue;
    const line = lineAt(text, offset);
    const endLine = lineAt(text, offset + html.length);
    const node: CodeNode = {
      id: `${file}#<template:${d.className}>`,
      name: '<template>',
      label: `${d.className} · template`,
      kind: 'function',
      file,
      language: 'typescript',
      line,
      endLine,
      code: text.replace(/\r/g, '').split('\n').slice(line, endLine + 1).join('\n').replace(/\s+$/, ''),
      signature: `${path.basename(file)} — template (Angular)`,
    };
    added.push(node);
    templates.push({ d, node, text, offset, html });
  }

  // selector -> destino (plantilla del componente o clase de la directiva)
  const bySelector = new Map<string, string>();
  const byAttr = new Map<string, string>();
  const pipes = new Map<string, string>();
  for (const d of decorated) {
    const cls = classNode(d);
    const target = templates.find((t) => t.d === d)?.node.id ?? cls?.id;
    if (d.kind === 'Pipe' && d.pipeName && cls) {
      const transform = graph.nodes.find((n) => n.parent === cls.id && n.name === 'transform');
      pipes.set(d.pipeName, transform?.id ?? cls.id);
    }
    if (!d.selector || !target) continue;
    for (const part of d.selector.split(',')) {
      const s = part.trim();
      const el = /^([a-zA-Z][\w-]*)/.exec(s);
      if (el) bySelector.set(el[1].toLowerCase(), target);
      for (const a of s.matchAll(/\[([\w-]+)\]/g)) byAttr.set(a[1].toLowerCase(), cls?.id ?? target);
    }
  }

  for (const t of templates) {
    const cls = classNode(t.d);
    const members = new Map<string, string>();
    if (cls)
      for (const n of graph.nodes)
        if (n.parent === cls.id && (n.kind === 'method' || n.kind === 'function')) members.set(n.name.replace(/^(get|set) /, ''), n.id);
    const { exprs, tags, attrs } = templateExpressions(t.html);
    const at = (pos: number) => lineAt(t.text, t.offset + pos);
    for (const r of exprs) {
      const expr = t.html.slice(r.start, r.end);
      for (const m of expr.matchAll(/[A-Za-z_$][\w$]*/g)) {
        const before = expr.slice(0, m.index);
        if (/\.\s*$/.test(before) && !/(^|[^\w$])this\s*\.\s*$/.test(before)) continue;
        // `| nombre`: pipe (no `||`)
        if (/(^|[^|])\|\s*$/.test(before)) {
          const p = pipes.get(m[0]);
          if (p) edges.add(t.node.id, p, 'call', at(r.start + m.index!));
          continue;
        }
        const target = members.get(m[0]);
        if (target) edges.add(t.node.id, target, 'call', at(r.start + m.index!));
      }
    }
    for (const tag of tags) {
      const child = bySelector.get(tag.name);
      if (child && child !== t.node.id) edges.add(t.node.id, child, child.includes('#<template:') ? 'call' : 'uses', at(tag.pos));
    }
    for (const a of attrs) {
      const dir = byAttr.get(a.name);
      if (dir && dir !== cls?.id) edges.add(t.node.id, dir, 'uses', at(a.pos));
    }
  }

  const newEdges: CodeEdge[] = edges.values();
  graph.nodes.push(...added);
  graph.edges.push(...newEdges);
}
