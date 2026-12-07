/*
 * Genera preview.html: la vista del webview fuera de VS Code, con el grafo de los ejemplos.
 *   npm run preview -- [typescript|csharp|python|all]
 */
import * as fs from 'fs';
import * as path from 'path';
import { analyze, SourceFile, SUPPORTED_FILE_RE } from '../analyzer';
import { buildHtml } from '../webviewHtml';

const root = path.resolve(__dirname, '../..');
// npm run preview -- <carpeta|all> [--es]  (--es: interfaz en español)
const args = process.argv.slice(2);
const which = args.find((a) => !a.startsWith('--')) ?? 'typescript';
const spanish = args.includes('--es');

function collect(dir: string): SourceFile[] {
  const out: SourceFile[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...collect(p));
    else if (SUPPORTED_FILE_RE.test(e.name)) out.push({ path: p, text: fs.readFileSync(p, 'utf8') });
  }
  return out;
}

const files = collect(which === 'all' ? path.join(root, 'samples') : path.join(root, 'samples', which));
const graph = analyze(files);
const css = fs.readFileSync(path.join(root, 'media/main.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'media/main.js'), 'utf8');
const nonce = 'preview';
const mock = `<script nonce="${nonce}">
  window.acquireVsCodeApi = () => ({
    postMessage(m) {
      console.log('[webview → extensión]', JSON.stringify(m));
      if (m.type === 'ready') setTimeout(() => window.postMessage({ type: 'graph', graph: ${JSON.stringify(graph)}, meta: { title: ${JSON.stringify(which === 'all' ? 'samples' : which)}, mode: '${files.length > 1 ? 'project' : 'file'}', config: { codeLinesPerBlock: 18, maxBlockWidth: 640 } } }, '*'));
    },
    getState() { try { return JSON.parse(sessionStorage.getItem('hrc') || 'null'); } catch { return null; } },
    setState(s) { try { sessionStorage.setItem('hrc', JSON.stringify(s)); } catch {} },
  });
  document.body.classList.add('vscode-dark');
</script>`;
const html = buildHtml({
  cspSource: "'self'",
  nonce,
  styleTag: `<style>
    body { --vscode-font-family: 'Segoe WPC', 'Segoe UI', system-ui, sans-serif; --vscode-editor-font-family: Consolas, 'Cascadia Code', Menlo, monospace; --vscode-editor-font-size: 13px; }
    ${css}</style>`,
  scriptTag: `<script nonce="${nonce}">${js}</script>`,
  preScript: mock,
  bundle: spanish ? JSON.parse(fs.readFileSync(path.join(root, 'l10n/bundle.l10n.es.json'), 'utf8')) : {},
  lang: spanish ? 'es' : 'en',
});
const outFile = path.join(root, 'preview.html');
fs.writeFileSync(outFile, html);
console.log(`preview.html generado (${graph.nodes.length} nodos, ${graph.edges.length} aristas) -> ${outFile}`);
