/**
 * Resolución exacta con las extensiones de lenguaje instaladas en VS Code.
 * El analizador heurístico dibuja el grafo al instante; después, si la extensión del lenguaje
 * ofrece jerarquía de llamadas (`vscode.prepareCallHierarchy` + `vscode.provideOutgoingCalls`),
 * las llamadas salientes de cada función se reemplazan por las que conoce el compilador.
 * Las funciones para las que la extensión no responde conservan las llamadas heurísticas.
 */
import * as vscode from 'vscode';
import { CodeEdge, CodeGraph, CodeNode, FLOW_KINDS } from './analyzer';

/** Lenguajes con analizador propio exacto (el compilador de TypeScript): no necesitan la extensión. */
const ALREADY_EXACT = new Set(['typescript', 'javascript']);

export interface RefineResult {
  graph: CodeGraph;
  /** Funciones cuyas llamadas se resolvieron con la extensión del lenguaje. */
  exactNodes: number;
  /** Funciones consultadas. */
  queried: number;
}

/** Posición del nombre de la función en su línea de declaración (donde la extensión espera el cursor). */
function namePosition(doc: vscode.TextDocument, node: CodeNode): vscode.Position | undefined {
  const name = node.kind === 'constructor' ? node.label.split(/::|\.|#/).slice(-2)[0] : node.name;
  for (let l = node.line; l <= Math.min(node.endLine, node.line + 3, doc.lineCount - 1); l++) {
    const text = doc.lineAt(l).text;
    const re = new RegExp(`(?<![\\w$])${name.replace(/[$^.*+?()[\]{}|\\]/g, '\\$&')}(?![\\w$])`);
    const m = re.exec(text);
    if (m) return new vscode.Position(l, m.index);
    if (node.kind === 'constructor') {
      const alt = /(?<![\w$])(constructor|init|__init__|__construct|new)(?![\w$])/.exec(text);
      if (alt) return new vscode.Position(l, alt.index);
    }
  }
  return undefined;
}

/** Nodo de flujo más interno que contiene la línea dada de un archivo. */
function nodeAt(byFile: Map<string, CodeNode[]>, file: string, line: number): CodeNode | undefined {
  const list = byFile.get(file);
  if (!list) return undefined;
  let best: CodeNode | undefined;
  for (const n of list) if (line >= n.line && line <= n.endLine && (!best || n.endLine - n.line < best.endLine - best.line)) best = n;
  return best;
}

export async function refineWithCallHierarchy(graph: CodeGraph, token?: vscode.CancellationToken): Promise<RefineResult> {
  const flow = graph.nodes.filter((n) => FLOW_KINDS.has(n.kind) && n.name !== '<module>' && !ALREADY_EXACT.has(n.language));
  const result: RefineResult = { graph, exactNodes: 0, queried: 0 };
  if (!flow.length) return result;

  const byFile = new Map<string, CodeNode[]>();
  for (const n of graph.nodes) {
    if (!FLOW_KINDS.has(n.kind)) continue;
    const key = process.platform === 'win32' ? n.file.toLowerCase() : n.file;
    byFile.set(key, [...(byFile.get(key) ?? []), n]);
  }
  const fileKey = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

  const docs = new Map<string, vscode.TextDocument | null>();
  const openDoc = async (file: string) => {
    if (!docs.has(file)) {
      try {
        docs.set(file, await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
      } catch {
        docs.set(file, null);
      }
    }
    return docs.get(file) ?? undefined;
  };

  const exactEdges = new Map<string, CodeEdge[]>();
  for (const node of flow) {
    if (token?.isCancellationRequested) break;
    const doc = await openDoc(node.file);
    if (!doc) continue;
    const pos = namePosition(doc, node);
    if (!pos) continue;
    result.queried++;
    let items: vscode.CallHierarchyItem[] | undefined;
    try {
      items = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>('vscode.prepareCallHierarchy', doc.uri, pos);
    } catch {
      items = undefined;
    }
    if (!items?.length) continue;
    let outgoing: vscode.CallHierarchyOutgoingCall[] | undefined;
    try {
      outgoing = await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>('vscode.provideOutgoingCalls', items[0]);
    } catch {
      outgoing = undefined;
    }
    if (!outgoing) continue;
    const edges: CodeEdge[] = [];
    for (const call of outgoing) {
      if (call.to.uri.scheme !== 'file') continue;
      const target = nodeAt(byFile, fileKey(call.to.uri.fsPath), call.to.selectionRange.start.line);
      if (!target || target.id === node.id) continue;
      const prev = edges.find((e) => e.to === target.id);
      if (prev) prev.count += call.fromRanges.length || 1;
      else edges.push({ from: node.id, to: target.id, kind: 'call', count: call.fromRanges.length || 1, line: call.fromRanges[0]?.start.line, exact: true });
    }
    exactEdges.set(node.id, edges);
  }

  if (!exactEdges.size) return result;
  result.exactNodes = exactEdges.size;
  // las llamadas de las funciones resueltas se reemplazan; el resto (usos de tipos, herencia, miembros) se conserva
  const kept = graph.edges.filter((e) => !(e.kind === 'call' && exactEdges.has(e.from)));
  result.graph = { ...graph, edges: [...kept, ...[...exactEdges.values()].flat()] };
  return result;
}
