/* Prueba rápida de los analizadores fuera de VS Code:  npm test */
import * as fs from 'fs';
import * as path from 'path';
import { analyze, SourceFile, SUPPORTED_FILE_RE } from '../analyzer';

const root = path.resolve(__dirname, '../../samples');

function collect(dir: string): SourceFile[] {
  const out: SourceFile[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collect(p));
    else if (SUPPORTED_FILE_RE.test(e.name)) out.push({ path: p, text: fs.readFileSync(p, 'utf8') });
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

const backendChecks: Record<string, (g: ReturnType<typeof analyze>) => void> = {
  java: (g) => {
    expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
    expectEdge(g, 'OrderService.processOrder', 'Order.setTotal', 'call');
    expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderService.calculateLineTotal', 'call');
    expectEdge(g, 'OrderService.calculateOrderTotal', 'Order.getItems', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
    expectEdge(g, 'Shop.main', 'MemoryInventory.constructor', 'call');
    expectEdge(g, 'Shop.main', 'OrderService.processOrder', 'call');
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
  },
  go: (g) => {
    expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.CalculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.ProcessOrder', 'OrderService.ReserveOrderStock', 'call');
    expectEdge(g, 'OrderService.CalculateOrderTotal', 'calculateLineTotal', 'call');
    expectEdge(g, 'OrderService.ReserveOrderStock', 'MemoryInventory.Reserve', 'call');
    expectEdge(g, 'MemoryInventory.Reserve', 'MemoryInventory.GetProduct', 'call');
    expectEdge(g, 'Run', 'NewMemoryInventory', 'call');
    expectEdge(g, 'Run', 'OrderService.ProcessOrder', 'call');
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
  },
  php: (g) => {
    expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
    expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderService.calculateLineTotal', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
    expectEdge(g, 'makeService', 'OrderService.constructor', 'call');
    expectEdge(g, 'makeService', 'MemoryInventory.constructor', 'call');
    expectEdge(g, '▶ OrderService.php', 'makeService', 'call');
    expectEdge(g, '▶ OrderService.php', 'OrderService.processOrder', 'call');
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
  },
  dart: (g) => {
    expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
    expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderService.calculateLineTotal', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
    expectEdge(g, 'MemoryInventory.empty', 'MemoryInventory.constructor', 'call');
    expectEdge(g, 'main', 'MemoryInventory.constructor', 'call');
    expectEdge(g, 'main', 'OrderService.constructor', 'call');
    expectEdge(g, 'main', 'OrderService.processOrder', 'call');
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
  },
  shell: (g) => {
    expectEdge(g, 'build', 'log', 'call');
    expectEdge(g, 'run_tests', 'fail', 'call');
    expectEdge(g, 'fail', 'log', 'call');
    expectEdge(g, 'publish', 'current_version', 'call');
    expectEdge(g, '▶ deploy.sh', 'build', 'call');
    expectEdge(g, '▶ deploy.sh', 'publish', 'call');
    expectNoEdge(g, 'publish', 'build', 'call'); // "build" dentro del heredoc no es una llamada
  },
  powershell: (g) => {
    expectEdge(g, 'Invoke-Deploy', 'Invoke-Build', 'call');
    expectEdge(g, 'Invoke-Deploy', 'Get-CurrentVersion', 'call');
    expectEdge(g, 'Invoke-Deploy', 'Release.constructor', 'call');
    expectEdge(g, 'Invoke-Deploy', 'Release.Publish', 'call');
    expectEdge(g, 'Release.Publish', 'Write-Log', 'call');
    expectEdge(g, 'Release.Publish', 'Release.Describe', 'call');
    expectEdge(g, 'Invoke-Build', 'Write-Log', 'call');
    expectEdge(g, '▶ Deploy.ps1', 'Invoke-Deploy', 'call');
  },
  graphql: (g) => {
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'Order', 'OrderStatus', 'uses');
    expectEdge(g, 'OrderItem', 'Product', 'uses');
    expectEdge(g, 'Product', 'Node', 'implements');
    expectEdge(g, 'SearchResult', 'Order', 'uses');
    expectEdge(g, 'Query', 'SearchResult', 'uses');
    expectEdge(g, 'Mutation', 'OrderInput', 'uses');
    expectEdge(g, 'query GetOrder', 'Order', 'uses');
    expectEdge(g, 'query GetOrder', 'OrderItem', 'uses');
    expectEdge(g, 'query GetOrder', 'fragment ProductFields', 'call');
    expectEdge(g, 'fragment ProductFields', 'Product', 'uses');
    expectEdge(g, 'mutation CreateOrder', 'Order', 'uses');
  },
  protobuf: (g) => {
    expectEdge(g, 'Order', 'Order.Item', 'uses');
    expectEdge(g, 'Order', 'Order.Status', 'uses');
    expectEdge(g, 'Order', 'Card', 'uses');
    expectEdge(g, 'Order.Item', 'Product', 'uses');
    expectEdge(g, 'Order', 'Product', 'uses');
    expectEdge(g, 'CreateOrderRequest', 'Order.Item', 'uses');
    expectEdge(g, 'OrderService.GetOrder', 'GetOrderRequest', 'uses');
    expectEdge(g, 'OrderService.GetOrder', 'Order', 'uses');
    expectEdge(g, 'OrderService.CreateOrder', 'CreateOrderRequest', 'uses');
  },
  sql: (g) => {
    expectEdge(g, 'inventory', 'products', 'uses');
    expectEdge(g, 'order_items', 'orders', 'uses');
    expectEdge(g, 'order_totals', 'order_items', 'uses');
    expectEdge(g, 'calculate_order_total', 'order_totals', 'uses');
    expectEdge(g, 'reserve_order_stock', 'inventory', 'uses');
    expectEdge(g, 'process_order', 'calculate_order_total', 'call');
    expectEdge(g, 'process_order', 'reserve_order_stock', 'call');
    expectEdge(g, 'process_order', 'orders', 'uses');
    expectEdge(g, 'orders_audit', 'orders', 'uses');
    expectEdge(g, 'orders_audit', 'log_order_change', 'call');
    expectEdge(g, 'log_order_change', 'order_audit', 'uses');
    expectEdge(g, '▶ schema.sql', 'process_order', 'call');
    expectEdge(g, 'dbo.usp_CustomerOrders', 'dbo.Customers', 'uses');
    expectEdge(g, 'dbo.usp_CustomerOrders', 'orders', 'uses');
    expectEdge(g, 'dbo.usp_DailyReport', 'dbo.usp_CustomerOrders', 'call');
    expectEdge(g, '▶ procs.sql', 'dbo.usp_DailyReport', 'call');
    expectNoEdge(g, '▶ schema.sql', 'log_order_change', 'call');
  },
  scala: (g) => {
    expectEdge(g, 'MemoryInventory', 'Inventory', 'extends');
    expectEdge(g, 'Pending', 'OrderStatus', 'extends');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'Inventory.reserve', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
    expectEdge(g, 'Main.main', 'OrderService.create', 'call');
    expectEdge(g, 'Main.main', 'OrderService.processOrder', 'call');
    expectEdge(g, 'OrderService.create', 'MemoryInventory.constructor', 'call');
  },
  cpp: (g) => {
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'MemoryInventory::reserve', 'MemoryInventory::getProduct', 'call');
    expectEdge(g, 'OrderService::calculateOrderTotal', 'OrderItem::lineTotal', 'call');
    expectEdge(g, 'OrderService::reserveOrderStock', 'Inventory::reserve', 'call');
    expectEdge(g, 'OrderService::reserveOrderStock', 'MemoryInventory::reserve', 'call');
    expectEdge(g, 'OrderService::processOrder', 'OrderService::calculateOrderTotal', 'call');
    expectEdge(g, 'OrderService::processOrder', 'OrderService::reserveOrderStock', 'call');
    expectEdge(g, 'OrderService::create', 'MemoryInventory::constructor', 'call');
    expectEdge(g, 'OrderService::create', 'OrderService::constructor', 'call');
    expectEdge(g, 'main', 'OrderService::create', 'call');
    expectEdge(g, 'main', 'Order::constructor', 'call');
    expectEdge(g, 'Order', 'OrderItem', 'uses');
    expectEdge(g, 'print_report', 'sum_sales', 'call');
    expectEdge(g, 'sum_sales', 'sale', 'uses');
  },
  kotlin: (g) => {
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
    expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderItem.lineTotal', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'Inventory.reserve', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'MemoryInventory.reserve', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.calculateOrderTotal', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
    expectEdge(g, 'main', 'OrderService.create', 'call');
    expectEdge(g, 'main', 'OrderService.processOrder', 'call');
    expectEdge(g, 'OrderService.create', 'OrderService.constructor', 'call');
    expectEdge(g, 'OrderService.create', 'MemoryInventory.constructor', 'call');
  },
  swift: (g) => {
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.getProduct', 'call');
    expectEdge(g, 'OrderService.calculateOrderTotal', 'OrderItem.lineTotal', 'call');
    expectEdge(g, 'OrderService.reserveOrderStock', 'Inventory.reserve', 'call');
    expectEdge(g, 'OrderService.processOrder', 'OrderService.reserveOrderStock', 'call');
    expectEdge(g, 'runShop', 'MemoryInventory.constructor', 'call');
    expectEdge(g, 'runShop', 'OrderService.constructor', 'call');
    expectEdge(g, 'runShop', 'OrderService.processOrder', 'call');
  },
  rust: (g) => {
    expectEdge(g, 'MemoryInventory', 'Inventory', 'implements');
    expectEdge(g, 'MemoryInventory.reserve', 'MemoryInventory.get_product', 'call');
    expectEdge(g, 'OrderService.calculate_order_total', 'OrderItem.line_total', 'call');
    expectEdge(g, 'OrderService.reserve_order_stock', 'Inventory.reserve', 'call');
    expectEdge(g, 'OrderService.reserve_order_stock', 'MemoryInventory.reserve', 'call');
    expectEdge(g, 'OrderService.process_order', 'OrderService.reserve_order_stock', 'call');
    expectEdge(g, 'main', 'MemoryInventory.new', 'call');
    expectEdge(g, 'main', 'OrderService.new', 'call');
    expectEdge(g, 'main', 'OrderService.process_order', 'call');
  },
  ruby: (g) => {
    expectEdge(g, 'MemoryInventory#reserve', 'MemoryInventory#find_product', 'call');
    expectEdge(g, 'OrderService.build', 'MemoryInventory#constructor', 'call');
    expectEdge(g, 'OrderService#reserve_order_stock', 'MemoryInventory#reserve', 'call');
    expectEdge(g, 'OrderService#process_order', 'OrderService#calculate_order_total', 'call');
    expectEdge(g, 'OrderService#calculate_order_total', 'OrderItem#line_total', 'call');
    expectEdge(g, 'OrderService#process_order', 'OrderService#reserve_order_stock', 'call');
    expectEdge(g, '▶ shop.rb', 'OrderService.build', 'call');
    expectEdge(g, '▶ shop.rb', 'OrderService#process_order', 'call');
  },
  elixir: (g) => {
    expectEdge(g, 'Shop.Inventory.reserve', 'Shop.Inventory.find_product', 'call');
    expectEdge(g, 'Shop.Orders.calculate_total', 'Shop.OrderItem.line_total', 'call');
    expectEdge(g, 'Shop.Orders.reserve_stock', 'Shop.Inventory.reserve', 'call');
    expectEdge(g, 'Shop.Orders.process', 'Shop.Orders.reserve_stock', 'call');
    expectEdge(g, 'Shop.Orders.demo', 'Shop.Inventory.new', 'call');
    expectEdge(g, 'Shop.Orders.demo', 'Shop.Orders.process', 'call');
  },
};

function expectNoEdge(g: ReturnType<typeof analyze>, from: string, to: string, kind: string) {
  const byLabel = new Map(g.nodes.map((n) => [n.id, n.label]));
  const found = g.edges.some((e) => byLabel.get(e.from) === from && byLabel.get(e.to) === to && e.kind === kind);
  console.log(`${found ? '  ✘' : '  ✔'} sin ${from} -${kind}-> ${to}`);
  if (found) failed++;
}

const ORDER = ['typescript', 'csharp', 'python', 'vue', 'svelte', 'astro', 'java', 'go', 'php', 'dart'];
const sampleDirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const langs = [...ORDER.filter((l) => sampleDirs.includes(l)), ...sampleDirs.filter((l) => !ORDER.includes(l)).sort()];

for (const lang of langs) {
  const files = collect(path.join(root, lang));
  const g = analyze(files);
  console.log(`\n=== ${lang}: ${g.nodes.length} nodos, ${g.edges.length} aristas ===`);
  for (const n of g.nodes) console.log(`  [${n.kind}] ${n.label}  (${path.basename(n.file)}:${n.line + 1})`);
  const byId = new Map(g.nodes.map((n) => [n.id, n.label]));
  for (const e of g.edges.filter((e) => e.kind !== 'member')) console.log(`  ${byId.get(e.from)} -${e.kind}-> ${byId.get(e.to)}${e.count > 1 ? ' x' + e.count : ''}`);
  if (g.warnings.length) console.log('  advertencias:', g.warnings);

  if (backendChecks[lang]) backendChecks[lang](g);
  else if (lang === 'typescript') {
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
  } else if (lang === 'vue') {
    expectEdge(g, 'OrderList · template', 'countPending', 'call');
    expectEdge(g, 'OrderList · template', 'cancelOrder', 'call');
    expectEdge(g, 'OrderList · template', 'refresh', 'call');
    expectEdge(g, 'OrderList · template', 'OrderRow · template', 'call');
    expectEdge(g, 'cancelOrder', 'refresh', 'call');
    expectEdge(g, 'refresh', 'fetchOrders', 'call');
    expectEdge(g, 'fetchOrders', 'parseOrders', 'call');
    expectEdge(g, 'OrderRow · template', 'OrderRow.formatTotal', 'call');
    expectEdge(g, 'OrderRow · template', 'OrderRow.cancel', 'call');
    expectEdge(g, 'OrderRow.cancel', 'OrderRow.canCancel', 'call');
  } else if (lang === 'svelte') {
    expectEdge(g, 'Cart · template', 'total', 'call');
    expectEdge(g, 'Cart · template', 'remove', 'call');
    expectEdge(g, 'Cart · template', 'CartItem · template', 'call');
    expectEdge(g, 'total', 'subtotal', 'call');
    expectEdge(g, 'CartItem · template', 'label', 'call');
  } else if (lang === 'astro') {
    expectEdge(g, 'Products · template', 'ProductCard · template', 'call');
    expectEdge(g, 'loadProducts', 'sortByPrice', 'call');
    expectEdge(g, 'ProductCard · template', 'price', 'call');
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

// --- casos puntuales (fragmentos en línea) ---------------------------------------------------
/** Arista desde `from` hacia el nodo con esa etiqueta cuya firma contiene `sig`. */
function expectEdgeSig(g: ReturnType<typeof analyze>, from: string, to: string, sig: string) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const found = g.edges.some((e) => e.kind === 'call' && byId.get(e.from)?.label === from && byId.get(e.to)?.label === to && byId.get(e.to)!.signature.includes(sig));
  console.log(`${found ? '  ✔' : '  ✘'} ${from} -call-> ${to} [${sig}]`);
  if (!found) failed++;
}
function expectNoEdgeSig(g: ReturnType<typeof analyze>, from: string, to: string, sig: string) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const found = g.edges.some((e) => e.kind === 'call' && byId.get(e.from)?.label === from && byId.get(e.to)?.label === to && byId.get(e.to)!.signature.includes(sig));
  console.log(`${found ? '  ✘' : '  ✔'} sin ${from} -call-> ${to} [${sig}]`);
  if (found) failed++;
}

console.log('\n=== sobrecargas (Java y C#) ===');
{
  const java = analyze([
    {
      path: 'Over.java',
      text: `class Printer {
  void show(String a) { }
  void show(String a, int times) { }
  void run() { show("x", 2); }
  void once() { this.show("y"); }
}`,
    },
  ]);
  expectEdgeSig(java, 'Printer.run', 'Printer.show', 'int times');
  expectNoEdgeSig(java, 'Printer.run', 'Printer.show', 'show(String a)');
  expectEdgeSig(java, 'Printer.once', 'Printer.show', 'show(String a)');
  const cs = analyze([
    {
      path: 'Over.cs',
      text: `class Printer {
  public void Print(string a) { }
  public void Print(string a, int times) { }
  public void Run() { Print("x", 2); }
}`,
    },
  ]);
  expectEdgeSig(cs, 'Printer.Run', 'Printer.Print', 'int times');
}

console.log('\n=== Go: goroutines y defer ===');
{
  const g = analyze([
    {
      path: 'w.go',
      text: `package main

func worker(n int) {}
func cleanup() {}
func run() {
	defer cleanup()
	go worker(1)
}`,
    },
  ]);
  const byId = new Map(g.nodes.map((n) => [n.id, n.label]));
  const modeOf = (to: string) => g.edges.find((e) => byId.get(e.from) === 'run' && byId.get(e.to) === to)?.mode;
  for (const [to, mode] of [['worker', 'go'], ['cleanup', 'defer']] as const) {
    const ok = modeOf(to) === mode;
    console.log(`${ok ? '  ✔' : '  ✘'} run -call-> ${to} (${mode})`);
    if (!ok) failed++;
  }
}

console.log('\n=== PHP: use con alias ===');
{
  const g = analyze([
    { path: 'Repo.php', text: '<?php\nnamespace App\\Data;\nclass Repository {\n  public function save($x) { }\n}\nclass Cache {\n  public function save($x) { }\n}\n' },
    {
      path: 'Svc.php',
      text: '<?php\nuse App\\Data\\Repository as Repo;\nclass Service {\n  public function __construct(private Repo $repo) { }\n  public function store($x) { $this->repo->save($x); }\n}\n',
    },
  ]);
  expectEdge(g, 'Service.store', 'Repository.save', 'call');
}

console.log('\n=== PHP: traits ===');
{
  const g = analyze([
    {
      path: 'T.php',
      text: '<?php\ntrait Loggable {\n  public function log($m) { }\n}\nclass Audit {\n  public function log($m) { }\n}\nclass Order {\n  use Loggable;\n  public function pay() { $this->log("paid"); }\n}\n',
    },
  ]);
  expectEdge(g, 'Order', 'Loggable', 'extends');
  expectEdge(g, 'Order.pay', 'Loggable.log', 'call');
}

console.log('\n=== Dart: métodos de extensión ===');
{
  const g = analyze([
    {
      path: 'e.dart',
      text: `class Order {
  List<int> items = [];
}

class Cart {
  double grandTotal() => 0;
}

extension OrderTotals on Order {
  double grandTotal() => items.length * 1.0;
}

class Checkout {
  final Order order;
  Checkout(this.order);
  double pay() => order.grandTotal();
}`,
    },
  ]);
  expectEdge(g, 'Checkout.pay', 'OrderTotals.grandTotal', 'call');
  expectNoEdge(g, 'Checkout.pay', 'Cart.grandTotal', 'call');
}

console.log('\n=== Python: @property ===');
{
  const g = analyze([
    {
      path: 'p.py',
      text: `class Order:
    def __init__(self, items: list):
        self.items = items

    @property
    def subtotal(self) -> float:
        return sum(self.items)

    @property
    def total(self) -> float:
        return self.subtotal * 1.16


class Invoice:
    def __init__(self, order: Order):
        self.order = order

    def amount(self) -> float:
        return self.order.total
`,
    },
  ]);
  expectEdge(g, 'Order.total', 'Order.subtotal', 'call');
  expectEdge(g, 'Invoice.amount', 'Order.total', 'call');
}

console.log(failed ? `\n${failed} verificaciones fallaron` : '\nTodas las verificaciones pasaron');
process.exit(failed ? 1 : 0);
