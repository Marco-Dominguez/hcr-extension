/* Caso: «Importar dependencias» de una plantilla de servidor abierta sola (sobre samples/razor, blade y django) */
import * as fs from 'fs';
import * as path from 'path';
import { analyze } from '../../analyzer';
import { collectDependencies, depsLanguageOf, focusOnFile } from '../../dependencies';
import { check, expectEdge } from '../expect';

export const title = 'Importar dependencias de plantillas: Razor, Blade y Django (vista abierta sola)';

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** Glob mínimo como el de VS Code: `**` cualquier carpeta, `*` dentro de un segmento. */
function globRe(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += glob[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

async function open(sample: string, file: string) {
  const root = path.resolve(__dirname, '../../samples', sample);
  const all = walk(root);
  const main = { path: path.join(root, file), text: fs.readFileSync(path.join(root, file), 'utf8') };
  const deps = await collectDependencies(main, {
    root,
    read: async (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined),
    find: async (glob) => all.filter((f) => globRe(glob).test(path.relative(root, f).replace(/\\/g, '/'))),
  });
  const names = deps.map((d) => path.relative(root, d.path).replace(/\\/g, '/'));
  const g = focusOnFile(analyze([main, ...deps]), main.path, { callers: true });
  return { names, g };
}

export async function run() {
  check(depsLanguageOf('x/cart.html', '{% extends "b.html" %}') === 'template' && depsLanguageOf('x/page.html', '<p></p>') === undefined, 'un .html es plantilla solo si tiene {% %}');

  // --- Razor: la vista del controlador
  const r = await open('razor', 'Views/Cart/Index.cshtml');
  for (const f of ['Controllers/CartController.cs', 'Models/CartViewModel.cs', 'Services/CartService.cs', 'Views/Shared/_Summary.cshtml', 'ViewComponents/MiniCartViewComponent.cs'])
    check(r.names.includes(f), `Razor: trae ${f}`);
  expectEdge(r.g, 'CartController.Index', '▶ Index.cshtml', 'call');
  expectEdge(r.g, '▶ Index.cshtml', 'CartViewModel.Total', 'call');
  expectEdge(r.g, '▶ Index.cshtml', 'CartService.Currency', 'call');
  expectEdge(r.g, '▶ Index.cshtml', 'MiniCartViewComponent.Invoke', 'call');
  // vista compartida: los controladores que la nombran
  const shared = await open('razor', 'Views/Shared/_Summary.cshtml');
  expectEdge(shared.g, 'CartController.Summary', '▶ _Summary.cshtml', 'call');
  expectEdge(shared.g, '▶ _Summary.cshtml', 'CartController.Index', 'call');

  // --- Blade: un parcial con rutas, componente y métodos del modelo
  const b = await open('blade', 'resources/views/orders/_row.blade.php');
  for (const f of ['routes/web.php', 'app/Http/Controllers/OrderController.php', 'resources/views/components/status-badge.blade.php', 'app/View/Components/StatusBadge.php', 'app/Models/Order.php'])
    check(b.names.includes(f), `Blade: trae ${f}`);
  expectEdge(b.g, '▶ _row.blade.php', 'OrderController.show', 'call');
  expectEdge(b.g, '▶ _row.blade.php', 'Order.formattedTotal', 'call');
  expectEdge(b.g, '▶ _row.blade.php', '▶ status-badge.blade.php', 'call');
  const bi = await open('blade', 'resources/views/orders/index.blade.php');
  expectEdge(bi.g, 'OrderController.index', '▶ index.blade.php', 'call');

  // --- Django
  const d = await open('django', 'shop/templates/shop/cart.html');
  for (const f of ['shop/views.py', 'shop/urls.py', 'shop/templates/shop/base.html', 'shop/templates/shop/macros.html', 'shop/templatetags/money.py'])
    check(d.names.includes(f), `Django: trae ${f}`);
  expectEdge(d.g, 'cart', '▶ cart.html', 'call');
  expectEdge(d.g, '▶ cart.html', 'money', 'call');
  expectEdge(d.g, '▶ cart.html', 'checkout', 'call');
  expectEdge(d.g, '▶ cart.html', 'macro line', 'call');
}
