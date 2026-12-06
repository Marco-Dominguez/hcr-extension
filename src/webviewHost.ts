import * as vscode from 'vscode';
import { CodeGraph, Language, SourceFile, detectLanguage, guessLanguage } from './analyzer';
import { buildHtml, makeNonce } from './webviewHtml';

export const SUPPORTED_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|cs|py|java|go|php|dart|vue|svelte|astro)$/i;

export function getConfig() {
  const c = vscode.workspace.getConfiguration('hrc');
  return {
    maxFiles: c.get<number>('maxFiles', 400),
    exclude: c.get<string>('exclude', '**/{node_modules,bin,obj,dist,out,build,.git,.vs,.venv,venv,__pycache__,coverage}/**'),
    codeLinesPerBlock: c.get<number>('codeLinesPerBlock', 18),
    showFunctionTypeUsage: c.get<boolean>('showFunctionTypeUsage', false),
    maxBlockWidth: c.get<number>('maxBlockWidth', 640),
  };
}

export function setupWebview(webview: vscode.Webview, extensionUri: vscode.Uri) {
  const media = vscode.Uri.joinPath(extensionUri, 'media');
  webview.options = { enableScripts: true, localResourceRoots: [media] };
  const nonce = makeNonce();
  const css = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.css'));
  const js = webview.asWebviewUri(vscode.Uri.joinPath(media, 'main.js'));
  webview.html = buildHtml({
    cspSource: webview.cspSource,
    nonce,
    styleTag: `<link rel="stylesheet" href="${css}" />`,
    scriptTag: `<script nonce="${nonce}" src="${js}"></script>`,
  });
}

export function languageFor(doc: vscode.TextDocument): Language | undefined {
  switch (doc.languageId) {
    case 'typescript':
    case 'typescriptreact':
      return 'typescript';
    case 'javascript':
    case 'javascriptreact':
      return 'javascript';
    case 'csharp':
      return 'csharp';
    case 'python':
      return 'python';
    case 'java':
      return 'java';
    case 'go':
      return 'go';
    case 'php':
      return 'php';
    case 'dart':
      return 'dart';
  }
  return detectLanguage(doc.uri.path);
}

export function postGraph(
  webview: vscode.Webview,
  graph: CodeGraph,
  meta: { title: string; mode: 'file' | 'project' | 'paste' },
  focusLine?: number,
) {
  const cfg = getConfig();
  void webview.postMessage({
    type: 'graph',
    graph,
    meta: { ...meta, config: { codeLinesPerBlock: cfg.codeLinesPerBlock, showFunctionTypeUsage: cfg.showFunctionTypeUsage, maxBlockWidth: cfg.maxBlockWidth } },
    focusLine,
  });
}

/** Abre un archivo en un editor de texto y selecciona el rango indicado. */
export async function revealInText(uri: vscode.Uri, line: number, endLine: number | undefined, column: vscode.ViewColumn) {
  const doc = await vscode.workspace.openTextDocument(uri);
  const start = new vscode.Position(line, 0);
  const range = new vscode.Range(start, start);
  const editor = await vscode.window.showTextDocument(doc, { viewColumn: column, selection: range, preview: false });
  const end = Math.min(endLine ?? line, doc.lineCount - 1);
  editor.revealRange(new vscode.Range(start, new vscode.Position(end, 0)), vscode.TextEditorRevealType.AtTop);
  return editor;
}

/**
 * Divide código pegado en varios archivos virtuales usando líneas
 * `// file: nombre.ts` o `# file: nombre.py` como separadores.
 */
export function splitPasted(code: string, lang: string): SourceFile[] {
  const re = /^\s*(?:\/\/|#|--)\s*file\s*:\s*(\S+)\s*$/gim;
  const marks: Array<{ name: string; start: number; after: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) marks.push({ name: m[1], start: m.index, after: m.index + m[0].length });
  const forced = lang && lang !== 'auto' ? (lang as Language) : undefined;
  const ext = (l: Language) => ({ typescript: '.ts', javascript: '.js', csharp: '.cs', python: '.py', java: '.java', go: '.go', php: '.php', dart: '.dart' })[l];
  if (!marks.length) {
    const language = forced ?? guessLanguage(code);
    return [{ path: `pegado${ext(language)}`, text: code, language }];
  }
  const files: SourceFile[] = [];
  if (code.slice(0, marks[0].start).trim()) {
    const t = code.slice(0, marks[0].start);
    const language = forced ?? guessLanguage(t);
    files.push({ path: `pegado${ext(language)}`, text: t, language });
  }
  marks.forEach((mk, i) => {
    // conservar números de línea: rellenar con líneas vacías lo anterior no hace falta, cada archivo empieza en 0
    const text = code.slice(mk.after + 1, i + 1 < marks.length ? marks[i + 1].start : code.length);
    const language = forced ?? detectLanguage(mk.name) ?? guessLanguage(text);
    files.push({ path: mk.name, text, language });
  });
  return files;
}
