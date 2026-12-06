/**
 * VB.NET: `Class` / `Module` / `Interface` / `Structure` / `Enum` con su `End …`, `Inherits` / `Implements`, `Sub`,
 * `Function`, `Property` (con cuerpo o automática), `Sub New` (constructor), campos `Private x As T` / `Dim x As New T`,
 * y llamadas `obj.Metodo(…)`, `Me.Metodo`, `MyBase.Metodo`, `New Tipo(…)`. No distingue mayúsculas. Usa el motor común.
 */
import { FileText } from './graphBuilder';
import { CodeGraph, NodeKind, SourceFile } from './model';
import { SDialect, SFunc, SType, analyzeSimple, maskWith } from './simpleEngine';

export const maskVb = (src: string) =>
  maskWith(src, {
    line: ["'", '‘', '’'],
    quotes: ['"'],
    doubledQuote: true,
  }).replace(/(^|\n)([ \t]*)REM\b[^\n]*/gi, (all, a, b) => a + b + ' '.repeat(all.length - a.length - b.length));

const MODS = '(?:(?:Public|Private|Friend|Protected|Partial|MustInherit|NotInheritable|Shared|Shadows|Overrides|Overridable|Overloads|NotOverridable|MustOverride|ReadOnly|WriteOnly|Default|Async|Iterator|Static|Widening|Narrowing|WithEvents)\\s+)*';
const TYPE_RE = new RegExp(`^\\s*${MODS}(Class|Module|Interface|Structure|Enum)\\s+([A-Za-z_]\\w*)`, 'i');
const MEMBER_RE = new RegExp(`^\\s*(${MODS})(Sub|Function|Property|Operator)\\s+([A-Za-z_]\\w*|New)\\s*(\\(([^)]*)\\))?(.*)$`, 'i');
const END_RE = /^\s*End\s+(Class|Module|Interface|Structure|Enum|Sub|Function|Property|Operator|Get|Set|Namespace)\b/i;

function declare(ft: FileText): { types: SType[]; funcs: SFunc[] } {
  const types: SType[] = [];
  const funcs: SFunc[] = [];
  // los miembros de un Module se pueden llamar sin calificar desde cualquier parte
  const modules = new Set<SType>();
  const lines = ft.masked.split('\n');
  const stack: Array<{ kw: string; line: number; name?: string; anon?: boolean; type?: SType; member?: { m: RegExpExecArray } }> = [];
  const pos = (l: number) => ft.starts[l] + /^\s*/.exec(lines[l])![0].length;
  const endOf = (l: number) => ft.starts[l] + lines[l].length;
  const currentType = () => [...stack].reverse().find((s) => s.type)?.type;
  for (let l = 0; l < lines.length; l++) {
    const s = lines[l];
    if (!s.trim()) continue;
    const end = END_RE.exec(s);
    if (end) {
      const kw = end[1].toLowerCase();
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].kw !== kw) continue;
        const b = stack.splice(k)[0];
        if (b.type) b.type.end = endOf(l);
        if (b.member) {
          const mm = b.member.m;
          const owner = currentType();
          funcs.push({ ...member(ft, mm, pos(b.line), endOf(l), endOf(b.line), owner), global: !!owner && modules.has(owner) });
        }
        break;
      }
      continue;
    }
    const t = TYPE_RE.exec(s);
    if (t) {
      const kw = t[1].toLowerCase();
      const kind: NodeKind = kw === 'interface' ? 'interface' : kw === 'structure' ? 'struct' : kw === 'enum' ? 'enum' : 'class';
      const type: SType = { name: t[2], kind, start: pos(l), end: endOf(l), header: ft.src.split('\n')[l].trim(), bases: [], fields: [] };
      types.push(type);
      if (kw === 'module') modules.add(type);
      stack.push({ kw, line: l, type });
      continue;
    }
    const owner = currentType();
    const inh = /^\s*(Inherits|Implements)\s+(.+)$/i.exec(s);
    if (inh && owner && !stack.some((x) => x.member)) {
      for (const b of inh[2].split(',')) {
        const name = b.trim().replace(/\(Of[^)]*\)/i, '').split('.').pop()!;
        if (name) owner.bases!.push({ name, kind: /inherits/i.test(inh[1]) && owner.kind !== 'interface' ? 'extends' : 'implements' });
      }
      continue;
    }
    const mm = MEMBER_RE.exec(s);
    if (mm && !/\bDeclare\b/i.test(s)) {
      const kw = mm[2].toLowerCase();
      const abstract = /\bMustOverride\b/i.test(mm[1]) || owner?.kind === 'interface';
      // propiedad automática: sin Get/Set en la línea siguiente
      const next = lines.slice(l + 1).find((x) => x.trim()) ?? '';
      const autoProp = kw === 'property' && !/^\s*(Get|Set)\b/i.test(next);
      if (abstract || autoProp) {
        if (autoProp && owner) {
          const at = /\bAs\s+(?:New\s+)?([A-Za-z_][\w.]*)/i.exec(mm[6]);
          if (at) owner.fields!.push([mm[3], at[1].split('.').pop()!]);
        }
        if (abstract) funcs.push(member(ft, mm, pos(l), endOf(l), endOf(l), owner));
        continue;
      }
      stack.push({ kw, line: l, member: { m: mm } });
      continue;
    }
    // lambdas de varias líneas: `Function(x)` / `Sub()` al final de la línea, cerradas por End Function / End Sub
    const lam = /\b(Sub|Function)\s*\([^)]*\)\s*$/i.exec(s);
    if (lam) {
      stack.push({ kw: lam[1].toLowerCase(), line: l, anon: true });
      continue;
    }
    // campos: Private x As T / Dim x As New T / Private ReadOnly x As T = …
    if (owner && !stack.some((x) => x.member || x.anon)) {
      const f = /^\s*(?:(?:Private|Public|Protected|Friend|Dim|Shared|ReadOnly|Const|WithEvents)\s+)+([A-Za-z_]\w*)\s+As\s+(?:New\s+)?([A-Za-z_][\w.]*)/i.exec(s);
      if (f) owner.fields!.push([f[1], f[2].split('.').pop()!]);
      const f2 = /^\s*(?:(?:Private|Public|Protected|Friend|Dim|Shared|ReadOnly)\s+)+([A-Za-z_]\w*)\s*=\s*New\s+([A-Za-z_][\w.]*)/i.exec(s);
      if (f2) owner.fields!.push([f2[1], f2[2].split('.').pop()!]);
    }
  }
  return { types, funcs };
}

function member(ft: FileText, mm: RegExpExecArray, start: number, end: number, headerEnd: number, owner?: SType): SFunc {
  const isCtor = /^new$/i.test(mm[3]) && mm[2].toLowerCase() === 'sub';
  return {
    name: isCtor ? 'New' : mm[3],
    kind: isCtor && owner ? 'constructor' : undefined,
    start,
    end,
    bodyStart: headerEnd,
    header: ft.src.slice(start, headerEnd).trim(),
    params: mm[5] ?? '',
    types: `${mm[5] ?? ''} ${/\bAs\s+([\w.()]+)/i.exec(mm[6])?.[1] ?? ''}`,
  };
}

const asPairs = (text: string): Array<[string, string]> =>
  [...text.matchAll(/\b([A-Za-z_]\w*)\s+As\s+(?:New\s+)?([A-Za-z_][\w.]*)/gi)].map((m) => [m[1], m[2].split('.').pop()!]);

export const VB: SDialect = {
  lang: 'vb',
  mask: maskVb,
  declare,
  key: (s) => s.toLowerCase(),
  // MyBase. -> super. (mismo largo: «mybase» y «super » ocupan 6)
  normalize: (body) => body.replace(/\bmybase(?=\s*\.)/g, 'super '),
  selfWords: ['me', 'myclass'],
  newKeyword: true,
  dottedCalls: true,
  paramTypes: asPairs,
  localTypes: (body) => [...asPairs(body), ...[...body.matchAll(/\bdim\s+([a-z_]\w*)\s*=\s*new\s+([a-z_][\w.]*)/g)].map((m): [string, string] => [m[1], m[2].split('.').pop()!])],
};

export function analyzeVb(files: SourceFile[]): CodeGraph {
  return analyzeSimple(files, VB);
}
