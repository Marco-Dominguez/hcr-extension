/*
 * Actualiza package.json a partir de src/languages.json: selectores del editor
 * personalizado, condiciones `when` de menús y atajos, palabras clave y descripción.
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
pkg.description =
  'Visualiza tu código como una historia horizontal: bloques ordenados de izquierda a derecha según el flujo de ejecución, con flechas de llamadas y relaciones entre estructuras de datos. ' +
  names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1] + '.';
const baseKeywords = ['call graph', 'code flow', 'visualization'];
pkg.keywords = [...baseKeywords, ...Object.keys(langs.languages), ...Object.keys(langs.components)].slice(0, 30);

const after = JSON.stringify(pkg, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (after !== before) {
    console.error('package.json no está sincronizado con src/languages.json: ejecuta "npm run sync:languages".');
    process.exit(1);
  }
  console.log('package.json sincronizado con src/languages.json');
} else {
  fs.writeFileSync(pkgPath, after);
  console.log(`package.json actualizado (${exts.length} extensiones)`);
}
