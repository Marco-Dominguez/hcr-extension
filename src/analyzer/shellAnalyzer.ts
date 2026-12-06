/**
 * Bash / sh / zsh: funciones (`nombre() { … }` o `function nombre { … }`) y las llamadas
 * entre ellas. Una palabra cuenta como llamada solo en posición de comando (inicio de
 * línea, después de `;`, `|`, `&&`, `$(`, `then`, `do`…). El código suelto del script
 * aparece como un bloque «▶ archivo.sh».
 */
import { FileText, GraphBuilder, fileText, linesOutside } from './graphBuilder';
import { blank, matchClose } from './heuristic';
import { CodeGraph, CodeNode, SourceFile } from './model';

/** Enmascara comentarios, strings y heredocs; deja visibles los `$( … )` dentro de comillas dobles. */
export function maskShell(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  const heredocs: string[] = [];
  while (i < n) {
    const c = src[i];
    if (c === '\n' && heredocs.length) {
      // cuerpo de heredoc(s) pendientes
      out += '\n';
      i++;
      while (heredocs.length && i < n) {
        const tag = heredocs[0];
        const e = src.indexOf('\n', i);
        const end = e < 0 ? n : e;
        const line = src.slice(i, end);
        out += blank(line);
        i = end;
        if (line.trim() === tag) heredocs.shift();
        if (i < n) {
          out += '\n';
          i++;
        }
      }
      continue;
    }
    if (c === '#' && (i === 0 || /[\s;|&(]/.test(src[i - 1]))) {
      const e = src.indexOf('\n', i);
      const end = e < 0 ? n : e;
      out += blank(src.slice(i, end));
      i = end;
    } else if (c === '\\' && i + 1 < n) {
      out += src.slice(i, i + 2);
      i += 2;
    } else if (c === '<' && src[i + 1] === '<' && src[i + 2] !== '<') {
      const m = /^<<-?\s*(['"]?)([A-Za-z_]\w*)\1/.exec(src.slice(i));
      if (m) {
        heredocs.push(m[2]);
        out += m[0];
        i += m[0].length;
      } else {
        out += '<<';
        i += 2;
      }
    } else if (c === "'") {
      const e = src.indexOf("'", i + 1);
      const end = e < 0 ? n : e + 1;
      out += "'" + blank(src.slice(i + 1, end - 1)) + "'";
      i = end;
    } else if (c === '"') {
      out += '"';
      i++;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\') {
          out += '  ';
          i += 2;
        } else if (src[i] === '$' && src[i + 1] === '(') {
          const close = matchClose(src, i + 1);
          out += src.slice(i, close + 1);
          i = close + 1;
        } else {
          out += src[i] === '\n' ? '\n' : ' ';
          i++;
        }
      }
      if (i < n) {
        out += '"';
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

const COMMAND_PREFIX = /(?:^|[;&|({`!]|\$\(|\b(?:then|do|else|elif|if|while|until|time|exec|command|sudo)\s)\s*$/;

/** Posiciones donde `name` aparece en posición de comando dentro de `text`. */
export function commandCalls(text: string, name: string, caseInsensitive = false): number[] {
  const esc = name.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const re = new RegExp(`(?<![\\w$.\\-/:])${esc}(?![\\w.\\-=:/])`, caseInsensitive ? 'gi' : 'g');
  const out: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
    if (COMMAND_PREFIX.test(text.slice(lineStart, m.index))) out.push(m.index);
  }
  return out;
}

export function analyzeShell(files: SourceFile[]): CodeGraph {
  const g = new GraphBuilder('shell');
  const funcs: Array<{ node: CodeNode; ft: FileText; bodyStart: number; bodyEnd: number }> = [];
  const modules: Array<{ node: CodeNode; ft: FileText; lines: number[] }> = [];
  const byName = new Map<string, CodeNode>();

  for (const f of files) {
    const ft = fileText(f, maskShell);
    const ranges: Array<[number, number]> = [];
    const re = /(^|[\n;])[ \t]*(?:function[ \t]+([\w:.\-]+)[ \t]*(?:\([ \t]*\))?|([\w:.\-]+)[ \t]*\([ \t]*\))[ \t\n]*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(ft.masked))) {
      const name = m[2] ?? m[3];
      const start = m.index + m[1].length + (m[0].slice(m[1].length).length - m[0].slice(m[1].length).trimStart().length);
      const open = m.index + m[0].length - 1;
      const close = matchClose(ft.masked, open);
      const node = g.add(ft, { name, kind: 'function', start, end: close + 1, signature: `${name}()` });
      funcs.push({ node, ft, bodyStart: open + 1, bodyEnd: close });
      if (!byName.has(name)) byName.set(name, node);
      ranges.push([node.line, node.endLine]);
      re.lastIndex = close + 1;
    }
    const top = linesOutside(ft.lines.length, ranges);
    const mod = g.addModule(ft, top);
    if (mod) modules.push({ node: mod, ft, lines: top });
  }

  // Llamadas indirectas con el nombre escrito tal cual: `cmd=deploy; $cmd`, `eval "deploy …"`, `trap cleanup EXIT`.
  // Lo calculado en tiempo de ejecución (`"$@"`, `$1`, nombres armados con variables) no se puede resolver.
  const fnVars = new Map<string, Map<string, string>>();
  for (const { ft } of [...funcs, ...modules]) {
    if (fnVars.has(ft.file)) continue;
    const vars = new Map<string, string>();
    for (const m of ft.src.matchAll(/(?<![\w$])(?:local\s+|declare\s+|readonly\s+)?([A-Za-z_]\w*)=(['"]?)([\w:.\-]+)\2(?=[\s;)]|$)/g))
      if (byName.has(m[3])) vars.set(m[1], m[3]);
    fnVars.set(ft.file, vars);
  }
  const atCommand = (ft: FileText, pos: number) => COMMAND_PREFIX.test(ft.masked.slice(ft.masked.lastIndexOf('\n', pos - 1) + 1, pos));
  const indirect = (ft: FileText, text: string, offset: number): Array<[string, number]> => {
    const out: Array<[string, number]> = [];
    const src = ft.src.slice(offset, offset + text.length);
    const vars = fnVars.get(ft.file)!;
    for (const m of src.matchAll(/"?\$\{?([A-Za-z_]\w*)\}?"?(?=[\s;|&)]|$)/g)) {
      const fn = vars.get(m[1]);
      if (fn && atCommand(ft, offset + m.index)) out.push([fn, m.index]);
    }
    for (const m of src.matchAll(/\b(eval|trap)\s+(['"]?)\s*([\w:.\-]+)/g))
      if (byName.has(m[3]) && atCommand(ft, offset + m.index)) out.push([m[3], m.index]);
    return out;
  };
  const scan = (owner: CodeNode, ft: FileText, text: string, offset: number) => {
    for (const [name, target] of byName)
      for (const p of commandCalls(text, name)) g.edge(owner.id, target.id, 'call', g.line(ft, offset + p));
    for (const [name, p] of indirect(ft, text, offset)) g.edge(owner.id, byName.get(name)!.id, 'call', g.line(ft, offset + p));
  };
  for (const fn of funcs) scan(fn.node, fn.ft, fn.ft.masked.slice(fn.bodyStart, fn.bodyEnd), fn.bodyStart);
  for (const md of modules)
    for (const l of md.lines) {
      const start = md.ft.starts[l];
      scan(md.node, md.ft, md.ft.masked.slice(start, md.ft.starts[l + 1] ?? md.ft.masked.length), start);
    }
  return g.result(files);
}
