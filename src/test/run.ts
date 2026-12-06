/* Prueba rápida de los analizadores fuera de VS Code:  npm test */
import * as fs from 'fs';
import * as path from 'path';
import { analyze, SourceFile } from '../analyzer';

const root = path.resolve(__dirname, '../../samples');

function collect(dir: string): SourceFile[] {
  const out: SourceFile[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collect(p));
    else if (/\.(ts|tsx|js|jsx|cs|py)$/.test(e.name)) out.push({ path: p, text: fs.readFileSync(p, 'utf8') });
  }
  return out;
}

let failed = 0;
function expectEdge(g: ReturnType<typeof analyze>, from: string, to: string, kind: string) {
  const byLabel = new Map(g.nodes.map((n) => [n.id, n.label]));
  const ok = g.edges.some((e) => byLabel.get(e.from) === from && byLabel.get(e.to) === to && e.kind === kind);
  console.log(`${ok ? '  ✔' : '  ✘'} ${from} -${kind}-> ${to}`);
  if (!ok) failed++;
}

for (const lang of ['typescript', 'csharp', 'python']) {
  const files = collect(path.join(root, lang));
  const g = analyze(files);
  console.log(`\n=== ${lang}: ${g.nodes.length} nodos, ${g.edges.length} aristas ===`);
  for (const n of g.nodes) console.log(`  [${n.kind}] ${n.label}  (${path.basename(n.file)}:${n.line + 1})`);
  const byId = new Map(g.nodes.map((n) => [n.id, n.label]));
  for (const e of g.edges.filter((e) => e.kind !== 'member')) console.log(`  ${byId.get(e.from)} -${e.kind}-> ${byId.get(e.to)}${e.count > 1 ? ' x' + e.count : ''}`);
  if (g.warnings.length) console.log('  advertencias:', g.warnings);

  if (lang === 'typescript') {
    expectEdge(g, 'processOrder', 'calculateOrderTotal', 'call');
    expectEdge(g, 'processOrder', 'reserveOrderStock', 'call');
    expectEdge(g, 'processOrder', 'Inventory.constructor', 'call');
    expectEdge(g, 'reserveOrderStock', 'Inventory.getProduct', 'call');
    expectEdge(g, 'reserveOrderStock', 'Inventory.reserve', 'call');
    expectEdge(g, 'Inventory.reserve', 'Inventory.getProduct', 'call');
    expectEdge(g, 'calculateOrderTotal', 'calculateLineTotal', 'call');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'Order', 'OrderStatus', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
  } else if (lang === 'csharp') {
    expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.CalculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.ReserveOrderStock', 'call');
    expectEdge(g, 'OrderService.ReserveOrderStock', 'Inventory.GetProduct', 'call');
    expectEdge(g, 'OrderService.ReserveOrderStock', 'Inventory.Reserve', 'call');
    expectEdge(g, 'OrderService.CalculateOrderTotal', 'OrderService.CalculateLineTotal', 'call');
    expectEdge(g, 'Inventory.Reserve', 'Inventory.GetProduct', 'call');
    expectEdge(g, 'Program.Main', 'Inventory.constructor', 'call');
    expectEdge(g, 'Program.Main', 'OrderService.ProcessOrder', 'call');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'Order', 'OrderStatus', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
    expectEdge(g, 'Inventory', 'IInventory', 'implements');
  } else {
    expectEdge(g, 'process_order', 'calculate_order_total', 'call');
    expectEdge(g, 'process_order', 'reserve_order_stock', 'call');
    expectEdge(g, 'process_order', 'Inventory.constructor', 'call');
    expectEdge(g, 'reserve_order_stock', 'Inventory.get_product', 'call');
    expectEdge(g, 'reserve_order_stock', 'Inventory.reserve', 'call');
    expectEdge(g, 'Inventory.reserve', 'Inventory.get_product', 'call');
    expectEdge(g, 'calculate_order_total', 'calculate_line_total', 'call');
    expectEdge(g, '▶ orders.py', 'process_order', 'call');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'Order', 'OrderStatus', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
  }
}

console.log(failed ? `\n${failed} verificaciones fallaron` : '\nTodas las verificaciones pasaron');
process.exit(failed ? 1 : 0);
