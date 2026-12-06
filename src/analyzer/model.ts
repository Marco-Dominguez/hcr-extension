/** Modelo de grafo común a todos los lenguajes. No depende de 'vscode'. */

import languagesJson from '../languages.json';

/** Lenguajes soportados: las claves de src/languages.json. */
export type Language = keyof typeof languagesJson.languages;

export interface LanguageInfo {
  name: string;
  extensions: string[];
  vscodeIds: string[];
}

export const LANGUAGES = languagesJson.languages as Record<Language, LanguageInfo>;
export const LANGUAGE_IDS = Object.keys(LANGUAGES) as Language[];
/** Componentes de un solo archivo (Vue, Svelte, Astro): extensión -> nombre. */
export const COMPONENT_EXTENSIONS = languagesJson.components as Record<string, string>;

const EXTENSION_LANGUAGE = new Map<string, Language>();
for (const id of LANGUAGE_IDS) for (const e of LANGUAGES[id].extensions) EXTENSION_LANGUAGE.set(e, id);

/** Todas las extensiones que la extensión sabe abrir (sin punto). */
export const ALL_EXTENSIONS = [...EXTENSION_LANGUAGE.keys(), ...Object.keys(COMPONENT_EXTENSIONS)];
/** Coincide con rutas de archivos soportados. */
export const SUPPORTED_FILE_RE = new RegExp(`\\.(${ALL_EXTENSIONS.join('|')})$`, 'i');

/** Lenguaje de un id de VS Code (`typescriptreact`, `shellscript`…). */
export function languageFromVscodeId(id: string): Language | undefined {
  return LANGUAGE_IDS.find((l) => LANGUAGES[l].vscodeIds.includes(id));
}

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
  /** Resuelta por la extensión del lenguaje (no por el analizador heurístico) */
  exact?: boolean;
  /** Forma especial de la llamada: `go f()` (goroutine) o `defer f()` en Go */
  mode?: 'go' | 'defer';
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
  const m = /.([a-z0-9]+)$/i.exec(path);
  return m ? EXTENSION_LANGUAGE.get(m[1].toLowerCase()) : undefined;
}

/** Heurística para código pegado sin nombre de archivo. */
export function guessLanguage(text: string): Language {
  const score = Object.fromEntries(LANGUAGE_IDS.map((l) => [l, 0])) as Record<Language, number>;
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
  if (/^#!.*\b(ba|z)?sh\b/m.test(text)) score.shell += 10;
  if (/^\s*(function\s+)?[\w-]+\s*\(\)\s*\{/m.test(text) || /\bfi\b|\besac\b|\bdone\b|\$\{?\w+\}?/.test(text)) score.shell += 2;
  if (/^\s*(function|filter)\s+[A-Z]\w*-\w+/m.test(text) || /\[CmdletBinding\(|\bparam\s*\(|\$PSScriptRoot|\bWrite-(Host|Output)\b/i.test(text)) score.powershell += 6;
  if (/^\s*(type|input|interface|enum)\s+\w+[^{\n]*\{[^}]*\w+\s*(\([^)]*\))?\s*:\s*\[?\w+!?\]?!?/m.test(text) && !/[;=]\s*$/m.test(text)) score.graphql += 5;
  if (/^\s*(query|mutation|subscription|fragment)\b[^{]*\{/m.test(text)) score.graphql += 4;
  if (/^\s*syntax\s*=\s*"proto[23]"/m.test(text)) score.protobuf += 10;
  if (/^\s*message\s+\w+\s*\{|\brpc\s+\w+\s*\(/m.test(text)) score.protobuf += 5;
  if (/^\s*(CREATE|ALTER)\s+(OR\s+(REPLACE|ALTER)\s+)?(TABLE|VIEW|PROCEDURE|PROC|FUNCTION|TRIGGER)\b/im.test(text)) score.sql += 8;
  if (/^\s*(SELECT\b[\s\S]+?\bFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/im.test(text) && !/[{}]/.test(text)) score.sql += 4;
  if (/^\s*(suspend\s+|override\s+|private\s+)*fun\s+\w+/m.test(text)) score.kotlin += 5;
  if (/\b(val|var)\s+\w+\s*(:\s*\w+)?\s*=|\bdata\s+class\b|\bcompanion\s+object\b/.test(text)) score.kotlin += 2;
  if (/^\s*def\s+[\w?!.]+[^:\n]*$/m.test(text) && /^\s*end\s*$/m.test(text)) score.ruby += 6;
  if (/\battr_(reader|accessor|writer)\b|\.new\b|@\w+\s*=/.test(text)) score.ruby += 2;
  if (/^\s*(pub\s+)?fn\s+\w+/m.test(text)) score.rust += 5;
  if (/\bimpl\b[^{\n]*\{|\blet\s+mut\b|::new\(|&self\b/.test(text)) score.rust += 3;
  if (/^\s*defmodule\s+[A-Z][\w.]*\s+do\b/m.test(text)) score.elixir += 10;
  if (/^\s*defp?\s+\w+[^\n]*\bdo\b|\|>/m.test(text)) score.elixir += 2;
  if (/^\s*(public\s+|private\s+|static\s+|override\s+)*func\s+\w+/m.test(text)) score.swift += 5;
  if (/^\s*#include\s*[<"]/m.test(text)) score.cpp += 8;
  if (/\bstd::|\btemplate\s*<|\bnamespace\s+\w+\s*\{|^\s*(public|private|protected):\s*$|\w+::\w+\s*\([^)]*\)\s*(const\s*)?\{/m.test(text)) score.cpp += 4;
  if (/^\s*(case\s+)?class\s+\w+[^\n]*\bextends\b[^\n]*\bwith\b|^\s*object\s+\w+\s*(extends\b[^{]*)?\{|^\s*(override\s+)?def\s+\w+(\[[^\]]*\])?(\([^)]*\))?\s*:\s*[\w\[\]]+\s*=/m.test(text)) score.scala += 7;
  if (/^\s*(sealed\s+)?trait\s+\w+|\bcase\s+class\b|\bimplicit\b/m.test(text)) score.scala += 3;
  if (/\bguard\s+let\b|\bif\s+let\b|\bprotocol\s+\w+|\bextension\s+\w+|\binit\s*\(/.test(text)) score.swift += 2;
  if (/^\s*(local\s+)?function\s+[\w.:]+\s*\(/m.test(text) && /^\s*end\b/m.test(text)) score.lua += 5;
  if (/\blocal\s+\w+\s*=|\bfunction\s+\w+:\w+\(|~=|\.\.\s*["\w]/.test(text)) score.lua += 2;
  if (/^\s*@(interface|implementation|protocol)\b/m.test(text)) score.objc += 10;
  if (/\[\s*\w+\s+\w+:[^\]]*\]|^\s*[-+]\s*\([^)]*\)\s*\w+/m.test(text)) score.objc += 3;
  if (/^\s*def\s+\w+\s*\([^)]*\)\s*\{/m.test(text) || /\bprintln\s+["'\w]/.test(text)) score.groovy += 4;
  if (/<-\s*function\s*\(|\bR6Class\s*\(|\bsetClass\s*\(|\blibrary\(\w+\)/.test(text)) score.r += 8;
  if (/^[ \t]*(Public[ \t]+|Private[ \t]+)?(Class|Module|Sub|Function)[ \t]+\w+/im.test(text) && /^[ \t]*End[ \t]+(Class|Module|Sub|Function)\b/im.test(text)) score.vb += 10;
  if (/^\s*let\s+(rec\s+)?\w+[^=\n]*=\s*$/m.test(text)) score.fsharp += 3;
  if (/^\s*(member|override)\s+\w+\.\w+|^\s*abstract\s+member\b/m.test(text)) score.fsharp += 4;
  if (/\|>\s*(List|Seq|Array|Map)\.|^\s*open\s+System\b|^\s*module\s+\w+\s*$/m.test(text)) score.fsharp += 3;
  if (/^\w+\s*::\s*[^\n]+->/m.test(text) || /^\s*(data|newtype|instance)\s+[A-Z]/m.test(text)) score.haskell += 6;
  if (/^-module\(\w+\)\.|^\w+\([^)]*\)\s*->/m.test(text)) score.erlang += 8;
  if (/^\s*package\s+[\w:]+;\s*$|^\s*sub\s+\w+\s*\{|\$self->|\bmy\s+[$@%]\w+/m.test(text)) score.perl += 6;
  if (/^\s*(pub\s+)?fn\s+\w+\([^)]*\)\s*!?\w*\s*\{|@import\("std"\)|^\s*const\s+\w+\s*=\s*struct\s*\{/m.test(text) && !/\blet\s+mut\b|&self\b/.test(text)) score.zig += 6;
  if (/^\s*(mutable\s+)?struct\s+\w+(\s*<:\s*\w+)?\s*$|^\s*function\s+\w+!?\(|::\s*(Int|Float64|String)\b/m.test(text) && /^\s*end\b/m.test(text)) score.julia += 6;
  if (/^\s*pragma\s+solidity\b|^\s*(abstract\s+)?contract\s+\w+/m.test(text)) score.solidity += 10;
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
  /** Marca una arista ya añadida con una forma especial de llamada. */
  mark(from: string, to: string, kind: EdgeKind, mode: CodeEdge['mode']) {
    const e = this.map.get(`${from}\u0000${to}\u0000${kind}`);
    if (e) e.mode = mode;
  }
  values(): CodeEdge[] {
    return [...this.map.values()];
  }
}

export function oneLine(s: string, max = 140): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
