/**
 * Barra de estado: mientras una vista de HRC está activa muestra qué se visualiza y en qué modo
 * se resolvieron las llamadas (exacto, mixto o aproximado). Clic: alternar con la vista de texto.
 */
import * as vscode from 'vscode';
import { CodeGraph } from './analyzer';

interface Info {
  title: string;
  mode: 'file' | 'project' | 'paste';
  analysis: 'exact' | 'mixed' | 'approx';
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
  const analysis = !heur ? 'exact' : exactCalls === 0 ? 'approx' : exactCalls === calls.length ? 'exact' : 'mixed';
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
  const icon = info.analysis === 'exact' ? '$(pass)' : info.analysis === 'mixed' ? '$(circle-large-outline)' : '$(question)';
  const label = info.analysis === 'exact' ? vscode.l10n.t('exact') : info.analysis === 'mixed' ? vscode.l10n.t('mixed') : vscode.l10n.t('approximate');
  item.text = `$(type-hierarchy-sub) ${info.title} · ${icon} ${label}`;
  const md = new vscode.MarkdownString(undefined, true);
  const what = info.mode === 'file' ? vscode.l10n.t('file') : info.mode === 'paste' ? vscode.l10n.t('pasted code') : vscode.l10n.t('folder / selection');
  md.appendMarkdown(`**HRC** · ${what}: ${info.title}\n\n`);
  md.appendMarkdown(vscode.l10n.t('{0} blocks · {1} calls', info.blocks, info.calls));
  if (info.calls) md.appendMarkdown(' ' + vscode.l10n.t('({0} exact)', info.exactCalls));
  md.appendMarkdown(
    '\n\n' +
      vscode.l10n.t('**{0}** mode: ', label) +
      (info.analysis === 'exact'
        ? vscode.l10n.t('calls resolved by the compiler or the language extension.')
        : info.analysis === 'mixed'
          ? vscode.l10n.t('some calls were resolved by the language extension; the rest, by the heuristic analyzer.')
          : vscode.l10n.t('calls inferred by the heuristic analyzer.')),
  );
  item.tooltip = md;
  item.command = info.mode === 'file' ? { command: 'hrc.toggleView', title: vscode.l10n.t('Back to the text view') } : undefined;
  item.show();
}
