/**
 * Panel independiente para visualizar varios archivos (carpeta, selección, workspace)
 * o código pegado.
 */
import * as vscode from 'vscode';
import { SourceFile, analyze, angularTemplateFiles, htmlScriptFiles } from './analyzer';
import { postGraph, postGraphRefined, readSource, revealInText, setupWebview, splitPasted } from './webviewHost';
import { setActiveView } from './statusBar';

type Source = { kind: 'uris'; uris: vscode.Uri[]; title: string } | { kind: 'paste' };

export class StoryPanel {
  private files: SourceFile[] = [];
  private readonly disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;
  private seq = 0;

  static open(ctx: vscode.ExtensionContext, source: Source) {
    const title = source.kind === 'paste' ? vscode.l10n.t('Story: pasted code') : vscode.l10n.t('Story: {0}', source.title);
    const panel = vscode.window.createWebviewPanel('hrc.storyPanel', title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(ctx.extensionUri, 'media')],
    });
    panel.iconPath = new vscode.ThemeIcon('type-hierarchy-sub');
    return new StoryPanel(ctx, panel, source);
  }

  private constructor(
    ctx: vscode.ExtensionContext,
    private readonly panel: vscode.WebviewPanel,
    private readonly source: Source,
  ) {
    setupWebview(panel.webview, ctx.extensionUri);
    panel.onDidDispose(() => this.dispose(), null, this.disposables);
    setActiveView(panel.webview, panel.active);
    panel.onDidChangeViewState((e) => setActiveView(panel.webview, e.webviewPanel.active), null, this.disposables);
    panel.webview.onDidReceiveMessage((m) => this.onMessage(m), null, this.disposables);

    if (source.kind === 'uris') {
      const watched = new Set(source.uris.map((u) => u.toString()));
      vscode.workspace.onDidSaveTextDocument(
        (doc) => {
          if (!watched.has(doc.uri.toString())) return;
          if (this.timer) clearTimeout(this.timer);
          this.timer = setTimeout(() => void this.load(), 500);
        },
        null,
        this.disposables,
      );
    }
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('hrc') && this.post(), null, this.disposables);
    vscode.window.onDidChangeActiveColorTheme(() => this.files.length && this.post(), null, this.disposables);
  }

  private async onMessage(msg: any) {
    switch (msg?.type) {
      case 'ready':
        if (this.source.kind === 'paste') {
          if (this.files.length) this.post();
          else {
            postGraphEmpty(this.panel.webview);
            void this.panel.webview.postMessage({ type: 'openPaste' });
          }
        } else await this.load();
        break;
      case 'refresh':
        if (this.source.kind === 'uris') await this.load();
        else this.post();
        break;
      case 'analyzePaste':
        this.files = splitPasted(String(msg.code ?? ''), String(msg.language ?? 'auto'));
        this.post();
        break;
      case 'reveal':
        await this.reveal(msg.file, msg.line, msg.endLine);
        break;
    }
  }

  private async load() {
    if (this.source.kind !== 'uris') return;
    const decoder = new TextDecoder('utf-8');
    const files: SourceFile[] = [];
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: vscode.l10n.t('HRC: analyzing code…') },
      async () => {
        for (const uri of (this.source as { uris: vscode.Uri[] }).uris) {
          try {
            // Preferir el documento abierto (puede tener cambios sin guardar)
            const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
            const text = open ? open.getText() : decoder.decode(await vscode.workspace.fs.readFile(uri));
            files.push({ path: uri.fsPath, text });
          } catch {
            /* archivo ilegible: se omite */
          }
        }
        await followProtoImports(files, decoder);
        // Angular: plantillas de los componentes (templateUrl)
        files.push(...(await angularTemplateFiles(files, readSource)));
        // páginas HTML: sus <script src> locales
        files.push(...(await htmlScriptFiles(files, readSource, (f) => vscode.workspace.getWorkspaceFolder(vscode.Uri.file(f))?.uri.fsPath)));
      },
    );
    this.files = files;
    this.post();
  }

  private post() {
    if (!this.files.length && this.source.kind === 'paste') return;
    const graph = analyze(this.files);
    const title = this.source.kind === 'paste' ? vscode.l10n.t('Pasted code') : this.source.title;
    const mine = ++this.seq;
    void postGraphRefined(this.panel.webview, graph, { title, mode: this.source.kind === 'paste' ? 'paste' : 'project' }, () => mine === this.seq);
  }

  private async reveal(file: string, line: number, endLine?: number) {
    if (this.source.kind === 'uris') {
      await revealInText(vscode.Uri.file(file), line, endLine, vscode.ViewColumn.Beside);
      return;
    }
    // Código pegado: abrir un documento sin título con ese fragmento
    const f = this.files.find((x) => x.path === file);
    if (!f) return;
    const languageId = f.language ?? 'typescript';
    const doc = await vscode.workspace.openTextDocument({ content: f.text, language: languageId });
    const pos = new vscode.Position(line, 0);
    await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, selection: new vscode.Range(pos, pos) });
  }

  private dispose() {
    setActiveView(this.panel.webview, false);
    if (this.timer) clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }
}

/**
 * Protobuf: sigue los `import "x/y.proto";` de los archivos abiertos y añade los importados (también los de ellos),
 * buscándolos junto al archivo que importa y en sus carpetas padre (raíces de proto típicas) sin salir del workspace
 * (sin workspace, solo junto al archivo), hasta 100 archivos.
 * Los que no están en el disco del proyecto (p. ej. `google/protobuf/*.proto`) se omiten.
 */
async function followProtoImports(files: SourceFile[], decoder: { decode(b: Uint8Array): string }): Promise<void> {
  const seen = new Set(files.map((f) => vscode.Uri.file(f.path).toString()));
  const queue = files.filter((f) => /\.proto$/i.test(f.path));
  let added = 0;
  while (queue.length && added < 100) {
    const f = queue.shift()!;
    for (const m of f.text.matchAll(/^\s*import\s+(?:public\s+|weak\s+)?["']([^"']+\.proto)["']\s*;/gm)) {
      let dir = vscode.Uri.joinPath(vscode.Uri.file(f.path), '..');
      const root = vscode.workspace.getWorkspaceFolder(dir)?.uri.toString();
      for (let depth = 0; depth < 8; depth++) {
        const cand = vscode.Uri.joinPath(dir, m[1]);
        if (seen.has(cand.toString())) break;
        try {
          const text = decoder.decode(await vscode.workspace.fs.readFile(cand));
          seen.add(cand.toString());
          const nf = { path: cand.fsPath, text };
          files.push(nf);
          queue.push(nf);
          added++;
          break;
        } catch {
          /* no está aquí: probar en la carpeta padre */
        }
        const parent = vscode.Uri.joinPath(dir, '..');
        // sin carpeta de workspace solo se busca junto al archivo; con ella, nunca por encima de su raíz
        if (!root || parent.toString() === dir.toString() || dir.toString() === root) break;
        dir = parent;
      }
    }
  }
}

function postGraphEmpty(webview: vscode.Webview) {
  postGraph(webview, { nodes: [], edges: [], files: [], warnings: [] }, { title: vscode.l10n.t('Pasted code'), mode: 'paste' });
}
