/**
 * Editor personalizado: el mismo archivo abierto como "historia horizontal".
 * Se alterna con el editor de texto normal mediante el comando hrc.toggleView.
 */
import * as path from 'path';
import * as vscode from 'vscode';
import { analyze, angularTemplateFiles, htmlScriptFiles, SourceFile } from './analyzer';
import { asksOnOpen, collectDependencies, depsLanguageOf, focusOnFile } from './dependencies';
import { languageFor, postGraphRefined, readSource, revealInText, setupWebview } from './webviewHost';
import { setActiveView } from './statusBar';

export const VIEW_TYPE = 'hrc.storyView';

export class StoryEditorProvider implements vscode.CustomTextEditorProvider {
  /** Línea a enfocar cuando se abra la vista de un archivo (viene del cursor del editor de texto). */
  static pendingFocus = new Map<string, number | undefined>();
  /** Vistas que deben abrirse ya con las dependencias importadas (menú contextual del explorador). */
  static pendingDeps = new Map<string, boolean>();
  /** Activa las dependencias en una vista ya abierta. */
  static enableDeps = new Map<string, () => void>();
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
    // «Importar dependencias»: solo archivos del disco en lenguajes con imports que se puedan seguir
    const canImportDeps = document.uri.scheme === 'file' && !!depsLanguageOf(filePath, document.getText());
    const isTemplate = depsLanguageOf(filePath, document.getText()) === 'template';
    /** Plantillas: buscar en el workspace quién las nombra (respeta hrc.exclude). */
    const find = async (glob: string) => {
      const folder = vscode.workspace.getWorkspaceFolder(document.uri);
      if (!folder) return [];
      const exclude = vscode.workspace.getConfiguration('hrc').get<string>('exclude') || undefined;
      return (await vscode.workspace.findFiles(new vscode.RelativePattern(folder, glob), exclude, 400)).map((u) => u.fsPath);
    };
    const root = () => vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
    const mainSource = (): SourceFile => ({ path: filePath, text: document.getText(), language: languageFor(document) });

    let seq = 0;
    let disposed = false;
    let withDeps = false;
    let started = false;
    /** Plantillas de Angular cargadas: si se editan, la vista se actualiza. */
    let watched = new Set<string>();
    /** `announce`: el usuario acaba de activarlo; si no hay nada que importar, se le dice. */
    const update = async (focusLine?: number, announce = false) => {
      if (disposed) return;
      const mine = ++seq;
      const main = mainSource();
      let files = [main];
      if (withDeps && canImportDeps) {
        const deps = await collectDependencies(main, { read: readSource, root: root(), find });
        if (disposed || mine !== seq) return;
        if (!deps.length && announce) {
          withDeps = false;
          void vscode.window.showInformationMessage(vscode.l10n.t('HRC: {0} does not import any project files that can be found.', fileName));
        }
        files = [main, ...deps];
      }
      // Angular: la plantilla (templateUrl) es parte del propio componente, se carga siempre
      const templates = document.uri.scheme === 'file' ? await angularTemplateFiles([main], readSource) : [];
      // página HTML: sus <script src> locales se cargan siempre (de ellos se muestra solo lo que usa la página)
      const scripts = document.uri.scheme === 'file' ? await htmlScriptFiles([main], readSource, root) : [];
      if (disposed || mine !== seq) return;
      files = [...files, ...templates, ...scripts];
      watched = new Set([...templates, ...scripts].map((t) => t.path.toLowerCase()));
      let graph = analyze(files);
      if (files.length > 1) graph = focusOnFile(graph, [filePath, ...templates.map((t) => t.path)], { callers: isTemplate });
      const meta = { title: fileName, mode: 'file' as const, canImportDeps, withDeps, depsCount: files.length - 1 - templates.length - scripts.length, mainFile: filePath };
      void postGraphRefined(panel.webview, graph, meta, () => !disposed && mine === seq && document.uri.scheme === 'file' && !document.isDirty, focusLine);
    };

    /** C, C++ y protobuf: al abrir la vista se pregunta si importar (solo si hay algo que importar). */
    const askOnOpen = async (): Promise<boolean> => {
      if (!canImportDeps || !asksOnOpen(filePath)) return false;
      if (!vscode.workspace.getConfiguration('hrc').get<boolean>('askImportDependencies', true)) return false;
      const deps = await collectDependencies(mainSource(), { read: readSource, root: root() });
      if (!deps.length || disposed) return false;
      const names = deps.map((d) => path.basename(d.path));
      const shown = names.length > 6 ? vscode.l10n.t('{0} and {1} more', names.slice(0, 6).join(', '), names.length - 6) : names.join(', ');
      const importar: vscode.MessageItem = { title: vscode.l10n.t('Import') };
      const nunca: vscode.MessageItem = { title: vscode.l10n.t("Don't ask again") };
      const r = await vscode.window.showInformationMessage<vscode.MessageItem>(
        vscode.l10n.t('Import the dependencies of {0}?', fileName),
        {
          modal: true,
          detail: deps.length === 1
            ? vscode.l10n.t('It includes 1 project file ({0}). What the file uses from it will also be shown. You can change this later with the «Import dependencies» button.', shown)
            : vscode.l10n.t('It includes {0} project files ({1}). What the file uses from them will also be shown. You can change this later with the «Import dependencies» button.', deps.length, shown),
        },
        importar,
        nunca,
        { title: vscode.l10n.t("Don't import"), isCloseAffordance: true },
      );
      if (r === nunca) await vscode.workspace.getConfiguration('hrc').update('askImportDependencies', false, vscode.ConfigurationTarget.Global);
      return r === importar;
    };

    StoryEditorProvider.enableDeps.set(key, () => {
      if (!canImportDeps || withDeps) return;
      withDeps = true;
      if (started) void update(undefined, true);
    });

    let timer: NodeJS.Timeout | undefined;
    setActiveView(panel.webview, panel.active);
    const subs: vscode.Disposable[] = [
      panel.onDidChangeViewState((e) => setActiveView(panel.webview, e.webviewPanel.active)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.uri.toString() !== key && !(e.document.uri.scheme === 'file' && watched.has(e.document.uri.fsPath.toLowerCase()))) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void update(), 400);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('hrc') && !e.affectsConfiguration('hrc.askImportDependencies')) void update();
      }),
      vscode.window.onDidChangeActiveColorTheme(() => void update()),
      panel.webview.onDidReceiveMessage(async (msg) => {
        switch (msg?.type) {
          case 'ready': {
            const line = StoryEditorProvider.pendingFocus.get(key);
            StoryEditorProvider.pendingFocus.delete(key);
            if (!started) {
              const pending = StoryEditorProvider.pendingDeps.get(key);
              StoryEditorProvider.pendingDeps.delete(key);
              if (pending) withDeps = canImportDeps;
              else if (!withDeps) withDeps = await askOnOpen();
              started = true;
            }
            void update(line, withDeps);
            break;
          }
          case 'refresh':
            void update();
            break;
          case 'importDeps':
            withDeps = !withDeps && canImportDeps;
            void update(undefined, withDeps);
            break;
          case 'selection':
            StoryEditorProvider.lastLine.set(key, typeof msg.line === 'number' ? msg.line : undefined);
            break;
          case 'reveal': {
            // Abrir el código al lado para no perder la historia (un bloque de una dependencia abre su archivo)
            const other = typeof msg.file === 'string' && msg.file !== filePath && path.isAbsolute(msg.file);
            await revealInText(other ? vscode.Uri.file(msg.file) : document.uri, msg.line, msg.endLine, vscode.ViewColumn.Beside);
            break;
          }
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
      if (StoryEditorProvider.panels.get(key) === panel) {
        StoryEditorProvider.panels.delete(key);
        StoryEditorProvider.enableDeps.delete(key);
      }
    });
  }
}
