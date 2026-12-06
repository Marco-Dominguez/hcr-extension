/**
 * «Importar dependencias» de la vista de un archivo: busca los archivos del proyecto que el archivo importa
 * y deja en el grafo solo lo que el archivo usa de ellos.
 *
 * - TypeScript / JavaScript (y Vue/Svelte/Astro): `import … from './x'`, `export … from`, `require('./x')`,
 *   `import('./x')` con rutas relativas (sin `paths` de tsconfig ni paquetes de node_modules). Un nivel.
 * - C / C++: `#include "x.h"` (no `<x>`), buscando junto al archivo y en las carpetas superiores. Dos niveles.
 * - Protobuf: `import "x.proto";` igual que los includes. Tres niveles (los tipos se encadenan).
 * - Rust: `mod x;` (x.rs o x/mod.rs) y `use crate::…` / `super::…` / `self::…` hacia archivos del crate. Un nivel.
 *
 * Nunca sale de `root` (la carpeta del workspace); sin root, solo busca en la carpeta del propio archivo.
 */
import * as path from 'path';
import { CodeGraph, SourceFile } from './analyzer/model';
import { templateEngineOf } from './analyzer/serverTemplates';
import { templateDependencies } from './templateDeps';

export type DepsLanguage = 'typescript' | 'cpp' | 'protobuf' | 'rust' | 'template';

const TS_EXT = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'vue', 'svelte', 'astro'];
const CPP_EXT = ['c', 'h', 'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'];

/** Extensiones (con punto) donde la vista ofrece «Importar dependencias». */
// (las plantillas .html de Django y .blade.php se reconocen por su contenido / nombre completo)
export const DEPS_EXTENSIONS = [...TS_EXT, ...CPP_EXT, 'proto', 'rs', 'cshtml', 'razor', 'jinja', 'jinja2', 'j2', 'twig', 'html'].map((e) => `.${e}`);

/** `text` hace falta para reconocer una plantilla de Django con extensión .html. */
export function depsLanguageOf(file: string, text = ''): DepsLanguage | undefined {
  if (templateEngineOf(file, text)) return 'template';
  const ext = path.extname(file).slice(1).toLowerCase();
  if (TS_EXT.includes(ext)) return 'typescript';
  if (CPP_EXT.includes(ext)) return 'cpp';
  if (ext === 'proto') return 'protobuf';
  if (ext === 'rs') return 'rust';
  return undefined;
}

/** C, C++ y protobuf: los lenguajes donde la vista pregunta al abrir si importar. */
export function asksOnOpen(file: string): boolean {
  const l = depsLanguageOf(file);
  return l === 'cpp' || l === 'protobuf';
}

export interface DepsOptions {
  /** Lee un archivo; undefined si no existe o no se puede leer. */
  read: (file: string) => Promise<string | undefined>;
  /** Carpeta del workspace que contiene el archivo (límite de la búsqueda). */
  root?: string;
  maxFiles?: number;
  /** Archivos más grandes se omiten (código generado). */
  maxBytes?: number;
  /** Archivos del workspace que cumplen un glob (plantillas: buscar quién las nombra). */
  find?: (glob: string) => Promise<string[]>;
}

const inside = (root: string | undefined, file: string) => {
  if (!root) return true;
  const rel = path.relative(root, file);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

/** Comentarios fuera (sin mover nada importante para estas búsquedas). */
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"'])\/\/[^\n]*/g, '$1');

/** Especificadores que importa un archivo, según su lenguaje. */
export function importSpecifiers(lang: DepsLanguage, text: string): string[] {
  if (lang === 'template') return []; // las plantillas tienen su propio buscador (templateDeps.ts)
  const src = stripComments(text);
  const out: string[] = [];
  if (lang === 'typescript') {
    for (const m of src.matchAll(/(?:\bimport|\bexport)\s+(?:type\s+)?(?:[\w*{}\s,$]+?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/g)) out.push(m[1]);
    for (const m of src.matchAll(/\b(?:require|import)\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) out.push(m[1]);
  } else if (lang === 'cpp') {
    for (const m of src.matchAll(/^[ \t]*#[ \t]*include[ \t]*"([^"]+)"/gm)) out.push(m[1]);
  } else if (lang === 'protobuf') {
    for (const m of src.matchAll(/^\s*import\s+(?:public\s+|weak\s+)?["']([^"']+\.proto)["']\s*;/gm)) out.push(m[1]);
  } else {
    for (const m of src.matchAll(/^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/gm)) out.push(`mod:${m[1]}`);
    for (const m of src.matchAll(/\buse\s+((?:crate|super|self)\s*::[^;]+);/g)) {
      const p = m[1].replace(/\s+/g, '');
      // `crate::{a::X, b}` -> crate::a, crate::b
      const brace = /^((?:crate|super|self)(?:::super)*)::\{(.*)\}$/.exec(p);
      if (brace) {
        for (const part of brace[2].split(',')) if (/^\w+/.test(part)) out.push(`use:${brace[1]}::${/^\w+/.exec(part)![0]}`);
        continue;
      }
      // prefijo (`crate` / `self` / `super::super`) + el primer módulo: `crate::billing::Invoice` -> crate::billing
      const segs = p.split('::');
      let k = 0;
      if (segs[0] === 'crate' || segs[0] === 'self') k = 1;
      else while (segs[k] === 'super') k++;
      if (segs[k] && /^\w+$/.test(segs[k])) out.push(`use:${segs.slice(0, k + 1).join('::')}`);
    }
  }
  return [...new Set(out)];
}

/** Archivos candidatos (en orden de preferencia) para un especificador importado desde `from`. */
function candidates(lang: DepsLanguage, spec: string, from: string, root: string | undefined): string[] {
  const dir = path.dirname(from);
  if (lang === 'typescript') {
    const base = path.resolve(dir, spec);
    const noJs = base.replace(/\.(m|c)?jsx?$/, '');
    const exts = ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro'];
    return [base, ...exts.map((e) => noJs + e), ...exts.map((e) => path.join(base, `index${e}`))];
  }
  if (lang === 'cpp' || lang === 'protobuf') {
    // junto al archivo y después hacia arriba, sin salir de root (sin root: solo la carpeta del archivo)
    const out: string[] = [];
    let d = dir;
    for (let k = 0; k < 8; k++) {
      out.push(path.resolve(d, spec));
      if (!root || path.resolve(d) === path.resolve(root)) break;
      const parent = path.dirname(d);
      if (parent === d || !inside(root, parent) && path.resolve(parent) !== path.resolve(root)) break;
      d = parent;
    }
    return out;
  }
  // Rust
  const stem = path.basename(from, '.rs');
  const isModRoot = stem === 'mod' || stem === 'lib' || stem === 'main';
  // carpeta donde viven los submódulos del archivo
  const subDir = isModRoot ? dir : path.join(dir, stem);
  const modFiles = (d: string, name: string) => [path.join(d, `${name}.rs`), path.join(d, name, 'mod.rs')];
  if (spec.startsWith('mod:')) return modFiles(subDir, spec.slice(4));
  const segs = spec.slice(4).split('::');
  if (segs[0] === 'crate') {
    const crateRoot = rustCrateRoot(from, root);
    return crateRoot && segs[1] ? modFiles(crateRoot, segs[1]) : [];
  }
  if (segs[0] === 'self') return segs[1] ? modFiles(subDir, segs[1]) : [];
  // super::…::x -> subir un nivel de módulo por cada super
  let d = isModRoot ? path.dirname(dir) : dir;
  let k = 1;
  for (; segs[k] === 'super'; k++) d = path.dirname(d);
  return segs[k] ? modFiles(d, segs[k]) : [];
}

/** Carpeta raíz del crate: la `src` más cercana hacia arriba (donde están lib.rs / main.rs). */
function rustCrateRoot(from: string, root: string | undefined): string | undefined {
  let d = path.dirname(from);
  for (let k = 0; k < 12; k++) {
    if (path.basename(d) === 'src') return d;
    const parent = path.dirname(d);
    if (parent === d || (root && !inside(root, parent) && path.resolve(parent) !== path.resolve(root))) break;
    d = parent;
  }
  return undefined;
}

const DEPTH: Record<DepsLanguage, number> = { typescript: 1, cpp: 2, protobuf: 3, rust: 1, template: 1 };

/** Archivos del proyecto que importa `main` (sin incluirlo), hasta la profundidad de su lenguaje. */
export async function collectDependencies(main: SourceFile, opts: DepsOptions): Promise<SourceFile[]> {
  const lang = depsLanguageOf(main.path, main.text);
  if (!lang) return [];
  if (lang === 'template') return templateDependencies(main, opts);
  const maxFiles = opts.maxFiles ?? 40;
  const maxBytes = opts.maxBytes ?? 512 * 1024;
  const key = (p: string) => path.resolve(p).toLowerCase();
  const seen = new Set([key(main.path)]);
  const out: SourceFile[] = [];
  let level: SourceFile[] = [main];
  for (let depth = 0; depth < DEPTH[lang] && level.length && out.length < maxFiles; depth++) {
    const next: SourceFile[] = [];
    for (const f of level) {
      const fl = depsLanguageOf(f.path) ?? lang;
      for (const spec of importSpecifiers(fl, f.text)) {
        for (const cand of candidates(fl, spec, f.path, opts.root)) {
          if (!inside(opts.root, cand) && opts.root) continue;
          if (seen.has(key(cand))) break;
          const text = await opts.read(cand);
          if (text === undefined) continue;
          seen.add(key(cand));
          if (text.length <= maxBytes && depsLanguageOf(cand)) {
            const nf = { path: cand, text };
            out.push(nf);
            next.push(nf);
          }
          break;
        }
        if (out.length >= maxFiles) break;
      }
      if (out.length >= maxFiles) break;
    }
    level = next;
  }
  return out;
}

/**
 * Deja el archivo principal completo y, de las dependencias, solo lo que usa directamente (llamadas, tipos,
 * herencia) más los contenedores de lo que queda (la clase de un método), con las aristas entre lo que queda.
 */
export function focusOnFile(graph: CodeGraph, mainPath: string | string[], opts: { callers?: boolean } = {}): CodeGraph {
  // el archivo y lo que es parte de él (la plantilla .html de un componente de Angular)
  const mains = new Set((Array.isArray(mainPath) ? mainPath : [mainPath]).map((p) => path.resolve(p).toLowerCase()));
  const isMain = (file: string) => mains.has(path.resolve(file).toLowerCase());
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const main = new Set(graph.nodes.filter((n) => isMain(n.file)).map((n) => n.id));
  const keep = new Set(main);
  // solo un salto desde el archivo (lo que usan las dependencias entre sí no se añade)
  for (const e of graph.edges) if (main.has(e.from) && byId.has(e.to) && e.kind !== 'member') keep.add(e.to);
  // plantillas: también quién las muestra (el controlador que hace `return View()`)
  if (opts.callers) for (const e of graph.edges) if (main.has(e.to) && byId.has(e.from) && e.kind !== 'member') keep.add(e.from);
  // contenedores (clase de un método, también la del propio archivo cuando está en el .h)
  for (const id of [...keep]) {
    let p = byId.get(id)?.parent;
    while (p && byId.has(p) && !keep.has(p)) {
      keep.add(p);
      p = byId.get(p)?.parent;
    }
  }
  const nodes = graph.nodes.filter((n) => keep.has(n.id));
  const edges = graph.edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  return { ...graph, nodes, edges };
}
