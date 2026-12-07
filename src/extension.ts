import * as vscode from 'vscode';
import { StoryEditorProvider, VIEW_TYPE } from './storyEditor';
import { StoryPanel } from './storyPanel';
import { ALL_EXTENSIONS, COMPONENT_EXTENSIONS, LANGUAGES, LANGUAGE_IDS } from './analyzer';
import { SUPPORTED_EXT, getConfig, safePost } from './webviewHost';
import { initStatusBar } from './statusBar';
import { DEPS_EXTENSIONS } from './dependencies';

function supportedNames(): string {
  const names = [...new Set([...LANGUAGE_IDS.map((l) => LANGUAGES[l].name), ...Object.values(COMPONENT_EXTENSIONS)])];
  return vscode.l10n.t('{0} and {1}', names.slice(0, -1).join(', '), names[names.length - 1]);
}

export function activate(ctx: vscode.ExtensionContext) {
  initStatusBar(ctx);
  // el menú «con dependencias» del explorador solo aparece en estas extensiones
  void vscode.commands.executeCommand('setContext', 'hrc.depsExtensions', DEPS_EXTENSIONS);
  ctx.subscriptions.push(
    StoryEditorProvider.register(ctx),
    vscode.commands.registerCommand('hrc.toggleView', (uri?: vscode.Uri) => toggleView(uri)),
    vscode.commands.registerCommand('hrc.visualizeWithDependencies', (uri?: vscode.Uri) => visualizeWithDependencies(uri)),
    vscode.commands.registerCommand('hrc.visualizeFolder', (uri?: vscode.Uri) => visualizeFolder(ctx, uri)),
    vscode.commands.registerCommand('hrc.visualizeFiles', (uri?: vscode.Uri, uris?: vscode.Uri[]) => visualizeFiles(ctx, uri, uris)),
    vscode.commands.registerCommand('hrc.visualizeWorkspace', () => visualizeWorkspace(ctx)),
    vscode.commands.registerCommand('hrc.pasteCode', () => StoryPanel.open(ctx, { kind: 'paste' })),
  );
}

export function deactivate() {}

// ------------------------------------------------------------------ alternar vista

function findTab(group: vscode.TabGroup, uri: vscode.Uri, kind: 'text' | 'story'): vscode.Tab | undefined {
  return group.tabs.find((t) => {
    const i = t.input;
    if (kind === 'text') return i instanceof vscode.TabInputText && i.uri.toString() === uri.toString();
    return i instanceof vscode.TabInputCustom && i.viewType === VIEW_TYPE && i.uri.toString() === uri.toString();
  });
}

async function toggleView(arg?: vscode.Uri) {
  const group = vscode.window.tabGroups.activeTabGroup;
  const tab = group.activeTab;
  const input = tab?.input;

  // Historia -> texto
  if (input instanceof vscode.TabInputCustom && input.viewType === VIEW_TYPE && (!arg || arg.toString() === input.uri.toString())) {
    const uri = input.uri;
    const wasDirty = tab!.isDirty;
    const line = StoryEditorProvider.lastLine.get(uri.toString());
    const doc = await vscode.workspace.openTextDocument(uri);
    const opts: vscode.TextDocumentShowOptions = { viewColumn: group.viewColumn, preview: false };
    if (typeof line === 'number') opts.selection = new vscode.Range(line, 0, line, 0);
    const editor = await vscode.window.showTextDocument(doc, opts);
    if (typeof line === 'number') editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    const old = findTab(group, uri, 'story');
    if (old && !wasDirty) await vscode.window.tabGroups.close(old, true);
    return;
  }

  // Texto -> historia
  let uri = arg;
  if (!uri && input instanceof vscode.TabInputText) uri = input.uri;
  if (!uri) uri = vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    void vscode.window.showInformationMessage(vscode.l10n.t('HRC: open a supported code file to toggle the view.'));
    return;
  }
  if (!SUPPORTED_EXT.test(uri.path)) {
    void vscode.window.showWarningMessage(vscode.l10n.t('HRC: unsupported language. Supported: {0}.', supportedNames()));
    return;
  }
  const editor = vscode.window.activeTextEditor;
  const line = editor && editor.document.uri.toString() === uri.toString() ? editor.selection.active.line : undefined;
  const textTab = findTab(group, uri, 'text');
  const textDirty = textTab?.isDirty ?? false;

  let existing = StoryEditorProvider.panels.get(uri.toString());
  if (existing) {
    // ya abierta en algún grupo: traerla y enfocar la línea (si se cerró sin avisar, se abre de nuevo)
    try {
      existing.reveal(existing.viewColumn ?? group.viewColumn);
      if (typeof line === 'number') safePost(existing.webview, { type: 'focusLine', line });
    } catch {
      StoryEditorProvider.panels.delete(uri.toString());
      existing = undefined;
    }
  }
  if (!existing) {
    StoryEditorProvider.pendingFocus.set(uri.toString(), line);
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, { viewColumn: group.viewColumn, preview: false });
  }
  if (textTab && !textDirty) {
    const t = findTab(group, uri, 'text');
    if (t) await vscode.window.tabGroups.close(t, true);
  }
}

/** Explorador: abre la vista del archivo con las dependencias ya importadas (o las activa si ya está abierta). */
async function visualizeWithDependencies(arg?: vscode.Uri) {
  const uri = arg ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) return;
  const key = uri.toString();
  const existing = StoryEditorProvider.panels.get(key);
  if (existing) {
    try {
      existing.reveal(existing.viewColumn);
      StoryEditorProvider.enableDeps.get(key)?.();
      return;
    } catch {
      StoryEditorProvider.panels.delete(key);
    }
  }
  StoryEditorProvider.pendingDeps.set(key, true);
  await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, { preview: false });
}

// ------------------------------------------------------------------ carpetas / archivos

const GLOB = `**/*.{${ALL_EXTENSIONS.join(',')}}`;

async function findSourceFiles(base: vscode.Uri | vscode.WorkspaceFolder): Promise<vscode.Uri[]> {
  const cfg = getConfig();
  const pattern = new vscode.RelativePattern(base, GLOB);
  const found = await vscode.workspace.findFiles(pattern, cfg.exclude, cfg.maxFiles + 1);
  const files = found.filter((u) => !/\.d\.ts$|\.min\.js$|\.g\.cs$|\.designer\.cs$/i.test(u.path)).sort((a, b) => a.path.localeCompare(b.path));
  if (files.length > cfg.maxFiles) {
    void vscode.window.showWarningMessage(
      vscode.l10n.t('HRC: more than {0} files were found; only the first {0} will be analyzed (adjust "hrc.maxFiles").', cfg.maxFiles),
    );
    return files.slice(0, cfg.maxFiles);
  }
  return files;
}

async function visualizeFolder(ctx: vscode.ExtensionContext, uri?: vscode.Uri) {
  if (!uri) {
    const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: vscode.l10n.t('Visualize folder') });
    uri = picked?.[0];
  }
  if (!uri) return;
  const files = await findSourceFiles(uri);
  if (!files.length) {
    void vscode.window.showInformationMessage(vscode.l10n.t('HRC: no supported code files were found in that folder.'));
    return;
  }
  StoryPanel.open(ctx, { kind: 'uris', uris: files, title: uri.path.split('/').filter(Boolean).pop() ?? vscode.l10n.t('folder') });
}

async function visualizeFiles(ctx: vscode.ExtensionContext, uri?: vscode.Uri, uris?: vscode.Uri[]) {
  let list = uris && uris.length ? uris : uri ? [uri] : [];
  if (!list.length) {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: true,
      openLabel: vscode.l10n.t('Visualize'),
      filters: { [vscode.l10n.t('Code')]: ALL_EXTENSIONS },
    });
    list = picked ?? [];
  }
  list = list.filter((u) => SUPPORTED_EXT.test(u.path));
  if (!list.length) return;
  const title = list.length === 1 ? list[0].path.split('/').pop()! : vscode.l10n.t('{0} files', list.length);
  StoryPanel.open(ctx, { kind: 'uris', uris: list, title });
}

async function visualizeWorkspace(ctx: vscode.ExtensionContext) {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) {
    void vscode.window.showInformationMessage(vscode.l10n.t('HRC: open a folder or workspace first.'));
    return;
  }
  let folder = folders[0];
  if (folders.length > 1) {
    const pick = await vscode.window.showWorkspaceFolderPick({ placeHolder: vscode.l10n.t('Folder to visualize') });
    if (!pick) return;
    folder = pick;
  }
  const files = await findSourceFiles(folder);
  if (!files.length) {
    void vscode.window.showInformationMessage(vscode.l10n.t('HRC: no supported files were found.'));
    return;
  }
  StoryPanel.open(ctx, { kind: 'uris', uris: files, title: folder.name });
}
