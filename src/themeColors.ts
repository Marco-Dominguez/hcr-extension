/**
 * Colores de sintaxis del tema activo: se lee el JSON del tema (y sus `include`) desde la extensión
 * que lo aporta y se toman los colores de los scopes de TextMate más comunes. La vista los usa
 * en lugar de su paleta Dark+/Light+ por defecto.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export type TokenColors = Partial<Record<'kw' | 'ctrl' | 'str' | 'com' | 'num' | 'type' | 'fn' | 'var', string>>;

/** Para cada clase de la vista, los scopes a buscar (en orden de preferencia). */
const TARGETS: Record<keyof TokenColors, string[]> = {
  kw: ['storage.type', 'keyword', 'storage'],
  ctrl: ['keyword.control'],
  str: ['string.quoted', 'string'],
  com: ['comment.line', 'comment'],
  num: ['constant.numeric'],
  type: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'],
  fn: ['entity.name.function', 'support.function'],
  var: ['variable.other', 'variable'],
};

const cache = new Map<string, TokenColors | undefined>();

export function activeTokenColors(): TokenColors | undefined {
  const name = vscode.workspace.getConfiguration('workbench').get<string>('colorTheme') ?? '';
  if (cache.has(name)) return cache.get(name);
  let colors: TokenColors | undefined;
  try {
    colors = load(name);
  } catch {
    colors = undefined;
  }
  cache.set(name, colors);
  return colors;
}

function load(themeName: string): TokenColors | undefined {
  for (const ext of vscode.extensions.all) {
    const themes: Array<{ id?: string; label?: string; path: string }> = ext.packageJSON?.contributes?.themes ?? [];
    const t = themes.find((x) => x.id === themeName || x.label === themeName);
    if (!t) continue;
    const rules: Array<{ scope?: string | string[]; settings?: { foreground?: string } }> = [];
    collect(path.join(ext.extensionPath, t.path), rules, 0);
    const out: TokenColors = {};
    for (const key of Object.keys(TARGETS) as Array<keyof TokenColors>) {
      for (const target of TARGETS[key]) {
        const c = colorFor(rules, target);
        if (c) {
          out[key] = c;
          break;
        }
      }
    }
    return Object.keys(out).length ? out : undefined;
  }
  return undefined;
}

function collect(file: string, rules: Array<{ scope?: string | string[]; settings?: { foreground?: string } }>, depth: number) {
  if (depth > 5 || !/\.json$/i.test(file)) return;
  const json = parseJsonc(fs.readFileSync(file, 'utf8'));
  if (typeof json.include === 'string') collect(path.join(path.dirname(file), json.include), rules, depth + 1);
  if (Array.isArray(json.tokenColors)) rules.push(...json.tokenColors);
}

/** Color de la regla cuyo selector es el prefijo más largo del scope (`keyword` cubre `keyword.control`). */
function colorFor(rules: Array<{ scope?: string | string[]; settings?: { foreground?: string } }>, target: string): string | undefined {
  let best: { len: number; color: string } | undefined;
  for (const r of rules) {
    const fg = r.settings?.foreground;
    if (!fg) continue;
    const sels = Array.isArray(r.scope) ? r.scope : (r.scope ?? '').split(',');
    for (const raw of sels) {
      const s = raw.trim();
      if (!s || /\s/.test(s)) continue; // selectores con descendientes: se ignoran
      if ((target === s || target.startsWith(s + '.')) && (!best || s.length >= best.len)) best = { len: s.length, color: fg };
    }
  }
  return best?.color;
}

function parseJsonc(text: string): any {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      i = e < 0 ? text.length : e + 2;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}
