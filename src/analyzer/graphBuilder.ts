/**
 * Ayudante para analizadores sencillos: ids únicos, creación de bloques, aristas,
 * bloque «▶ archivo» de nivel superior y extracción de código por líneas.
 */
import { dedentLines, lineIndex, posToLine } from './heuristic';
import { CodeEdge, CodeGraph, CodeNode, EdgeKind, EdgeSet, Language, NodeKind, SourceFile } from './model';

export interface FileText {
  file: string;
  src: string;
  /** Texto enmascarado (mismo largo que src). */
  masked: string;
  starts: number[];
  lines: string[];
}

export function fileText(f: SourceFile, mask: (s: string) => string): FileText {
  const src = f.text.replace(/\r\n?/g, '\n');
  return { file: f.path, src, masked: mask(src), starts: lineIndex(src), lines: src.split('\n') };
}

export function baseName(path: string): string {
  return path.replace(/\\/g, '/').split('/').pop()!;
}

export class GraphBuilder {
  readonly nodes: CodeNode[] = [];
  readonly edges = new EdgeSet();
  readonly warnings: string[] = [];
  private ids = new Set<string>();

  constructor(readonly language: Language) {}

  uniqueId(base: string): string {
    let id = base;
    let i = 2;
    while (this.ids.has(id)) id = `${base}~${i++}`;
    this.ids.add(id);
    return id;
  }

  line(ft: FileText, pos: number): number {
    return posToLine(ft.starts, pos);
  }

  /** Código entre dos posiciones, desde el inicio de la línea de `start`, sin sangría común. */
  code(ft: FileText, start: number, end: number): string {
    const ls = ft.src.lastIndexOf('\n', start - 1) + 1;
    return dedentLines(ft.src.slice(ls, end).split('\n'));
  }

  add(
    ft: FileText,
    o: { name: string; label?: string; kind: NodeKind; start: number; end: number; signature?: string; parent?: string; exported?: boolean; isAsync?: boolean; code?: string },
  ): CodeNode {
    const label = o.label ?? o.name;
    const node: CodeNode = {
      id: this.uniqueId(`${ft.file}#${label}`),
      name: o.name,
      label,
      kind: o.kind,
      parent: o.parent,
      file: ft.file,
      language: this.language,
      line: this.line(ft, o.start),
      endLine: this.line(ft, Math.max(o.start, o.end)),
      code: o.code ?? this.code(ft, o.start, o.end),
      signature: o.signature ?? ft.src.slice(o.start, ft.src.indexOf('\n', o.start) < 0 ? undefined : ft.src.indexOf('\n', o.start)).trim(),
      exported: o.exported,
      isAsync: o.isAsync,
    };
    this.nodes.push(node);
    if (o.parent) this.edges.add(o.parent, node.id, 'member');
    return node;
  }

  /** Bloque «▶ archivo» con las líneas dadas (0-based). */
  addModule(ft: FileText, lineNumbers: number[]): CodeNode | undefined {
    const ls = [...new Set(lineNumbers)].filter((l) => ft.lines[l]?.trim()).sort((a, b) => a - b);
    if (!ls.length) return undefined;
    const node: CodeNode = {
      id: this.uniqueId(`${ft.file}#<module>`),
      name: '<module>',
      label: `▶ ${baseName(ft.file)}`,
      kind: 'function',
      file: ft.file,
      language: this.language,
      line: ls[0],
      endLine: ls[ls.length - 1],
      code: dedentLines(ls.map((l) => ft.lines[l])),
      signature: 'código de nivel superior',
    };
    this.nodes.push(node);
    return node;
  }

  edge(from: string, to: string, kind: EdgeKind, line?: number) {
    this.edges.add(from, to, kind, line);
  }

  /** Grafo final. Quita los «▶ archivo» que no llaman a nada. */
  result(files: SourceFile[]): CodeGraph {
    const edges: CodeEdge[] = this.edges.values();
    const drop = new Set(this.nodes.filter((n) => n.name === '<module>' && !edges.some((e) => e.from === n.id && e.kind === 'call')).map((n) => n.id));
    return {
      nodes: this.nodes.filter((n) => !drop.has(n.id)),
      edges: edges.filter((e) => !drop.has(e.from) && !drop.has(e.to)),
      files: files.map((f) => f.path),
      warnings: this.warnings,
    };
  }
}

/** Líneas (0-based) que no caen dentro de ninguno de los rangos [inicio, fin] de líneas. */
export function linesOutside(total: number, ranges: Array<[number, number]>): number[] {
  const inside = new Uint8Array(total);
  for (const [a, b] of ranges) inside.fill(1, a, b + 1);
  const out: number[] = [];
  for (let i = 0; i < total; i++) if (!inside[i]) out.push(i);
  return out;
}
