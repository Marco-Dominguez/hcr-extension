/**
 * Resolución exacta con las extensiones de lenguaje instaladas en VS Code.
 * El analizador heurístico dibuja el grafo al instante; después, si la extensión del lenguaje
 * ofrece jerarquía de llamadas (`vscode.prepareCallHierarchy` + `vscode.provideOutgoingCalls`),
 * las llamadas salientes de cada función se reemplazan por las que conoce el compilador.
 * Las funciones para las que la extensión no responde conservan las llamadas heurísticas.
 */
import * as vscode from 'vscode';
import { CodeEdge, CodeGraph, CodeNode, FLOW_KINDS } from './analyzer';
import { dedentLines } from './analyzer/heuristic';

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

// --- caché por archivo y versión del documento ---------------------------------------------
// Una entrada vale mientras no cambie ni el archivo consultado ni ninguno de los archivos a los que apunta.

interface CallTarget {
  file: string;
  line: number;
  fromLine?: number;
  count: number;
}
const callCache = new Map<string, { files: Set<string>; calls: CallTarget[] }>();
let watching = false;

function watchChanges() {
  if (watching) return;
  watching = true;
  vscode.workspace.onDidChangeTextDocument((e) => {
    if (!e.contentChanges.length) return;
    const f = e.document.uri.fsPath;
    for (const [k, v] of callCache) if (v.files.has(f)) callCache.delete(k);
  });
}

async function outgoingCalls(doc: vscode.TextDocument, pos: vscode.Position): Promise<CallTarget[] | undefined> {
  watchChanges();
  const key = `${doc.uri.toString()}|${doc.version}|${pos.line}:${pos.character}`;
  const hit = callCache.get(key);
  if (hit) return hit.calls;
  let items: vscode.CallHierarchyItem[] | undefined;
  try {
    items = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>('vscode.prepareCallHierarchy', doc.uri, pos);
  } catch {
    items = undefined;
  }
  // sin respuesta no se guarda: la extensión puede estar indexando todavía
  if (!items?.length) return undefined;
  let outgoing: vscode.CallHierarchyOutgoingCall[] | undefined;
  try {
    outgoing = await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>('vscode.provideOutgoingCalls', items[0]);
  } catch {
    outgoing = undefined;
  }
  if (!outgoing) return undefined;
  const calls: CallTarget[] = outgoing
    .filter((c) => c.to.uri.scheme === 'file')
    .map((c) => ({ file: c.to.uri.fsPath, line: c.to.selectionRange.start.line, fromLine: c.fromRanges[0]?.start.line, count: c.fromRanges.length || 1 }));
  if (callCache.size > 5000) callCache.clear();
  callCache.set(key, { files: new Set([doc.uri.fsPath, ...calls.map((c) => c.file)]), calls });
  return calls;
}

/** Nodo de flujo más interno que contiene la línea dada de un archivo. */
function nodeAt(byFile: Map<string, CodeNode[]>, file: string, line: number): CodeNode | undefined {
  const list = byFile.get(file);
  if (!list) return undefined;
  let best: CodeNode | undefined;
  for (const n of list) if (line >= n.line && line <= n.endLine && (!best || n.endLine - n.line < best.endLine - best.line)) best = n;
  return best;
}

export async function refineWithCallHierarchy(
  input: CodeGraph,
  token?: vscode.CancellationToken,
  onProgress?: (done: number, total: number) => void,
): Promise<RefineResult> {
  // copia: los rangos de los nodos pueden corregirse con los símbolos del documento
  const graph: CodeGraph = { ...input, nodes: input.nodes.map((n) => ({ ...n })) };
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

  // Rangos exactos: los símbolos del documento dicen dónde empieza y acaba cada función
  let fixedRanges = 0;
  for (const file of new Set(flow.map((n) => n.file))) {
    if (token?.isCancellationRequested) break;
    const doc = await openDoc(file);
    if (!doc) continue;
    const syms = await documentSymbols(doc.uri);
    if (!syms.length) continue;
    for (const node of graph.nodes) {
      if (node.file !== file || node.name === '<module>') continue;
      const sym = matchSymbol(syms, node);
      if (!sym || (sym.range.start.line === node.line && sym.range.end.line === node.endLine)) continue;
      node.line = sym.range.start.line;
      node.endLine = sym.range.end.line;
      if (FLOW_KINDS.has(node.kind)) {
        const lines: string[] = [];
        for (let l = node.line; l <= node.endLine && l < doc.lineCount; l++) lines.push(doc.lineAt(l).text);
        node.code = dedentLines(lines);
      }
      fixedRanges++;
    }
  }

  const exactEdges = new Map<string, CodeEdge[]>();
  let done = 0;
  for (const node of flow) {
    if (token?.isCancellationRequested) break;
    onProgress?.(done++, flow.length);
    const doc = await openDoc(node.file);
    if (!doc) continue;
    const pos = namePosition(doc, node);
    if (!pos) continue;
    result.queried++;
    const outgoing = await outgoingCalls(doc, pos);
    if (!outgoing) continue;
    const edges: CodeEdge[] = [];
    for (const call of outgoing) {
      const target = nodeAt(byFile, fileKey(call.file), call.line);
      if (!target || target.id === node.id) continue;
      const prev = edges.find((e) => e.to === target.id);
      if (prev) prev.count += call.count;
      else edges.push({ from: node.id, to: target.id, kind: 'call', count: call.count, line: call.fromLine, exact: true });
    }
    exactEdges.set(node.id, edges);
  }

  // Respaldo sin jerarquía de llamadas: «ir a la definición» en cada llamada heurística
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const redirected = new Map<CodeEdge, CodeEdge>();
  for (const e of graph.edges) {
    if (token?.isCancellationRequested) break;
    if (e.kind !== 'call' || exactEdges.has(e.from) || typeof e.line !== 'number') continue;
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from || !to || ALREADY_EXACT.has(from.language)) continue;
    const doc = await openDoc(from.file);
    if (!doc || e.line >= doc.lineCount) continue;
    const pos = callPosition(doc.lineAt(e.line).text, to, e.line);
    if (!pos) continue;
    const target = await definitionNode(doc.uri, pos, byFile, fileKey);
    if (!target) continue;
    redirected.set(e, { ...e, to: target.id, exact: true });
  }

  if (!exactEdges.size && !redirected.size) {
    if (fixedRanges) result.graph = graph;
    return result;
  }
  result.exactNodes = exactEdges.size + new Set([...redirected.keys()].map((e) => e.from)).size;
  // las llamadas de las funciones resueltas se reemplazan; el resto (usos de tipos, herencia, miembros) se conserva
  const kept = graph.edges.filter((e) => !(e.kind === 'call' && exactEdges.has(e.from))).map((e) => redirected.get(e) ?? e);
  // dos llamadas heurísticas pueden acabar en el mismo destino: se unen
  const merged = new Map<string, CodeEdge>();
  for (const e of [...kept, ...[...exactEdges.values()].flat()]) {
    const k = `${e.from}|${e.to}|${e.kind}`;
    const prev = merged.get(k);
    if (prev) merged.set(k, { ...prev, count: prev.count + e.count, exact: prev.exact || e.exact });
    else merged.set(k, e);
  }
  result.graph = { ...graph, edges: [...merged.values()].filter((e) => e.from !== e.to || e.kind === 'call') };
  return result;
}

/** Columna del nombre llamado en la línea de la llamada (`obj.reserve(`, `new Foo(`, `Foo::new(`). */
function callPosition(text: string, to: CodeNode, line: number): vscode.Position | undefined {
  const names = to.kind === 'constructor' ? [to.label.split(/::|\.|#/).slice(-2)[0]] : [to.name];
  for (const name of names) {
    const re = new RegExp(`(?<![\\w$])${name.replace(/[$^.*+?()[\]{}|\\]/g, '\\$&')}\\s*[(<{]`);
    const m = re.exec(text);
    if (m) return new vscode.Position(line, m.index);
  }
  return undefined;
}

async function definitionNode(
  uri: vscode.Uri,
  pos: vscode.Position,
  byFile: Map<string, CodeNode[]>,
  fileKey: (p: string) => string,
): Promise<CodeNode | undefined> {
  let defs: Array<vscode.Location | vscode.LocationLink> | undefined;
  try {
    defs = await vscode.commands.executeCommand<Array<vscode.Location | vscode.LocationLink>>('vscode.executeDefinitionProvider', uri, pos);
  } catch {
    return undefined;
  }
  for (const d of defs ?? []) {
    const target = 'targetUri' in d ? d.targetUri : d.uri;
    const range = 'targetUri' in d ? d.targetSelectionRange ?? d.targetRange : d.range;
    if (target.scheme !== 'file') continue;
    const n = nodeAt(byFile, fileKey(target.fsPath), range.start.line);
    if (n) return n;
  }
  return undefined;
}

interface FlatSymbol {
  name: string;
  kind: vscode.SymbolKind;
  range: vscode.Range;
}

async function documentSymbols(uri: vscode.Uri): Promise<FlatSymbol[]> {
  let raw: Array<vscode.DocumentSymbol | vscode.SymbolInformation> | undefined;
  try {
    raw = await vscode.commands.executeCommand<Array<vscode.DocumentSymbol | vscode.SymbolInformation>>('vscode.executeDocumentSymbolProvider', uri);
  } catch {
    return [];
  }
  const out: FlatSymbol[] = [];
  const walk = (list: Array<vscode.DocumentSymbol | vscode.SymbolInformation>) => {
    for (const s of list) {
      if ('location' in s) out.push({ name: s.name, kind: s.kind, range: s.location.range });
      else {
        out.push({ name: s.name, kind: s.kind, range: s.range });
        walk(s.children ?? []);
      }
    }
  };
  walk(raw ?? []);
  return out;
}

/** Símbolo con el mismo nombre (o constructor) que empieza cerca de la línea del nodo. */
function matchSymbol(syms: FlatSymbol[], node: CodeNode): FlatSymbol | undefined {
  const ctorOwner = node.kind === 'constructor' ? node.label.split(/::|\.|#/).slice(-2)[0] : undefined;
  let best: FlatSymbol | undefined;
  let bestDist = 4;
  for (const s of syms) {
    // «reserve(String, int)», «OrderService::reserve», «func reserve(_:quantity:)» -> reserve
    const name = s.name.replace(/\(.*$/, '').split(/::|\./).pop()!.trim();
    const ok = ctorOwner
      ? s.kind === vscode.SymbolKind.Constructor || name === ctorOwner || /^(constructor|init|__init__|__construct|new)$/.test(name)
      : name === node.name;
    if (!ok) continue;
    const d = Math.abs(s.range.start.line - node.line);
    if (d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}
