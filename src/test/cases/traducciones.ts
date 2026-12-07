/* Caso: inglés y español. Cada texto traducible (t('…') en la vista, vscode.l10n.t('…') en la extensión,
   %clave% en package.json) tiene su traducción al español con los mismos marcadores {0}, {1}… */
import * as fs from 'fs';
import * as path from 'path';
import { makeT } from '../../i18n';
import { check } from '../expect';

export const title = 'Traducciones: inglés y español completos';

const root = path.resolve(__dirname, '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== 'test') out.push(...sources(rel));
    } else if (/\.ts$/.test(e.name)) out.push(rel);
  }
  return out;
}

/** Literales de t('…') / l10n.t('…') (comillas simples o dobles). */
function keysIn(text: string): string[] {
  const keys: string[] = [];
  const re = /\bt\(\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
  for (let m; (m = re.exec(text)); ) keys.push(m[2].replace(/\\(.)/g, '$1'));
  return keys;
}

const placeholders = (s: string) => [...new Set(s.match(/\{\d+\}/g) ?? [])].sort().join(',');

export function run() {
  const es: Record<string, string> = JSON.parse(read('l10n/bundle.l10n.es.json'));
  const files = [...sources('src'), 'media/main.js'];
  const used = new Map<string, string>();
  for (const f of files) {
    const text = read(f);
    for (const k of keysIn(text)) used.set(k, f);
    // textos del analizador que la vista traduce al recibir el grafo
    const block = /const ANALYZER_TEXTS = \[([\s\S]*?)\]\.map/.exec(text);
    if (block) for (const m of block[1].matchAll(/'((?:\\.|[^'\\])*)'/g)) used.set(m[1], f);
  }
  check(used.size > 100, `se encontraron ${used.size} textos traducibles`);
  const missing = [...used].filter(([k]) => !Object.prototype.hasOwnProperty.call(es, k));
  check(!missing.length, `todos los textos tienen traducción al español${missing.length ? ': faltan ' + missing.map(([k, f]) => `«${k}» (${f})`).join(', ') : ''}`);
  const unused = Object.keys(es).filter((k) => !used.has(k));
  check(!unused.length, `el bundle no tiene traducciones sin usar${unused.length ? ': ' + unused.map((k) => `«${k}»`).join(', ') : ''}`);
  const badPh = Object.entries(es).filter(([k, v]) => placeholders(k) !== placeholders(v));
  check(!badPh.length, `las traducciones conservan los marcadores {n}${badPh.length ? ': ' + badPh.map(([k]) => `«${k}»`).join(', ') : ''}`);

  // package.json: cada %clave% está en inglés (package.nls.json) y en español (package.nls.es.json)
  const pkg = read('package.json');
  const nlsEn: Record<string, string> = JSON.parse(read('package.nls.json'));
  const nlsEs: Record<string, string> = JSON.parse(read('package.nls.es.json'));
  const pkgKeys = [...pkg.matchAll(/"%([^%"]+)%"/g)].map((m) => m[1]);
  check(pkgKeys.length >= 15, `package.json usa ${pkgKeys.length} claves %…%`);
  for (const k of pkgKeys) check(!!nlsEn[k] && !!nlsEs[k], `package.json %${k}% en inglés y en español`);
  check(Object.keys(nlsEn).sort().join() === Object.keys(nlsEs).sort().join(), 'package.nls.json y package.nls.es.json tienen las mismas claves');
  check(JSON.parse(pkg).l10n === './l10n', 'package.json apunta a l10n/');

  // traductor: sin bundle queda el inglés; con bundle, español y argumentos; claves heredadas de Object no cuentan
  const tEn = makeT();
  const tEs = makeT(es);
  check(tEn('{0} of {1}', 2, 5) === '2 of 5', 'sin bundle: inglés con argumentos');
  check(tEs('{0} of {1}', 2, 5) === '2 de 5', 'con bundle: español con argumentos');
  check(tEs('constructor') === 'constructor' && makeT({})('constructor') === 'constructor', '«constructor» no toma Object.prototype.constructor');
}
