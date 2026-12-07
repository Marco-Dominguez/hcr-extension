import { LANGUAGES, LANGUAGE_IDS } from './analyzer';
import { L10nBundle, bundleScriptJson, makeT } from './i18n';
/** HTML del webview. Se comparte entre la extensión y la vista previa de pruebas. */
export interface HtmlParts {
  cspSource: string;
  nonce: string;
  /** <link> o <style> con el CSS */
  styleTag: string;
  /** <script> con el JS (debe llevar el nonce) */
  scriptTag: string;
  /** script previo opcional (p. ej. mock de acquireVsCodeApi en la vista previa) */
  preScript?: string;
  /** traducciones (vscode.l10n.bundle); sin bundle, inglés */
  bundle?: L10nBundle;
  /** idioma de la interfaz para <html lang> */
  lang?: string;
}

/** Iconos de 16 px al estilo codicon (trazo, heredan currentColor). */
const I = {
  text: '<path d="M3 4h10M3 7h7M3 10h10M3 13h5"/>',
  folder: '<path d="M1.5 4.5v8h13v-7H7.5L6 4H1.5z"/>',
  paste: '<rect x="3.5" y="2.5" width="9" height="11.5" rx="1"/><path d="M6 2.5V2h4v.5M6 6.5h4M6 9h4M6 11.5h2.5"/>',
  search: '<circle cx="9.5" cy="6.5" r="4"/><path d="M6.5 9.5 2 14"/>',
  filter: '<path d="M2 3h12l-4.5 5.5V13l-3 1.5v-6z"/>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
  minus: '<path d="M3.5 8h9"/>',
  plus: '<path d="M3.5 8h9M8 3.5v9"/>',
  fit: '<path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/>',
  collapse: '<rect x="2" y="2" width="12" height="12" rx="1"/><path d="M5 8h6"/>',
  chain: '<path d="M6.5 9.5l3-3M5 7.5 3.5 9a2.1 2.1 0 0 0 3 3L8 10.5M8 5.5 9.5 4a2.1 2.1 0 0 1 3 3L11 8.5"/>',
  types: '<circle cx="5" cy="8" r="2.5"/><path d="M7.5 8H14"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3"/>',
  sidebar: '<rect x="1.5" y="2.5" width="13" height="11" rx="1"/><path d="M10 2.5v11"/>',
  warning: '<path d="M8 2 14.5 13.5h-13zM8 6.5v3.5M8 11.5v.5"/>',
  up: '<path d="M8 13V3M4 7l4-4 4 4"/>',
  down: '<path d="M8 3v10M4 9l4 4 4-4"/>',
  close: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  deps: '<path d="M8 2v7M5 6l3 3 3-3"/><rect x="2" y="11" width="12" height="3" rx="1"/>',
  move: '<path d="M8 1.5v13M1.5 8h13M8 1.5 6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2"/>',
};
export const icon = (name: keyof typeof I, size = 16) =>
  `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[name]}</svg>`;

export function buildHtml(p: HtmlParts): string {
  const t = makeT(p.bundle);
  return /* html */ `<!DOCTYPE html>
<html lang="${p.lang ?? 'en'}">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${p.cspSource} data:; style-src ${p.cspSource} 'unsafe-inline'; script-src 'nonce-${p.nonce}'; font-src ${p.cspSource};" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
${p.styleTag}
<title>${t('Horizontal story')}</title>
</head>
<body>
  <div id="progress" class="progress" role="progressbar" aria-label="${t('Analyzing')}"><div></div></div>
  <div id="toolbar" role="toolbar" aria-label="${t('Story tools')}">
    <span class="title" id="title"></span>
    <span class="mode-badge hidden" id="modeBadge"></span>
    <button class="tb" id="toggleBtn" title="${t('Back to the text view')} (Ctrl+Alt+H)">${icon('text')}<span>${t('Text')}</span></button>
    <button class="tb" id="folderBtn" title="${t('Visualize this file\'s whole folder')}">${icon('folder')}<span>${t('Folder')}</span></button>
    <button class="tb primary hidden" id="pasteBtn" title="${t('Paste code to analyze')}">${icon('paste')}<span>${t('Paste code')}</span></button>
    <span class="sep"></span>
    <button class="tb" id="findBtn" title="${t('Find block')} (Ctrl+F, /)">${icon('search')}<span>${t('Find')}</span></button>
    <button class="tb toggle hidden" id="depsBtn" aria-pressed="false" title="${t('Bring in what this file uses from the files it imports')}">${icon('deps')}<span id="depsLabel">${t('Import dependencies')}</span></button>
    <div class="rel">
      <button class="tb" id="filesBtn" title="${t('Filter by file')}">${icon('filter')}<span id="filesLabel">${t('Files')}</span>${icon('chevron', 10)}</button>
      <div class="popover hidden" id="filesPop"></div>
    </div>
    <span class="sep"></span>
    <button class="tb icon" id="zoomOut" title="${t('Zoom out')} (−)" aria-label="${t('Zoom out')}">${icon('minus')}</button>
    <button class="tb" id="zoomLabel" title="${t('Reset to 100%')} (0)">100%</button>
    <button class="tb icon" id="zoomIn" title="${t('Zoom in')} (+)" aria-label="${t('Zoom in')}">${icon('plus')}</button>
    <button class="tb" id="fitBtn" title="${t('Fit to window')} (F)">${icon('fit')}<span>${t('Fit')}</span></button>
    <span class="sep"></span>
    <button class="tb" id="collapseBtn" title="${t('Collapse or expand all blocks')} (C)">${icon('collapse')}<span id="collapseLabel">${t('Collapse all')}</span></button>
    <button class="tb toggle" id="chainBtn" aria-pressed="false" title="${t('On selection, highlight the full call chain')} (Alt+L)">${icon('chain')}<span>${t('Full chain')}</span></button>
    <button class="tb toggle" id="crossBtn" aria-pressed="false" title="${t('Show arrows from functions to the types they use')} (Alt+T)">${icon('types')}<span>${t('Used types')}</span></button>
    <span class="grow"></span>
    <div id="legend" role="group" aria-label="${t('Filter by block kind')}"></div>
    <span class="sep"></span>
    <button class="tb icon warn hidden" id="warn" title="${t('Warnings')}">${icon('warning')}</button>
    <button class="tb icon" id="refreshBtn" title="${t('Analyze again')}" aria-label="${t('Analyze again')}">${icon('refresh')}</button>
    <button class="tb icon toggle" id="detailsBtn" aria-pressed="false" title="${t('Show or hide the details panel')} (Alt+D)" aria-label="${t('Details panel')}">${icon('sidebar')}</button>
  </div>
  <div id="main">
    <div id="viewport" tabindex="0" aria-label="${t('Code story')}">
      <div id="world"><svg id="edges" xmlns="http://www.w3.org/2000/svg"></svg></div>
      <div id="find" class="find hidden" role="search">
        <div class="find-input">
          <input id="search" type="text" placeholder="${t('Find block')}" spellcheck="false" aria-label="${t('Find block')}" />
          <button class="opt" id="inCodeBtn" aria-pressed="false" title="${t('Also search inside the code')} (Alt+B)">{ }</button>
        </div>
        <span class="count" id="searchCount">${t('No search')}</span>
        <button class="tb icon" id="prevMatch" title="${t('Previous match')} (Shift+Enter)" aria-label="${t('Previous')}">${icon('up')}</button>
        <button class="tb icon" id="nextMatch" title="${t('Next match')} (Enter)" aria-label="${t('Next')}">${icon('down')}</button>
        <button class="tb icon" id="closeFind" title="${t('Close')} (Escape)" aria-label="${t('Close search')}">${icon('close')}</button>
      </div>
      <div id="minimap" aria-label="${t('Minimap')}"><div id="miniInner"></div><div id="miniView"></div></div>
      <div id="navHint">${icon('move', 12)}<span>${t('Drag to move · Ctrl+wheel to zoom')}</span></div>
      <div id="empty" class="hidden">
        <div class="big">${t('Analyzing…')}</div>
      </div>
      <span id="measure" aria-hidden="true">MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM</span>
    </div>
    <aside id="details" aria-label="${t('Block details')}"></aside>
  </div>
  <div id="live" class="sr-only" aria-live="polite"></div>
  <div id="paste" class="hidden">
    <div class="box">
      <div class="bar">
        <b>${t('Paste code')}</b>
        <span class="grow" style="flex:1"></span>
        <label>${t('Language')}
          <select id="pasteLang">
            <option value="auto">${t('Detect')}</option>
            ${LANGUAGE_IDS.map((l) => `<option value="${l}">${LANGUAGES[l].name}</option>`).join('')}
          </select>
        </label>
      </div>
      <textarea id="pasteText" spellcheck="false" placeholder="${t('Paste your code here… (Ctrl+Enter to analyze)')}"></textarea>
      <div class="bar">
        <span style="flex:1;color:var(--muted)">${t('You can paste several files in a row; separate them with a line {0} to analyze them as different files.', '<code>// file: name.ts</code>')}</span>
        <button class="btn" id="pasteCancel">${t('Cancel')}</button>
        <button class="btn primary" id="pasteGo">${t('Visualize')}</button>
      </div>
    </div>
  </div>
  <script id="l10n" type="application/json">${bundleScriptJson(p.bundle ?? {})}</script>
  ${p.preScript ?? ''}
  ${p.scriptTag}
</body>
</html>`;
}

export function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}
