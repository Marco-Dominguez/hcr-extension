/**
 * Barra de estado: mientras una vista de HRC está activa muestra qué se visualiza y en qué modo
 * se resolvieron las llamadas (exacto, mixto o aproximado). Clic: alternar con la vista de texto.
 */
import * as vscode from 'vscode';
import { CodeGraph } from './analyzer';

interface Info {
  title: string;
  mode: 'file' | 'project' | 'paste';
  analysis: 'exacto' | 'mixto' | 'aproximado';
  exactCalls: number;
  calls: number;
  blocks: number;
}

const infos = new WeakMap<vscode.Webview, Info>();
let item: vscode.StatusBarItem | undefined;
let active: vscode.Webview | undefined;

export function initStatusBar(ctx: vscode.ExtensionContext) {
  item = vscode.window.createStatusBarItem('hrc.status', vscode.StatusBarAlignment.Left, 100);
  item.name = 'HRC – Horizontal Code Reader';
  ctx.subscriptions.push(item);
}

/** Modo de análisis de un grafo (mismo criterio que la insignia de la vista). */
export function analysisMode(graph: CodeGraph): Pick<Info, 'analysis' | 'exactCalls' | 'calls'> {
  const heur = graph.nodes.some((n) => n.language !== 'typescript' && n.language !== 'javascript');
  const calls = graph.edges.filter((e) => e.kind === 'call');
  const exactCalls = calls.filter((e) => e.exact).length;
  const analysis = !heur ? 'exacto' : exactCalls === 0 ? 'aproximado' : exactCalls === calls.length ? 'exacto' : 'mixto';
  return { analysis, exactCalls, calls: calls.length };
}

export function recordStatus(webview: vscode.Webview, graph: CodeGraph, meta: { title: string; mode: Info['mode'] }) {
  infos.set(webview, { title: meta.title, mode: meta.mode, blocks: graph.nodes.length, ...analysisMode(graph) });
  if (active === webview) render();
}

/** Llamar cuando una vista de HRC gana o pierde el foco. */
export function setActiveView(webview: vscode.Webview, isActive: boolean) {
  if (isActive) active = webview;
  else if (active === webview) active = undefined;
  render();
}

function render() {
  if (!item) return;
  const info = active && infos.get(active);
  if (!info) {
    item.hide();
    return;
  }
  const icon = info.analysis === 'exacto' ? '$(pass)' : info.analysis === 'mixto' ? '$(circle-large-outline)' : '$(question)';
  item.text = `$(type-hierarchy-sub) ${info.title} · ${icon} ${info.analysis}`;
  const md = new vscode.MarkdownString(undefined, true);
  md.appendMarkdown(`**HRC** · ${info.mode === 'file' ? 'archivo' : info.mode === 'paste' ? 'código pegado' : 'carpeta / selección'}: ${info.title}\n\n`);
  md.appendMarkdown(`${info.blocks} bloques · ${info.calls} llamadas`);
  if (info.calls) md.appendMarkdown(` (${info.exactCalls} exactas)`);
  md.appendMarkdown(
    `\n\nModo **${info.analysis}**: ${
      info.analysis === 'exacto'
        ? 'llamadas resueltas por el compilador o la extensión del lenguaje.'
        : info.analysis === 'mixto'
          ? 'parte de las llamadas las resolvió la extensión del lenguaje; el resto, el analizador heurístico.'
          : 'llamadas deducidas por el analizador heurístico.'
    }`,
  );
  item.tooltip = md;
  item.command = info.mode === 'file' ? { command: 'hrc.toggleView', title: 'Volver a la vista de texto' } : undefined;
  item.show();
}
