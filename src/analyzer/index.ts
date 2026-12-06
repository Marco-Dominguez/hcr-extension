import * as path from 'path';
import { HTML_RE, addAngularTemplates, angularTemplatePaths } from './angular';
import { Engine, addServerTemplates, razorCSharp, templateEngineOf } from './serverTemplates';
import { analyzeCSharp } from './csharpAnalyzer';
import { analyzeDart } from './dartAnalyzer';
import { analyzeElixir } from './elixirAnalyzer';
import { analyzeErlang } from './erlangAnalyzer';
import { analyzeFsharp } from './fsharpAnalyzer';
import { analyzeGo } from './goAnalyzer';
import { analyzeHaskell } from './haskellAnalyzer';
import { addGraphqlResolvers } from './gqlResolvers';
import { addGrpcImplementations } from './grpcLinks';
import { addSqlLinks } from './sqlLinks';
import { analyzeGraphql } from './graphqlAnalyzer';
import { analyzeGroovy } from './groovyAnalyzer';
import { analyzeJava } from './javaAnalyzer';
import { analyzeJulia } from './juliaAnalyzer';
import { analyzeKotlin } from './kotlinAnalyzer';
import { analyzeLua } from './luaAnalyzer';
import { analyzeObjc, isObjcHeader } from './objcAnalyzer';
import { CodeGraph, Language, SourceFile, detectLanguage } from './model';
import { analyzePerl } from './perlAnalyzer';
import { analyzePhp } from './phpAnalyzer';
import { analyzePowerShell } from './powershellAnalyzer';
import { analyzeProtobuf } from './protobufAnalyzer';
import { analyzeSql } from './sqlAnalyzer';
import { analyzeScala } from './scalaAnalyzer';
import { analyzeCpp } from './cppAnalyzer';
import { analyzePython } from './pythonAnalyzer';
import { analyzeR } from './rAnalyzer';
import { analyzeRuby } from './rubyAnalyzer';
import { analyzeRust } from './rustAnalyzer';
import { analyzeShell } from './shellAnalyzer';
import { analyzeSolidity } from './solidityAnalyzer';
import { analyzeSwift } from './swiftAnalyzer';
import { ExtractedComponent, addTemplateNodes, extractComponent, frameworkOf } from './sfc';
import { analyzeTypeScript } from './tsAnalyzer';
import { analyzeVb } from './vbAnalyzer';
import { analyzeZig } from './zigAnalyzer';

export * from './model';
export { angularTemplateFiles } from './angular';
export { htmlScriptFiles } from './sfc';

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
  lua: analyzeLua,
  objc: analyzeObjc,
  groovy: analyzeGroovy,
  r: analyzeR,
  vb: analyzeVb,
  fsharp: analyzeFsharp,
  haskell: analyzeHaskell,
  erlang: analyzeErlang,
  perl: analyzePerl,
  zig: analyzeZig,
  julia: analyzeJulia,
  solidity: analyzeSolidity,
};

/** Analiza un conjunto de archivos (de uno o varios lenguajes) y devuelve un único grafo. */
/**
 * Contenido de los templates gql`…` / graphql`…` / gql(`…`) de un archivo TS/JS, con todo lo demás en blanco
 * (mismo largo y mismas líneas, para que las posiciones apunten al archivo original). `${…}` se borra.
 * Devuelve undefined si el archivo no tiene ninguno.
 */
export function extractGqlTemplates(text: string): string | undefined {
  const re = /\b(?:gql|graphql)\s*(?:\(\s*)?`/g;
  let out = '';
  let last = 0;
  let found = false;
  const blankOut = (s: string) => s.replace(/[^\n]/g, ' ');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    let i = start;
    let body = '';
    while (i < text.length && text[i] !== '`') {
      if (text[i] === '\\') {
        body += '  ';
        i += 2;
      } else if (text[i] === '$' && text[i + 1] === '{') {
        let depth = 0;
        const s = i;
        for (; i < text.length; i++) {
          if (text[i] === '{') depth++;
          else if (text[i] === '}' && --depth === 0) break;
        }
        i++;
        body += blankOut(text.slice(s, i));
      } else body += text[i++];
    }
    out += blankOut(text.slice(last, start)) + body;
    last = i;
    re.lastIndex = i + 1;
    found = true;
  }
  return found ? out + blankOut(text.slice(last)) : undefined;
}

export function analyze(files: SourceFile[]): CodeGraph {
  const groups = new Map<Language, SourceFile[]>();
  const warnings: string[] = [];
  const components: Array<{ path: string; text: string; info: ExtractedComponent }> = [];
  const push = (key: Language, f: SourceFile) => {
    const list = groups.get(key) ?? [];
    list.push(f);
    groups.set(key, list);
  };
  const htmlFiles: SourceFile[] = [];
  const serverTemplates: Array<{ file: SourceFile; engine: Engine }> = [];
  const ngTemplates = files.some((f) => HTML_RE.test(f.path)) ? angularTemplatePaths(files) : new Set<string>();
  for (const f of files) {
    // .html: plantilla de un componente de Angular (templateUrl); si no, una página (abajo, como componente)
    if (HTML_RE.test(f.path) && (!frameworkOf(f.path) || ngTemplates.has(path.resolve(f.path).toLowerCase()))) {
      htmlFiles.push(f);
      continue;
    }
    // plantillas de servidor (Razor, Blade, Jinja/Django, Twig): el C# de @code va al analizador de C#
    const engine = templateEngineOf(f.path, f.text);
    if (engine) {
      serverTemplates.push({ file: f, engine });
      const cs = engine === 'razor' ? razorCSharp(f) : undefined;
      if (cs) push('csharp', cs);
      continue;
    }
    // Vue / Svelte / Astro: el script va al analizador de TS; el template se añade después
    if (frameworkOf(f.path)) {
      const info = extractComponent(f.path, f.text);
      components.push({ path: f.path, text: f.text, info });
      if (info.hasScript) push('typescript', { path: f.path, text: info.script, language: info.language });
      continue;
    }
    let lang = f.language ?? detectLanguage(f.path);
    // un .h de Objective-C (@interface, @protocol) va con el .m
    if (lang === 'cpp' && /\.h$/i.test(f.path) && isObjcHeader(f.text)) lang = 'objc';
    if (!lang) {
      warnings.push(`Lenguaje no soportado: ${f.path}`);
      continue;
    }
    // TS y JS comparten analizador (y pueden importarse entre sí)
    push(lang === 'javascript' ? 'typescript' : lang, { ...f, language: lang });
    // esquemas y operaciones de GraphQL dentro de gql`…` / graphql`…`: van también al analizador de GraphQL
    if (lang === 'typescript' || lang === 'javascript') {
      const gql = extractGqlTemplates(f.text);
      if (gql) push('graphql', { path: f.path, text: gql, language: 'graphql' });
    }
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
    // un mismo archivo puede aportar bloques a dos analizadores (TS + gql`…`): ids sin choques
    const taken = new Set(result.nodes.map((n) => n.id));
    const renamed = new Map<string, string>();
    for (const n of g.nodes)
      if (taken.has(n.id)) {
        let id = `${n.id}~${lang}`;
        for (let i = 2; taken.has(id); i++) id = `${n.id}~${lang}${i}`;
        renamed.set(n.id, id);
        n.id = id;
      }
    if (renamed.size) {
      for (const n of g.nodes) if (n.parent && renamed.has(n.parent)) n.parent = renamed.get(n.parent);
      for (const e of g.edges) {
        e.from = renamed.get(e.from) ?? e.from;
        e.to = renamed.get(e.to) ?? e.to;
      }
    }
    result.nodes.push(...g.nodes);
    result.edges.push(...g.edges);
    warnings.push(...g.warnings);
  }
  if (groups.has('sql') && groups.size > 1) {
    try {
      addSqlLinks(result);
    } catch (e) {
      warnings.push(`Error enlazando SQL con el código: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (groups.has('protobuf') && groups.size > 1) {
    try {
      addGrpcImplementations(result);
    } catch (e) {
      warnings.push(`Error enlazando servicios gRPC: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (groups.has('graphql') && groups.has('typescript')) {
    try {
      addGraphqlResolvers(result, groups.get('typescript')!);
    } catch (e) {
      warnings.push(`Error enlazando resolvers de GraphQL: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (groups.has('typescript')) {
    try {
      addAngularTemplates(result, groups.get('typescript')!, htmlFiles);
    } catch (e) {
      warnings.push(`Error analizando plantillas de Angular: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (serverTemplates.length) {
    try {
      addServerTemplates(result, serverTemplates, files);
    } catch (e) {
      warnings.push(`Error analizando plantillas de servidor: ${e instanceof Error ? e.message : String(e)}`);
    }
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
