/* Prueba rápida de los analizadores fuera de VS Code:  npm test
 * - samples/<lenguaje>/: se analiza cada carpeta y se aplican las verificaciones de checks/<lenguaje>.ts
 * - cases/: fragmentos en línea para casos puntuales (sobrecargas, alias, traits…)
 */
import * as fs from 'fs';
import * as path from 'path';
import { analyze, SourceFile, SUPPORTED_FILE_RE } from '../analyzer';
import { CASES } from './cases';
import { CHECKS } from './checks';
import { check, state } from './expect';

const root = path.resolve(__dirname, '../../samples');

function collect(dir: string): SourceFile[] {
  const out: SourceFile[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collect(p));
    // .html: plantillas de Angular (analyze solo las usa si un componente las nombra)
    else if (SUPPORTED_FILE_RE.test(e.name) || /\.html$/i.test(e.name)) out.push({ path: p, text: fs.readFileSync(p, 'utf8') });
  }
  return out;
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
  const checks = CHECKS[lang];
  if (checks) checks(g);
  else check(false, `falta src/test/checks/${lang}.ts`);
}

void (async () => {
  for (const c of CASES) {
    console.log(`\n=== ${c.title} ===`);
    // algunos casos leen archivos (dependencias): se esperan en orden
    await c.run();
  }
  console.log(state.failed ? `\n${state.failed} verificaciones fallaron` : '\nTodas las verificaciones pasaron');
  process.exit(state.failed ? 1 : 0);
})();
