/* Caso en línea: páginas HTML (carga de <script src> y vista de un solo archivo) */
import * as path from 'path';
import { analyze, htmlScriptFiles } from '../../analyzer';
import { focusOnFile } from '../../dependencies';
import { check, expectEdge } from '../expect';

export const title = 'HTML: <script src> locales, raíz del sitio y vista de la página';

export async function run() {
  const root = path.resolve('/web');
  const p = (f: string) => path.join(root, f);
  const page = {
    path: p('pages/shop.html'),
    text: `<html><head>
<script src="https://cdn.example.com/lib.js"></script>
<script src="//cdn.example.com/other.js"></script>
<script src="../js/app.js?v=3"></script>
<script src="/js/util.js"></script>
<script src="../../outside.js"></script>
</head>
<body><button onclick="buy()">Comprar</button></body></html>
`,
  };
  const disk = new Map(
    [
      [p('js/app.js'), 'function buy() { log(); }\nfunction notUsed() {}\n'],
      [p('js/util.js'), 'function log() {}\n'],
      [path.resolve(root, '../outside.js'), 'function x() {}\n'],
    ].map(([k, v]) => [k.toLowerCase(), v]),
  );
  const read = async (f: string) => disk.get(path.resolve(f).toLowerCase());
  const scripts = await htmlScriptFiles([page], read, () => root);
  const names = scripts.map((s) => path.relative(root, s.path).replace(/\\/g, '/')).sort();
  check(names.join() === 'js/app.js,js/util.js', `solo scripts locales dentro del workspace (${names.join(', ')})`);
  const noRoot = await htmlScriptFiles([page], read);
  // sin workspace: las rutas relativas que nombra la página sí (es lo que cargaría el navegador), /js/… no
  check(!noRoot.some((s) => /util\.js$/.test(s.path)) && noRoot.some((s) => /app\.js$/.test(s.path)), 'sin workspace, /js/util.js no se busca');

  // vista de la página: todo lo suyo y, de los scripts, solo lo que usa
  const g = focusOnFile(analyze([page, ...scripts]), page.path);
  expectEdge(g, '▶ shop.html', 'buy', 'call');
  check(!g.nodes.some((n) => n.label === 'notUsed'), 'de los scripts solo se muestra lo que usa la página');
  check(!g.nodes.some((n) => n.label === 'log'), 'ni lo que usan los scripts entre sí');

  // una plantilla de Angular no es una página
  const ng = analyze([
    { path: p('a/x.component.ts'), text: "@Component({ selector: 'app-x', templateUrl: './x.component.html' })\nexport class X { go() {} }\n" },
    { path: p('a/x.component.html'), text: '<button (click)="go()" onclick="go()">x</button>\n' },
  ]);
  check(ng.nodes.some((n) => n.label === 'X · template') && !ng.nodes.some((n) => n.label === '▶ x.component.html'), 'el .html de templateUrl sigue siendo plantilla de Angular');
}
