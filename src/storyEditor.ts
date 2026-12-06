/**
 * Editor personalizado: el mismo archivo abierto como "historia horizontal".
 * Se alterna con el editor de texto normal mediante el comando hrc.toggleView.
 */
import * as vscode from 'vscode';
import { analyze } from './analyzer';
import { languageFor, postGraphRefined, revealInText, setupWebview } from './webviewHost';
import { setActiveView } from './statusBar';

export const VIEW_TYPE = 'hrc.storyView';

export class StoryEditorProvider implements vscode.CustomTextEditorProvider {
  /** Línea a enfocar cuando se abra la vista de un archivo (viene del cursor del editor de texto). */
  static pendingFocus = new Map<string, number | undefined>();
  /** Última línea seleccionada en cada vista abierta (para volver al texto en el mismo sitio). */
  static lastLine = new Map<string, number | undefined>();
  static panels = new Map<string, vscode.WebviewPanel>();

  static register(ctx: vscode.ExtensionContext): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(VIEW_TYPE, new StoryEditorProvider(ctx), {
      webviewOptions: { retainContextWhenHidden: true },
      supportsMultipleEditorsPerDocument: true,
    });
  }

  constructor(private readonly ctx: vscode.ExtensionContext) {}

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const key = document.uri.toString();
    StoryEditorProvider.panels.set(key, panel);
    setupWebview(panel.webview, this.ctx.extensionUri);

    const fileName = document.uri.path.split('/').pop() ?? document.uri.path;
    const filePath = document.uri.scheme === 'file' ? document.uri.fsPath : document.uri.toString();

    let seq = 0;
    let disposed = false;
    const update = (focusLine?: number) => {
      if (disposed) return;
      const graph = analyze([{ path: filePath, text: document.getText(), language: languageFor(document) }]);
      const mine = ++seq;
      void postGraphRefined(panel.webview, graph, { title: fileName, mode: 'file' }, () => !disposed && mine === seq && document.uri.scheme === 'file' && !document.isDirty, focusLine);
    };

    let timer: NodeJS.Timeout | undefined;
    setActiveView(panel.webview, panel.active);
    const subs: vscode.Disposable[] = [
      panel.onDidChangeViewState((e) => setActiveView(panel.webview, e.webviewPanel.active)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.uri.toString() !== key) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => update(), 400);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('hrc')) update();
      }),
      vscode.window.onDidChangeActiveColorTheme(() => update()),
      panel.webview.onDidReceiveMessage(async (msg) => {
        switch (msg?.type) {
          case 'ready': {
            const line = StoryEditorProvider.pendingFocus.get(key);
            StoryEditorProvider.pendingFocus.delete(key);
            update(line);
            break;
          }
          case 'refresh':
            update();
            break;
          case 'selection':
            StoryEditorProvider.lastLine.set(key, typeof msg.line === 'number' ? msg.line : undefined);
            break;
          case 'reveal':
            // Abrir el código al lado para no perder la historia
            await revealInText(document.uri, msg.line, msg.endLine, vscode.ViewColumn.Beside);
            break;
          case 'toggle':
            if (typeof msg.line === 'number') StoryEditorProvider.lastLine.set(key, msg.line);
            await vscode.commands.executeCommand('hrc.toggleView');
            break;
          case 'openFolder':
            await vscode.commands.executeCommand('hrc.visualizeFolder', vscode.Uri.joinPath(document.uri, '..'));
            break;
        }
      }),
    ];

    panel.onDidDispose(() => {
      disposed = true;
      seq++;
      setActiveView(panel.webview, false);
      if (timer) clearTimeout(timer);
      subs.forEach((s) => s.dispose());
      if (StoryEditorProvider.panels.get(key) === panel) StoryEditorProvider.panels.delete(key);
    });
  }
}
