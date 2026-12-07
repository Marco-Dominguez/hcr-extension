import * as vscode from 'vscode';
import { refineWithCallHierarchy } from './lsp';
import { recordStatus } from './statusBar';
import { activeTokenColors } from './themeColors';
import { CodeGraph, FLOW_KINDS, LANGUAGES, Language, SUPPORTED_FILE_RE, SourceFile, detectLanguage, guessLanguage, languageFromVscodeId } from './analyzer';
import { buildHtml, makeNonce } from './webviewHtml';

export const SUPPORTED_EXT = SUPPORTED_FILE_RE;

export function getConfig() {
  const c = vscode.workspace.getConfiguration('hrc');
  return {
    maxFiles: c.get<number>('maxFiles', 400),
    exclude: c.get<string>('exclude', '**/{node_modules,bin,obj,dist,out,build,.git,.vs,.venv,venv,__pycache__,coverage}/**'),
    codeLinesPerBlock: c.get<number>('codeLinesPerBlock', 18),
    showFunctionTypeUsage: c.get<boolean>('showFunctionTypeUsage', false),
    maxBlockWidth: c.get<number>('maxBlockWidth', 640),
    exactResolution: c.get<boolean>('exactResolution', true),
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
    bundle: vscode.l10n.bundle ?? {},
    lang: vscode.env.language,
  });
}

export function languageFor(doc: vscode.TextDocument): Language | undefined {
  return languageFromVscodeId(doc.languageId) ?? detectLanguage(doc.uri.path);
}

/** Datos de la vista que acompañan al grafo. */
export interface ViewMeta {
  title: string;
  mode: 'file' | 'project' | 'paste';
  /** Vista de archivo: se ofrece «Importar dependencias». */
  canImportDeps?: boolean;
  withDeps?: boolean;
  depsCount?: number;
  /** Archivo de la vista (los demás son dependencias). */
  mainFile?: string;
}

/** Lee un archivo del disco (o del editor, si está abierto con cambios sin guardar). */
export async function readSource(file: string): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === 'file' && d.uri.fsPath.toLowerCase() === file.toLowerCase());
  if (open) return open.getText();
  try {
    return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(vscode.Uri.file(file)));
  } catch {
    return undefined;
  }
}

export function postGraph(
  webview: vscode.Webview,
  graph: CodeGraph,
  meta: ViewMeta,
  focusLine?: number,
) {
  const cfg = getConfig();
  recordStatus(webview, graph, meta);
  // la vista puede haberse cerrado mientras se refinaba el grafo: postMessage lanzaría «Webview is disposed»
  safePost(webview, {
    type: 'graph',
    graph,
    meta: {
      ...meta,
      config: { codeLinesPerBlock: cfg.codeLinesPerBlock, showFunctionTypeUsage: cfg.showFunctionTypeUsage, maxBlockWidth: cfg.maxBlockWidth, tokenColors: activeTokenColors() ?? null },
    },
    focusLine,
  });
}

/** postMessage que no falla si la vista ya se cerró. */
export function safePost(webview: vscode.Webview, msg: unknown) {
  try {
    webview.postMessage(msg).then(undefined, () => undefined);
  } catch {
    // vista cerrada
  }
}

/**
 * Publica el grafo heurístico al instante y, si está activada la resolución exacta, lo vuelve a publicar
 * con las llamadas que resuelve la extensión del lenguaje. `isCurrent` evita publicar resultados viejos.
 */
export async function postGraphRefined(
  webview: vscode.Webview,
  graph: CodeGraph,
  meta: ViewMeta,
  isCurrent: () => boolean,
  focusLine?: number,
) {
  postGraph(webview, graph, meta, focusLine);
  if (meta.mode === 'paste' || !getConfig().exactResolution) return;
  // La extensión del lenguaje puede estar arrancando o indexando: si no responde, se reintenta
  // unas pocas veces; mientras tanto (o si no hay extensión) queda el grafo heurístico.
  for (const delay of [0, 3000, 8000, 20000]) {
    if (delay) await new Promise((res) => setTimeout(res, delay));
    if (!isCurrent()) return;
    const r = await refineWithProgress(graph, delay === 0);
    if (!r || !isCurrent()) return;
    if (r.exactNodes) {
      postGraph(webview, r.graph, meta);
      return;
    }
    if (!r.queried) return; // nada que consultar (p. ej. solo TypeScript)
  }
}

/** Muchas funciones = muchas consultas: con más de este número se muestra una notificación cancelable. */
const LARGE_REFINE = 60;

async function refineWithProgress(graph: CodeGraph, firstTry: boolean) {
  const flow = graph.nodes.filter((n) => FLOW_KINDS.has(n.kind)).length;
  const large = flow > LARGE_REFINE && firstTry;
  let cancelled = false;
  const r = await vscode.window.withProgress(
    {
      location: large ? vscode.ProgressLocation.Notification : vscode.ProgressLocation.Window,
      title: vscode.l10n.t('HRC: resolving calls with the language extension'),
      cancellable: large,
    },
    async (progress, token) => {
      let last = 0;
      const res = await refineWithCallHierarchy(graph, token, (done, total) => {
        const pct = Math.floor((done / total) * 100);
        if (pct > last) {
          progress.report({ increment: pct - last, message: `${done} de ${total} funciones` });
          last = pct;
        }
      });
      cancelled = token.isCancellationRequested;
      return res;
    },
  );
  // cancelado: se publica lo que se alcanzó a resolver y no se reintenta
  return cancelled ? (r.exactNodes ? r : undefined) : r;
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
  const ext = (l: Language) => `.${LANGUAGES[l].extensions[0]}`;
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
