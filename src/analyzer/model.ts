/** Modelo de grafo común a todos los lenguajes. No depende de 'vscode'. */

export type Language = 'typescript' | 'javascript' | 'csharp' | 'python' | 'java' | 'go' | 'php' | 'dart';

/** Lenguajes analizados por heurísticas (sin compilador): sus aristas son aproximadas. */
export const HEURISTIC_LANGUAGES: ReadonlySet<Language> = new Set(['csharp', 'python', 'java', 'go', 'php', 'dart']);

export type NodeKind =
  | 'function'
  | 'method'
  | 'constructor'
  | 'class'
  | 'interface'
  | 'type'
  | 'enum'
  | 'struct'
  | 'record';

/** Tipos que se dibujan en el carril de "flujo de ejecución". */
export const FLOW_KINDS: ReadonlySet<NodeKind> = new Set(['function', 'method', 'constructor']);

export type EdgeKind =
  /** A llama a B */
  | 'call'
  /** A usa el tipo B (propiedad, parámetro, retorno...) */
  | 'uses'
  | 'extends'
  | 'implements'
  /** B es miembro de la clase A (no se dibuja, sirve para resaltar) */
  | 'member';

export interface CodeNode {
  id: string;
  name: string;
  /** Nombre a mostrar, p. ej. "Inventory.reserve" */
  label: string;
  kind: NodeKind;
  /** id de la clase/interfaz contenedora */
  parent?: string;
  file: string;
  language: Language;
  /** 0-based */
  line: number;
  endLine: number;
  code: string;
  /** Firma corta en una línea */
  signature: string;
  exported?: boolean;
  isAsync?: boolean;
}

export interface CodeEdge {
  from: string;
  to: string;
  kind: EdgeKind;
  /** Número de veces que aparece la relación */
  count: number;
  /** Línea (0-based, absoluta en el archivo) de la primera aparición */
  line?: number;
}

export interface CodeGraph {
  nodes: CodeNode[];
  edges: CodeEdge[];
  files: string[];
  /** Advertencias de análisis (archivos ignorados, errores...) */
  warnings: string[];
}

export interface SourceFile {
  /** Ruta (o nombre virtual) usada como identificador */
  path: string;
  text: string;
  language?: Language;
}

export function detectLanguage(path: string): Language | undefined {
  const m = /\.([a-z]+)$/i.exec(path);
  if (!m) return undefined;
  switch (m[1].toLowerCase()) {
    case 'ts':
    case 'tsx':
    case 'mts':
    case 'cts':
      return 'typescript';
    case 'js':
    case 'jsx':
    case 'mjs':
    case 'cjs':
      return 'javascript';
    case 'cs':
      return 'csharp';
    case 'py':
    case 'pyw':
      return 'python';
    case 'java':
      return 'java';
    case 'go':
      return 'go';
    case 'php':
    case 'phtml':
      return 'php';
    case 'dart':
      return 'dart';
  }
  return undefined;
}

/** Heurística para código pegado sin nombre de archivo. */
export function guessLanguage(text: string): Language {
  const score = { typescript: 0, javascript: 0, csharp: 0, python: 0, java: 0, go: 0, php: 0, dart: 0 } as Record<Language, number>;
  if (/<\?php/.test(text)) score.php += 10;
  if (/\$this->|\bfunction\s+\w+\s*\([^)]*\$\w+/.test(text)) score.php += 4;
  if (/^\s*package\s+\w+\s*$/m.test(text)) score.go += 5;
  if (/^\s*func\s+(\([^)]*\)\s*)?\w+\s*\(/m.test(text)) score.go += 4;
  if (/:=/.test(text)) score.go += 2;
  if (/^\s*package\s+[\w.]+;/m.test(text)) score.java += 5;
  if (/^\s*import\s+(static\s+)?[\w.]+(\.\*)?;/m.test(text)) score.java += 3;
  if (/\bpublic\s+static\s+void\s+main\s*\(\s*String/.test(text)) score.java += 4;
  if (/@Override|\bextends\s+\w+(\s*<[^>]*>)?\s+implements\b/.test(text)) score.java += 2;
  if (/^\s*import\s+'(package|dart):/m.test(text)) score.dart += 6;
  if (/\bFuture<[^>]*>\s+\w+\s*\([^)]*\)\s*async\b|\bWidget\s+build\s*\(|\blate\s+(final\s+)?\w/.test(text)) score.dart += 4;
  if (/^\s*(def|class)\s+\w+.*:\s*$/m.test(text)) score.python += 3;
  if (/^\s*(from\s+\S+\s+)?import\s+\w+/m.test(text) && !/[;{}]/.test(text)) score.python += 2;
  if (/\bself\b/.test(text)) score.python += 2;
  if (/^\s*using\s+[\w.]+;/m.test(text)) score.csharp += 3;
  if (/\bnamespace\s+[\w.]+/.test(text)) score.csharp += 2;
  if (/\b(public|private|protected|internal)\s+(static\s+)?(async\s+)?[\w<>\[\],?]+\s+\w+\s*\(/.test(text)) score.csharp += 2;
  if (/\{\s*get;\s*(set;|init;)?\s*\}/.test(text)) score.csharp += 4;
  if (/\binterface\s+\w+\s*\{[^}]*\w+\??\s*:\s*\w+/.test(text)) score.typescript += 3;
  if (/:\s*(string|number|boolean|void|any|unknown)\b/.test(text)) score.typescript += 3;
  if (/\btype\s+\w+\s*=/.test(text)) score.typescript += 2;
  if (/\b(const|let)\s+\w+\s*=/.test(text)) { score.typescript += 1; score.javascript += 2; }
  if (/\bfunction\s+\w+\s*\(/.test(text)) { score.typescript += 1; score.javascript += 2; }
  if (/=>/.test(text)) { score.typescript += 1; score.javascript += 1; }
  let best: Language = 'typescript';
  for (const k of Object.keys(score) as Language[]) if (score[k] > score[best]) best = k;
  return best;
}

/** Utilidad para acumular aristas sin duplicados. */
export class EdgeSet {
  private map = new Map<string, CodeEdge>();
  add(from: string, to: string, kind: EdgeKind, line?: number) {
    if (from === to && kind !== 'call') return;
    const key = `${from}\u0000${to}\u0000${kind}`;
    const e = this.map.get(key);
    if (e) e.count++;
    else this.map.set(key, { from, to, kind, count: 1, line });
  }
  values(): CodeEdge[] {
    return [...this.map.values()];
  }
}

export function oneLine(s: string, max = 140): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
