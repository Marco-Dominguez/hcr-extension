/**
 * PHP: usa el motor común de lenguajes de llaves (braceParser.ts).
 *
 * El enmascarado normaliza PHP para que el motor lo trate como un lenguaje de puntos:
 * `$this->a->b()` -> ` this .a .b()`, `A::b()` -> `A .b()`, y se quitan los prefijos
 * de namespace (`\App\Models\Order` -> `Order`). Lo que está fuera de `<?php ... ?>` se oculta.
 *
 * Otras particularidades: `function` para declarar, `__construct`, tipo de retorno
 * después de los parámetros (`): Order`), propiedades promovidas en el constructor y
 * código suelto de nivel superior (bloque «▶ archivo.php»).
 */
import { BraceDialect, KEYWORD_TYPE_RE, analyzeBraces, maskCStyle } from './braceParser';
import { blank, splitTopLevel } from './heuristic';
import { CodeGraph, SourceFile } from './model';

export function maskPhp(src: string): string {
  // fuera de <?php ?> es HTML
  let visible = '';
  if (!/<\?(php\b|=)/.test(src)) visible = src;
  else {
    let pos = 0;
    const open = /<\?(?:php\b|=)?/g;
    let m: RegExpExecArray | null;
    while ((m = open.exec(src))) {
      visible += blank(src.slice(pos, m.index + m[0].length));
      const close = src.indexOf('?>', m.index + m[0].length);
      const end = close < 0 ? src.length : close;
      visible += src.slice(m.index + m[0].length, end);
      pos = end;
      open.lastIndex = end;
    }
    visible += blank(src.slice(pos));
  }
  // heredoc / nowdoc
  visible = visible.replace(/<<<\s*['"]?([A-Za-z_]\w*)['"]?[^\n]*\n[\s\S]*?\n[ \t]*\1\b/g, (s) => blank(s));
  return maskCStyle(visible, { hashComments: true, multilineStrings: true })
    .replace(/\?->/g, '  .')
    .replace(/->/g, ' .')
    .replace(/::/g, ' .')
    .replace(/\$/g, ' ')
    .replace(/\\?(?:[A-Za-z_]\w*\\)+/g, (s) => blank(s));
}

export const PHP: BraceDialect = {
  lang: 'php',
  mask: maskPhp,
  typeRe: KEYWORD_TYPE_RE,
  keywordBases: true,
  topLevelFunctions: true,
  moduleNode: true,
  selfWords: ['this', 'self', 'static'],
  // en PHP los miembros son públicos salvo que digan lo contrario
  isPublic: (h) => !/\b(private|protected)\b/.test(h),
  // use App\Models\Order as OrderModel;  /  use App\{Foo as F, Bar};
  aliases: (files) => {
    const out = new Map<string, string>();
    for (const f of files)
      for (const m of f.text.matchAll(/(?:^|[\s,{])\\?(?:[A-Za-z_]\w*\\)*([A-Za-z_]\w*)\s+as\s+([A-Za-z_]\w*)\s*[;,}]/g)) out.set(m[2], m[1]);
    return out;
  },
  isTopLevelFunction: (before) => /\bfunction\b/.test(before),
  ctorKind: (name) => (name === '__construct' ? 'main' : undefined),
  returnTypeAfterParams: (after) => /^\s*:\s*([?\w|\s]+?)\s*$/.exec(after)?.[1] ?? '',
  promotedFields: (params) => {
    const out: Array<{ name: string; type: string }> = [];
    for (const p of splitTopLevel(params)) {
      const pm = /\b(public|private|protected|readonly)\b([\s\S]*?)\s+([A-Za-z_]\w*)\s*(=[\s\S]*)?$/.exec(p.trim());
      if (pm) out.push({ name: pm[3], type: pm[2] });
    }
    return out;
  },
  // traits: `use A, B;` en el nivel superior del cuerpo de la clase
  bodyBases: (body) => {
    let top = body;
    for (let prev = ''; prev !== top; ) {
      prev = top;
      top = top.replace(/\{[^{}]*\}/g, ' ');
    }
    const out: string[] = [];
    for (const m of top.matchAll(/(?:^|[;}])\s*use\s+([A-Za-z_][\w\s,]*?)\s*[;{]/g))
      for (const n of m[1].split(',')) if (n.trim()) out.push(n.trim());
    return out;
  },
};

export function analyzePhp(files: SourceFile[]): CodeGraph {
  return analyzeBraces(files, PHP);
}
