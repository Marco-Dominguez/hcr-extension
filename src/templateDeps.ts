/**
 * «Importar dependencias» de una plantilla de servidor abierta sola: busca lo que hace falta para enlazarla, por la
 * convención de cada framework y, donde no hay convención, buscando en el workspace (`find`) los archivos que la nombran.
 *
 * - Razor: parciales y componentes que usa, su code-behind (`X.razor.cs`, `X.cshtml.cs`), el tipo de `@model`, los de
 *   `@inject` (y sus implementaciones), el controlador de su carpeta (`Views/Cart/` -> CartController) y los de
 *   `asp-controller`, los view components; las vistas compartidas: los controladores que la nombran.
 * - Blade: vistas y componentes por su nombre desde `resources/views`, las clases de `<x-componente>`, `routes/*.php` y los
 *   controladores de las rutas que usa, los que llaman a `view('esta.vista')` y los modelos con los métodos que llama.
 * - Jinja / Django / Twig: plantillas que incluye o extiende, el código que la renderiza, los `urls.py` (y su views.py) de
 *   las rutas que usa, y los filtros y tags propios.
 *
 * Nunca sale de `root`; cada búsqueda lee como mucho `SCAN` archivos.
 */
import * as path from 'path';
import { SourceFile } from './analyzer/model';
import { templateSummary } from './analyzer/serverTemplates';

export interface TemplateDepsOptions {
  read: (file: string) => Promise<string | undefined>;
  /** Archivos del workspace que cumplen un glob (relativo a la raíz). */
  find?: (glob: string) => Promise<string[]>;
  root?: string;
  maxFiles?: number;
  maxBytes?: number;
}

const SCAN = 300;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const studly = (s: string) => s.split(/[-_.]/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');

export async function templateDependencies(main: SourceFile, opts: TemplateDepsOptions): Promise<SourceFile[]> {
  const s = templateSummary(main);
  if (!s) return [];
  const maxFiles = opts.maxFiles ?? 40;
  const maxBytes = opts.maxBytes ?? 512 * 1024;
  const key = (p: string) => path.resolve(p).toLowerCase();
  const seen = new Set([key(main.path)]);
  const out: SourceFile[] = [];
  const texts = new Map<string, string | undefined>();
  const inside = (p: string) => {
    if (!opts.root) return path.dirname(key(p)) === path.dirname(key(main.path));
    const rel = path.relative(opts.root, p);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  const read = async (p: string) => {
    const k = key(p);
    if (!texts.has(k)) texts.set(k, inside(p) ? await opts.read(p) : undefined);
    return texts.get(k);
  };
  const full = () => out.length >= maxFiles;
  /** Añade un archivo si existe; devuelve su texto. */
  const add = async (p: string | undefined) => {
    if (!p || full()) return undefined;
    const text = await read(p);
    if (text === undefined) return undefined;
    if (!seen.has(key(p)) && text.length <= maxBytes) {
      seen.add(key(p));
      out.push({ path: path.resolve(p), text });
    }
    return text;
  };
  const find = async (glob: string) => (opts.find ? (await opts.find(glob)).slice(0, SCAN) : []);
  /** Añade el primero que exista de los que cumplen el glob (con preferencia por los más cercanos al archivo). */
  const addFirst = async (glob: string) => {
    const dir = path.dirname(key(main.path));
    const found = (await find(glob)).sort((a, b) => near(b, dir) - near(a, dir));
    for (const f of found) if (await add(f)) return f;
    return undefined;
  };
  /** Añade los archivos del glob cuyo texto cumple `re`. */
  const grep = async (glob: string, re: RegExp, limit = 6) => {
    let n = 0;
    for (const f of await find(glob)) {
      if (full() || n >= limit) break;
      const text = await read(f);
      if (text !== undefined && re.test(text)) {
        await add(f);
        n++;
      }
    }
  };

  if (s.engine === 'razor') {
    await add(main.path + '.cs'); // code-behind: Index.cshtml.cs, Counter.razor.cs
    for (const v of s.views) await addFirst(/\.(cshtml|razor)$/i.test(v) ? `**/${v.replace(/^~?\//, '')}` : `**/${v}.cshtml`);
    for (const c of s.components) {
      await addFirst(`**/${c}.razor`);
      await addFirst(`**/${c}.razor.cs`);
    }
    for (const t of s.types) {
      // por el nombre del archivo; si no, el archivo que declara el tipo
      let f = await addFirst(`**/${t}.cs`);
      if (!f) {
        const decl = new RegExp(`\\b(interface|class|record|struct)\\s+${esc(t)}\\b`);
        for (const c of await find('**/*.cs')) if (decl.test((await read(c)) ?? '') && (await add(c))) {
          f = c;
          break;
        }
      }
      const text = f ? await read(f) : undefined;
      if (text && new RegExp(`\\binterface\\s+${esc(t)}\\b`).test(text)) await grep('**/*.cs', new RegExp(`class\\s+\\w+[^{;]*:[^{;]*\\b${esc(t)}\\b`), 2);
    }
    const p = main.path.replace(/\\/g, '/');
    const vc = /\/Components\/(\w+)\/[^/]+\.cshtml$/i.exec(p);
    if (vc) await addFirst(`**/${vc[1]}ViewComponent.cs`);
    else {
      const views = /\/Views\/(\w+)\/[^/]+\.cshtml$/i.exec(p);
      if (views && views[1].toLowerCase() !== 'shared') await addFirst(`**/${views[1]}Controller.cs`);
      else if (/\.cshtml$/i.test(p)) await grep('**/*Controller.cs', new RegExp(`(View|PartialView)\\s*\\(\\s*"${esc(s.keys[0])}"`), 3);
    }
    for (const c of s.controllers) await addFirst(`**/${c}Controller.cs`);
    for (const c of s.viewComponents) await addFirst(`**/${c}ViewComponent.cs`);
  } else if (s.engine === 'blade') {
    const p = main.path.replace(/\\/g, '/');
    const i = p.toLowerCase().lastIndexOf('/resources/views/');
    const viewsRoot = i >= 0 ? p.slice(0, i + 17) : path.dirname(p) + '/';
    const project = i >= 0 ? p.slice(0, i) : path.dirname(p);
    const viewFile = (name: string) => viewsRoot + name.replace(/::/g, '.').replace(/\./g, '/') + '.blade.php';
    for (const v of s.views) await add(viewFile(v));
    for (const c of s.components) {
      await add(viewFile(`components.${c}`));
      await add(`${project}/app/View/Components/${c.split('.').map(studly).join('/')}.php`);
    }
    // rutas con nombre -> archivo de rutas y controlador
    const uses = new Map<string, string>();
    const routeFiles = ['web', 'api'].map((r) => `${project}/routes/${r}.php`);
    for (const rf of s.routes.length || s.controllers.length ? routeFiles : []) {
      const text = await read(rf);
      if (!text) continue;
      for (const u of text.matchAll(/^\s*use\s+([\w\\]+)\s*;/gm)) uses.set(u[1].split('\\').pop()!, u[1]);
      const named = s.routes.filter((r) => text.includes(`'${r}'`) || text.includes(`"${r}"`));
      if (!named.length) continue;
      await add(rf);
      for (const st of text.split(/;\s*/))
        if (named.some((r) => st.includes(`'${r}'`) || st.includes(`"${r}"`))) {
          const h = /\\?([\w\\]+)::class/.exec(st) ?? /['"]\\?([\w\\]+)@\w+['"]/.exec(st);
          if (h) s.controllers.push(h[1].split('\\').pop()!);
        }
    }
    for (const c of [...new Set(s.controllers)]) {
      const fqn = uses.get(c);
      if (!(fqn && (await add(`${project}/${fqn.replace(/^App\\/, 'app/').replace(/\\/g, '/')}.php`)))) await addFirst(`**/${c}.php`);
    }
    // quién la muestra y los modelos con los métodos que llama
    const k = esc(s.keys[0]);
    await grep('**/app/Http/Controllers/**/*.php', new RegExp(`view\\s*\\(\\s*['"]${k}['"]`), 4);
    await grep('**/app/View/Components/**/*.php', new RegExp(`view\\s*\\(\\s*['"]${k}['"]`), 2);
    for (const m of s.methods.slice(0, 8)) await grep('**/app/Models/**/*.php', new RegExp(`function\\s+${esc(m)}\\s*\\(`), 1);
  } else {
    const twig = /\.twig$/i.test(main.path);
    for (const v of s.views) await addFirst(twig ? `**/templates/${v}` : `**/templates/${v}`);
    const k = esc(s.keys[0]);
    if (twig) {
      await grep('**/src/**/*.php', new RegExp(`['"]${k}['"]`), 4);
      for (const r of s.routes) await grep('**/src/Controller/**/*.php', new RegExp(`name\\s*[:=]\\s*['"]${esc(r)}['"]`), 1);
      for (const f of s.filters) await grep('**/src/Twig/**/*.php', new RegExp(`['"]${esc(f)}['"]`), 1);
    } else {
      await grep('**/*.py', new RegExp(`['"]${k}['"]`), 4);
      for (const r of s.routes) {
        const last = esc(r.split(/[:.]/).pop()!);
        const before = out.length;
        await grep('**/urls.py', new RegExp(`name\\s*=\\s*['"]${last}['"]`), 1);
        for (const u of out.slice(before)) await add(path.join(path.dirname(u.path), 'views.py'));
        if (out.length === before) await grep('**/*.py', new RegExp(`def\\s+${last}\\s*\\(`), 1); // Flask: url_for('función')
      }
      for (const f of [...s.filters, ...s.tags]) await grep('**/*.py', new RegExp(`(@register\\.\\w+|template_filter|filters\\[)[\\s\\S]{0,120}\\b${esc(f)}\\b`), 1);
    }
  }
  return out;
}

/** Cuántos segmentos de carpeta comparte `file` con `dir` (para preferir lo más cercano). */
function near(file: string, dir: string): number {
  const a = path.dirname(file.toLowerCase()).split(/[\\/]/);
  const b = dir.split(/[\\/]/);
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}
