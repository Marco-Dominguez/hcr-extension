/* Caso en línea: «Importar dependencias» de la vista de un archivo */
import * as fs from 'fs';
import * as path from 'path';
import { analyze } from '../../analyzer';
import { collectDependencies, focusOnFile, importSpecifiers } from '../../dependencies';
import { check, expectEdge } from '../expect';

export const title = 'Importar dependencias: TS, C/C++, protobuf y Rust';

/** Proyecto en memoria: rutas relativas a /proj */
function project(files: Record<string, string>) {
  const root = path.resolve('/proj');
  const map = new Map(Object.entries(files).map(([p, t]) => [path.resolve(root, p).toLowerCase(), t]));
  return {
    root,
    file: (p: string) => ({ path: path.resolve(root, p), text: files[p] }),
    read: async (p: string) => map.get(path.resolve(p).toLowerCase()),
  };
}

async function withDeps(pr: ReturnType<typeof project>, main: string) {
  const m = pr.file(main);
  const deps = await collectDependencies(m, { read: pr.read, root: pr.root });
  return { deps: deps.map((d) => path.relative(pr.root, d.path).replace(/\\/g, '/')), g: focusOnFile(analyze([m, ...deps]), m.path) };
}

export async function run() {
  // --- TypeScript: utilidad en otra carpeta
  const ts = project({
    'src/reports/sales.ts': `import { exportToExcel, Sheet } from '../utils/excel';\nimport type { Row } from '../types';\nexport function buildReport(rows: Row[]) {\n  const s: Sheet = { name: 'Ventas' };\n  return exportToExcel(s, rows);\n}\n`,
    'src/utils/excel.ts': `export interface Sheet { name: string }\nexport function exportToExcel(sheet: Sheet, rows: unknown[]) { return toCsv(rows); }\nexport function toCsv(rows: unknown[]) { return ''; }\nexport function unused() {}\n`,
    'src/types/index.ts': `export interface Row { id: number }\n`,
  });
  const t = await withDeps(ts, 'src/reports/sales.ts');
  check(t.deps.includes('src/utils/excel.ts') && t.deps.includes('src/types/index.ts'), `TS: encuentra ../utils/excel y ../types/index (${t.deps.join(', ')})`);
  expectEdge(t.g, 'buildReport', 'exportToExcel', 'call');
  const exp = t.g.nodes.find((n) => n.label === 'exportToExcel');
  check(!!exp && /excel\.ts$/.test(exp.file), 'TS: el bloque importado dice en qué archivo está');
  check(!t.g.nodes.some((n) => n.label === 'unused' || n.label === 'toCsv'), 'TS: solo lo que el archivo usa directamente');

  // --- C++: la muestra, abriendo solo shop.cpp
  const dir = path.resolve(__dirname, '../../samples/cpp');
  const read = async (p: string) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined);
  const shop = { path: path.join(dir, 'shop.cpp'), text: fs.readFileSync(path.join(dir, 'shop.cpp'), 'utf8') };
  const cdeps = await collectDependencies(shop, { read, root: path.resolve(dir, '..', '..') });
  check(cdeps.some((d) => /shop\.h$/.test(d.path)), 'C++: #include "shop.h" se encuentra');
  const cg = focusOnFile(analyze([shop, ...cdeps]), shop.path);
  expectEdge(cg, 'OrderService::reserveOrderStock', 'MemoryInventory::reserve', 'call');
  const sinDeps = await collectDependencies(shop, { read: async () => undefined, root: dir });
  check(sinDeps.length === 0, 'C++: si el header no existe, sigue sin dependencias');

  // --- C++: búsqueda hacia arriba sin salir de la raíz
  const up = project({ 'src/app/main.cpp': '#include "core/util.h"\n#include <vector>\nint main() { return helper(); }\n', 'src/core/util.h': 'int helper() { return 1; }\n' });
  const u = await withDeps(up, 'src/app/main.cpp');
  check(u.deps.join() === 'src/core/util.h', `C++: core/util.h desde src/app (${u.deps.join(', ')})`);
  expectEdge(u.g, 'main', 'helper', 'call');
  const noRoot = await collectDependencies(up.file('src/app/main.cpp'), { read: up.read });
  check(noRoot.length === 0, 'C++: sin carpeta de workspace solo busca junto al archivo');

  // --- Protobuf: tipos importados (y los que importan ellos)
  const pb = project({
    'api/orders.proto': 'syntax = "proto3";\nimport "common/money.proto";\nmessage Order { Money total = 1; }\n',
    'common/money.proto': 'syntax = "proto3";\nimport "common/currency.proto";\nmessage Money { Currency c = 1; }\n',
    'common/currency.proto': 'syntax = "proto3";\nenum Currency { EUR = 0; }\n',
  });
  const p = await withDeps(pb, 'api/orders.proto');
  check(p.deps.includes('common/money.proto') && p.deps.includes('common/currency.proto'), `proto: sigue los imports en cadena (${p.deps.join(', ')})`);
  expectEdge(p.g, 'Order', 'Money', 'uses');

  // --- Rust: mod y use crate::
  const rs = project({
    'src/main.rs': 'mod billing;\nmod util;\nuse crate::billing::Invoice;\nfn main() { let i = Invoice::new(); i.total(); }\n',
    'src/billing.rs': 'pub struct Invoice {}\nimpl Invoice { pub fn new() -> Invoice { Invoice {} } pub fn total(&self) -> u32 { 0 } }\n',
    'src/util/mod.rs': 'pub fn helper() {}\n',
  });
  const r = await withDeps(rs, 'src/main.rs');
  check(r.deps.includes('src/billing.rs') && r.deps.includes('src/util/mod.rs'), `Rust: mod billing / mod util (${r.deps.join(', ')})`);
  expectEdge(r.g, 'main', 'Invoice.total', 'call');
  check(
    importSpecifiers('rust', 'use super::super::{a::X, b};\nuse crate::x::y::Z;').join() === 'use:super::super::a,use:super::super::b,use:crate::x',
    'Rust: use con llaves y super',
  );
}
