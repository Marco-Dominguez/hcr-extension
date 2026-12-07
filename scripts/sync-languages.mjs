/*
 * Actualiza package.json a partir de src/languages.json: selectores del editor
 * personalizado, condiciones `when` de menús y atajos, palabras clave y descripción
 * (en package.nls.json y package.nls.es.json).
 *   node scripts/sync-languages.mjs          -> escribe package.json
 *   node scripts/sync-languages.mjs --check  -> falla si package.json no está al día
 */
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const langs = JSON.parse(fs.readFileSync(path.join(root, 'src/languages.json'), 'utf8'));
const pkgPath = path.join(root, 'package.json');
const before = fs.readFileSync(pkgPath, 'utf8');
const pkg = JSON.parse(before);

const exts = [...Object.values(langs.languages).flatMap((l) => l.extensions), ...Object.keys(langs.components)];
const names = [...new Set([...Object.values(langs.languages).map((l) => l.name), ...Object.values(langs.components)])];
const extRe = `resourceExtname =~ /^\\.(${exts.join('|')})$/`;

pkg.contributes.customEditors[0].selector = exts.map((e) => ({ filenamePattern: `*.${e}` }));
const setWhen = (item) => {
  if (item.when) item.when = item.when.replace(/resourceExtname =~ \/\^\\\.\([^)]*\)\$\//, extRe);
};
for (const list of Object.values(pkg.contributes.menus)) list.forEach(setWhen);
pkg.contributes.keybindings.forEach(setWhen);
// la descripción vive en package.nls.json (inglés) y package.nls.es.json (español). Sin la lista de
// lenguajes: el Marketplace rechaza como «suspicious content» los metadatos con listas largas de palabras clave.
pkg.description = '%description%';
const count = `${Math.floor(names.length / 10) * 10}+`;
const nlsFiles = [
  [
    'package.nls.json',
    `Visualize your code as a horizontal story: blocks ordered left to right by execution flow, with call arrows and relationships between data structures. Supports ${count} languages.`,
  ],
  [
    'package.nls.es.json',
    `Visualiza tu código como una historia horizontal: bloques ordenados de izquierda a derecha según el flujo de ejecución, con flechas de llamadas y relaciones entre estructuras de datos. Soporta más de ${count.slice(0, -1)} lenguajes.`,
  ],
].map(([file, description]) => {
  const p = path.join(root, file);
  const prev = fs.readFileSync(p, 'utf8');
  const next = JSON.stringify({ description, ...JSON.parse(prev), description }, null, 2) + '\n';
  return { file, p, prev, next };
});
// pocas palabras clave y descriptivas (las listas de lenguajes cuentan como relleno para el Marketplace)
pkg.keywords = ['call graph', 'code flow', 'code visualization', 'code reader', 'call hierarchy', 'diagram', 'typescript', 'python', 'csharp', 'java'];

const after = JSON.stringify(pkg, null, 2) + '\n';
if (process.argv.includes('--check')) {
  const stale = [after !== before && 'package.json', ...nlsFiles.filter((f) => f.next !== f.prev).map((f) => f.file)].filter(Boolean);
  if (stale.length) {
    console.error(`${stale.join(', ')} no está sincronizado con src/languages.json: ejecuta "npm run sync:languages".`);
    process.exit(1);
  }
  console.log('package.json sincronizado con src/languages.json');
} else {
  fs.writeFileSync(pkgPath, after);
  for (const f of nlsFiles) fs.writeFileSync(f.p, f.next);
  console.log(`package.json actualizado (${exts.length} extensiones)`);
}
