/**
 * Traducción de la vista (sin dependencias de vscode, para poder usarla en las pruebas).
 * Las claves son el texto en inglés; el bundle (l10n/bundle.l10n.<idioma>.json) da la traducción.
 * Los argumentos sustituyen {0}, {1}… igual que vscode.l10n.t.
 */
export type L10nBundle = Record<string, string>;

export type Translate = (s: string, ...args: Array<string | number>) => string;

export function makeT(bundle: L10nBundle = {}): Translate {
  return (s, ...args) =>
    (Object.prototype.hasOwnProperty.call(bundle, s) ? bundle[s] : s).replace(/\{(\d+)\}/g, (m, i: string) =>
      args[+i] !== undefined ? String(args[+i]) : m,
    );
}

/** JSON del bundle listo para incrustar en un <script type="application/json">. */
export function bundleScriptJson(bundle: L10nBundle): string {
  return JSON.stringify(bundle).replace(/</g, '\\u003c');
}
