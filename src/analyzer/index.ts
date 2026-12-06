import { analyzeCSharp } from './csharpAnalyzer';
import { analyzeDart } from './dartAnalyzer';
import { analyzeElixir } from './elixirAnalyzer';
import { analyzeGo } from './goAnalyzer';
import { analyzeGraphql } from './graphqlAnalyzer';
import { analyzeJava } from './javaAnalyzer';
import { analyzeKotlin } from './kotlinAnalyzer';
import { CodeGraph, Language, SourceFile, detectLanguage } from './model';
import { analyzePhp } from './phpAnalyzer';
import { analyzePowerShell } from './powershellAnalyzer';
import { analyzeProtobuf } from './protobufAnalyzer';
import { analyzeSql } from './sqlAnalyzer';
import { analyzeScala } from './scalaAnalyzer';
import { analyzeCpp } from './cppAnalyzer';
import { analyzePython } from './pythonAnalyzer';
import { analyzeRuby } from './rubyAnalyzer';
import { analyzeRust } from './rustAnalyzer';
import { analyzeShell } from './shellAnalyzer';
import { analyzeSwift } from './swiftAnalyzer';
import { ExtractedComponent, addTemplateNodes, extractComponent, frameworkOf } from './sfc';
import { analyzeTypeScript } from './tsAnalyzer';

export * from './model';

const ANALYZERS: Record<Exclude<Language, 'javascript'>, (files: SourceFile[]) => CodeGraph> = {
  typescript: analyzeTypeScript,
  csharp: analyzeCSharp,
  python: analyzePython,
  java: analyzeJava,
  go: analyzeGo,
  php: analyzePhp,
  dart: analyzeDart,
  shell: analyzeShell,
  powershell: analyzePowerShell,
  graphql: analyzeGraphql,
  protobuf: analyzeProtobuf,
  sql: analyzeSql,
  scala: analyzeScala,
  cpp: analyzeCpp,
  kotlin: analyzeKotlin,
  ruby: analyzeRuby,
  rust: analyzeRust,
  elixir: analyzeElixir,
  swift: analyzeSwift,
};

/** Analiza un conjunto de archivos (de uno o varios lenguajes) y devuelve un único grafo. */
export function analyze(files: SourceFile[]): CodeGraph {
  const groups = new Map<Language, SourceFile[]>();
  const warnings: string[] = [];
  const components: Array<{ path: string; text: string; info: ExtractedComponent }> = [];
  const push = (key: Language, f: SourceFile) => {
    const list = groups.get(key) ?? [];
    list.push(f);
    groups.set(key, list);
  };
  for (const f of files) {
    // Vue / Svelte / Astro: el script va al analizador de TS; el template se añade después
    if (frameworkOf(f.path)) {
      const info = extractComponent(f.path, f.text);
      components.push({ path: f.path, text: f.text, info });
      if (info.hasScript) push('typescript', { path: f.path, text: info.script, language: info.language });
      continue;
    }
    const lang = f.language ?? detectLanguage(f.path);
    if (!lang) {
      warnings.push(`Lenguaje no soportado: ${f.path}`);
      continue;
    }
    // TS y JS comparten analizador (y pueden importarse entre sí)
    push(lang === 'javascript' ? 'typescript' : lang, { ...f, language: lang });
  }

  const result: CodeGraph = { nodes: [], edges: [], files: files.map((f) => f.path), warnings };
  for (const [lang, list] of groups as Map<Exclude<Language, 'javascript'>, SourceFile[]>) {
    let g: CodeGraph;
    try {
      g = ANALYZERS[lang](list);
    } catch (e) {
      warnings.push(`Error analizando ${lang}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    result.nodes.push(...g.nodes);
    result.edges.push(...g.edges);
    warnings.push(...g.warnings);
  }
  if (components.length) {
    try {
      addTemplateNodes(result, components);
    } catch (e) {
      warnings.push(`Error analizando templates: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return result;
}
