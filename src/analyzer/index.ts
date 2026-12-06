import { analyzeCSharp } from './csharpAnalyzer';
import { CodeGraph, Language, SourceFile, detectLanguage } from './model';
import { analyzePython } from './pythonAnalyzer';
import { analyzeTypeScript } from './tsAnalyzer';

export * from './model';

/** Analiza un conjunto de archivos (de uno o varios lenguajes) y devuelve un único grafo. */
export function analyze(files: SourceFile[]): CodeGraph {
  const groups = new Map<Language, SourceFile[]>();
  const warnings: string[] = [];
  for (const f of files) {
    const lang = f.language ?? detectLanguage(f.path);
    if (!lang) {
      warnings.push(`Lenguaje no soportado: ${f.path}`);
      continue;
    }
    // TS y JS comparten analizador (y pueden importarse entre sí)
    const key: Language = lang === 'javascript' ? 'typescript' : lang;
    const list = groups.get(key) ?? [];
    list.push({ ...f, language: lang });
    groups.set(key, list);
  }

  const result: CodeGraph = { nodes: [], edges: [], files: files.map((f) => f.path), warnings };
  for (const [lang, list] of groups) {
    let g: CodeGraph;
    try {
      g = lang === 'typescript' ? analyzeTypeScript(list) : lang === 'csharp' ? analyzeCSharp(list) : analyzePython(list);
    } catch (e) {
      warnings.push(`Error analizando ${lang}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    result.nodes.push(...g.nodes);
    result.edges.push(...g.edges);
    warnings.push(...g.warnings);
  }
  return result;
}
