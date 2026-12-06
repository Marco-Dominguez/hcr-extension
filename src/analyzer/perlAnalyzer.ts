/**
 * Perl: paquetes (`package Tienda::Inventario;` hasta el siguiente, o `package X { … }`) como clases, herencia con
 * `use parent` / `use base` / `@ISA`, `sub nombre { … }`, y llamadas `Clase->new(…)`, `$self->metodo(…)`,
 * `$self->{campo}->metodo(…)`, `$self->SUPER::metodo(…)`, `Paquete::funcion(…)` y `&funcion(…)`. Los campos se
 * deducen de `$self->{x} = Clase->new` y de `bless { x => Clase->new }`. Usa el motor común.
 */
import { FileText } from './graphBuilder';
import { CodeGraph, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, braceBlock, maskWith, sameLength } from './simpleEngine';

export const maskPerl = (src: string) =>
  maskWith(src, {
    lineStartBlock: [
      [/^=[a-zA-Z]/, /^=cut\b.*$/],
      [/^__(END|DATA)__\b/, /(?!)/],
    ],
    line: ['#'],
    quotes: ['"', "'"],
    keep: (s, i) => {
      if (s[i] === '$' && s[i + 1] === '#') return 2; // $#lista
      const key = /^\{\s*'\w+'\s*\}/.exec(s.slice(i, i + 60)); // $h->{'clave'}
      return key ? key[0].length : 0;
    },
  });

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const m = ft.masked;
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  const pkgs = [...m.matchAll(/(?:^|\n)[ \t]*package\s+([\w:]+)\s*(;|\{)/g)];
  pkgs.forEach((p, i) => {
    const start = (p.index ?? 0) + p[0].indexOf('package');
    const full = p[1];
    if (full === 'main') return;
    const end = p[2] === '{' ? braceBlock(m, start, false)!.close + 1 : i + 1 < pkgs.length ? (pkgs[i + 1].index ?? m.length) : m.length;
    const src = ft.src.slice(start, end);
    const bases: SType['bases'] = [];
    for (const u of src.matchAll(/(?:^|\n)\s*(?:use\s+(?:parent|base)\b([^;]*);|(?:our\s+)?@ISA\s*=\s*([^;]*);|push\s+@ISA\s*,([^;]*);)/g))
      for (const w of (u[1] ?? u[2] ?? u[3]).matchAll(/[A-Z][\w:]*/g)) bases.push({ name: w[0].split('::').pop()!, kind: 'extends' });
    types.push({ name: full.split('::').pop()!, kind: 'class', start, end, header: `package ${full}`, bases });
  });
  for (const s of m.matchAll(/(?:^|[\n;{}])[ \t]*sub\s+([A-Za-z_][\w:]*)\s*(?:\([^)]*\)\s*)?(?=\{)/g)) {
    const start = (s.index ?? 0) + s[0].indexOf('sub');
    const blk = braceBlock(m, start, false);
    if (!blk) continue;
    const segs = s[1].split('::');
    funcs.push({
      name: segs.pop()!,
      owner: segs.length ? segs[segs.length - 1] : undefined,
      start,
      end: blk.close + 1,
      bodyStart: blk.open + 1,
      header: `sub ${s[1]}`,
    });
  }
  return { types, funcs };
}

export const PERL: SDialect = {
  lang: 'perl',
  mask: maskPerl,
  declare,
  normalize: (body) => {
    let t = sameLength(body, /\$\w+\s*->\s*SUPER::/g, () => ' super.');
    t = sameLength(t, /(?:\w+::)+(?=\w)/g, () => ''); // Tienda::Inventario -> Inventario
    t = sameLength(t, /->\s*\{\s*'?(\w+)'?\s*\}/g, (x) => ' .' + x[1]); // ->{campo} -> .campo
    t = sameLength(t, /->/g, () => ' .');
    return sameLength(t, /[$@%&](?=[A-Za-z_])/g, () => ' ');
  },
  selfWords: ['self', 'this'],
  bodyFields: (body) => [...body.matchAll(/\b(\w+)\s*=>\s*([A-Z]\w*)\s*\.\s*new\b/g)].map((x): [string, string] => [x[1], x[2]]),
};

export function analyzePerl(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, PERL);
}
