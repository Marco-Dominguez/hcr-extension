/**
 * Analizador de TypeScript / JavaScript basado en el compilador oficial de TypeScript.
 * Crea un Program en memoria con todos los archivos y usa el TypeChecker para resolver
 * llamadas (incluyendo imports entre archivos y `this.campo.metodo()`).
 */
import * as ts from 'typescript';
import { CodeGraph, CodeNode, EdgeSet, Language, NodeKind, SourceFile, oneLine } from './model';

const norm = (p: string) => p.replace(/\\/g, '/');

export function analyzeTypeScript(files: SourceFile[]): CodeGraph {
  const nodes: CodeNode[] = [];
  const edges = new EdgeSet();
  const warnings: string[] = [];

  // --- Host en memoria -------------------------------------------------------
  const byCanon = new Map<string, SourceFile>();
  const canon = (p: string) => norm(p).toLowerCase();
  for (const f of files) byCanon.set(canon(virtualPath(f)), f);

  const options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: false,
    noLib: true,
    noEmit: true,
    jsx: ts.JsxEmit.Preserve,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    experimentalDecorators: true,
    skipLibCheck: true,
    types: [],
  };

  const sfCache = new Map<string, ts.SourceFile>();
  const host: ts.CompilerHost = {
    getSourceFile(fileName, languageVersion) {
      const key = canon(fileName);
      const cached = sfCache.get(key);
      if (cached) return cached;
      const f = byCanon.get(key);
      if (!f) return undefined;
      const sf = ts.createSourceFile(norm(virtualPath(f)), f.text, languageVersion, true, scriptKindFor(virtualPath(f)));
      sfCache.set(key, sf);
      return sf;
    },
    getDefaultLibFileName: () => '/__nolib__.d.ts',
    writeFile: () => undefined,
    getCurrentDirectory: () => '/',
    getDirectories: () => [],
    fileExists: (fileName) => byCanon.has(canon(fileName)),
    readFile: (fileName) => byCanon.get(canon(fileName))?.text,
    getCanonicalFileName: (fileName) => canon(fileName),
    useCaseSensitiveFileNames: () => false,
    getNewLine: () => '\n',
  };

  const rootNames = files.map((f) => norm(virtualPath(f)));
  let program: ts.Program;
  try {
    program = ts.createProgram({ rootNames, options, host });
  } catch (e) {
    warnings.push('No se pudo crear el programa TypeScript: ' + String(e));
    return { nodes, edges: [], files: files.map((f) => f.path), warnings };
  }
  const checker = program.getTypeChecker();

  // Mapa declaración TS -> id de nodo
  const declToId = new Map<ts.Node, string>();
  /** Nodos de "cuerpo" para atribuir llamadas: [nodoTs, idDueño] */
  const bodies: Array<{ owner: string; node: ts.Node; sf: ts.SourceFile }> = [];
  /** Posiciones de tipos que pertenecen a cada declaración: [ownerId, typeNode] */
  const typeUses: Array<{ owner: string; node: ts.Node; sf: ts.SourceFile; kind: 'uses' | 'extends' | 'implements' }> = [];
  const classCtor = new Map<string, string>(); // classId -> ctorId
  const nodesById = new Map<string, CodeNode>();
  /** Componentes Vue (Options API): id del componente -> nombre de miembro -> id */
  const vueMembers = new Map<string, Map<string, string>>();
  /** `this.x()` dentro de un componente Vue (Options API): se resuelve por nombre. */
  const vueThisTarget = (owner: string, e: ts.Expression): string | undefined => {
    const comp = nodesById.get(owner)?.parent;
    const members = comp ? vueMembers.get(comp) : undefined;
    if (!members) return undefined;
    e = skipParens(e);
    if (ts.isPropertyAccessExpression(e) && e.expression.kind === ts.SyntaxKind.ThisKeyword) return members.get(e.name.text);
    return undefined;
  };

  for (const f of files) {
    const sf = program.getSourceFile(norm(virtualPath(f)));
    if (!sf) {
      warnings.push(`No se pudo leer ${f.path}`);
      continue;
    }
    const language: Language = f.language ?? (/\.(m|c)?jsx?$/i.test(f.path) ? 'javascript' : 'typescript');
    collectDeclarations(sf, f.path, language);
  }

  function lineOf(sf: ts.SourceFile, pos: number) {
    return sf.getLineAndCharacterOfPosition(pos).line;
  }

  function mkNode(
    sf: ts.SourceFile,
    file: string,
    language: Language,
    decl: ts.Node,
    name: string,
    kind: NodeKind,
    extra: Partial<CodeNode> = {},
    codeOverride?: string,
  ): CodeNode {
    const start = decl.getStart(sf);
    const end = decl.getEnd();
    const idBase = `${file}#${extra.parent ? nodesById.get(extra.parent)?.name + '.' : ''}${name}`;
    let id = idBase;
    let i = 2;
    while (nodesById.has(id)) id = `${idBase}~${i++}`;
    const code = codeOverride ?? dedent(sf.text.slice(lineStart(sf.text, start), end));
    const n: CodeNode = {
      id,
      name,
      label: name,
      kind,
      file,
      language,
      line: lineOf(sf, start),
      endLine: lineOf(sf, end),
      code,
      signature: '',
      ...extra,
    };
    nodes.push(n);
    nodesById.set(id, n);
    declToId.set(decl, id);
    return n;
  }

  function signatureOf(sf: ts.SourceFile, decl: ts.Node, body: ts.Node | undefined) {
    const start = decl.getStart(sf);
    const end = body ? body.getStart(sf) : decl.getEnd();
    return oneLine(sf.text.slice(start, end).replace(/=>\s*$/, '=>'));
  }

  function hasExport(n: ts.Node) {
    const mods = ts.canHaveModifiers(n) ? ts.getModifiers(n) : undefined;
    return !!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  }
  function hasAsync(n: ts.Node) {
    const mods = ts.canHaveModifiers(n) ? ts.getModifiers(n) : undefined;
    return !!mods?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
  }

  function addFnTypeUses(owner: string, sf: ts.SourceFile, fn: ts.SignatureDeclarationBase) {
    for (const p of fn.parameters) if (p.type) typeUses.push({ owner, node: p.type, sf, kind: 'uses' });
    if (fn.type) typeUses.push({ owner, node: fn.type, sf, kind: 'uses' });
  }

  function collectDeclarations(sf: ts.SourceFile, file: string, language: Language) {
    const topLevel: ts.Statement[] = [];

    for (const stmt of sf.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        const n = mkNode(sf, file, language, stmt, stmt.name.text, 'function', {
          exported: hasExport(stmt),
          isAsync: hasAsync(stmt),
        });
        n.signature = signatureOf(sf, stmt, stmt.body);
        if (stmt.body) bodies.push({ owner: n.id, node: stmt.body, sf });
        addFnTypeUses(n.id, sf, stmt);
      } else if (ts.isFunctionDeclaration(stmt) && !stmt.name && hasExport(stmt)) {
        const n = mkNode(sf, file, language, stmt, 'default', 'function', { exported: true, isAsync: hasAsync(stmt) });
        n.signature = signatureOf(sf, stmt, stmt.body);
        if (stmt.body) bodies.push({ owner: n.id, node: stmt.body, sf });
      } else if (ts.isClassDeclaration(stmt)) {
        collectClass(sf, file, language, stmt, stmt.name?.text ?? 'default', hasExport(stmt));
      } else if (ts.isInterfaceDeclaration(stmt)) {
        const n = mkNode(sf, file, language, stmt, stmt.name.text, 'interface', { exported: hasExport(stmt) });
        n.signature = oneLine(`interface ${stmt.name.text}`);
        for (const h of stmt.heritageClauses ?? []) for (const t of h.types) typeUses.push({ owner: n.id, node: t, sf, kind: 'extends' });
        for (const m of stmt.members) typeUses.push({ owner: n.id, node: m, sf, kind: 'uses' });
      } else if (ts.isTypeAliasDeclaration(stmt)) {
        const n = mkNode(sf, file, language, stmt, stmt.name.text, 'type', { exported: hasExport(stmt) });
        n.signature = oneLine(`type ${stmt.name.text}`);
        typeUses.push({ owner: n.id, node: stmt.type, sf, kind: 'uses' });
      } else if (ts.isEnumDeclaration(stmt)) {
        const n = mkNode(sf, file, language, stmt, stmt.name.text, 'enum', { exported: hasExport(stmt) });
        n.signature = `enum ${stmt.name.text}`;
      } else if (ts.isVariableStatement(stmt)) {
        let used = false;
        for (const d of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(d.name) || !d.initializer) continue;
          const init = skipParens(d.initializer);
          if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
            const n = mkNode(sf, file, language, stmt, d.name.text, 'function', {
              exported: hasExport(stmt),
              isAsync: hasAsync(init),
            });
            declToId.set(d, n.id);
            declToId.set(init, n.id);
            n.signature = oneLine(`${d.name.text} = ${signatureOf(sf, init, init.body)}`);
            bodies.push({ owner: n.id, node: init.body, sf });
            addFnTypeUses(n.id, sf, init);
            used = true;
          } else if (ts.isClassExpression(init)) {
            collectClass(sf, file, language, init, d.name.text, hasExport(stmt), d);
            used = true;
          }
        }
        if (!used) topLevel.push(stmt);
      } else if (ts.isExportAssignment(stmt) && /\.vue$/i.test(file) && vueOptionsObject(stmt.expression)) {
        collectVueOptions(sf, file, language, stmt, vueOptionsObject(stmt.expression)!);
      } else if (ts.isModuleDeclaration(stmt)) {
        // namespaces: no se descienden por simplicidad
      } else if (!ts.isImportDeclaration(stmt) && !ts.isImportEqualsDeclaration(stmt) && !ts.isExportDeclaration(stmt)) {
        topLevel.push(stmt);
      }
    }

    // Código de nivel superior (scripts): se agrupa como un nodo de entrada si hace llamadas.
    if (topLevel.length) {
      const first = topLevel[0];
      const last = topLevel[topLevel.length - 1];
      const code = topLevel.map((s) => dedent(sf.text.slice(lineStart(sf.text, s.getStart(sf)), s.getEnd()))).join('\n');
      const pseudo: CodeNode = {
        id: `${file}#<module>`,
        name: '<module>',
        label: `▶ ${baseName(file)}`,
        kind: 'function',
        file,
        language,
        line: lineOf(sf, first.getStart(sf)),
        endLine: lineOf(sf, last.getEnd()),
        code,
        signature: 'código de nivel superior',
      };
      // Se añade de forma provisional; se elimina si no llama a nada.
      nodes.push(pseudo);
      nodesById.set(pseudo.id, pseudo);
      for (const s of topLevel) bodies.push({ owner: pseudo.id, node: s, sf });
    }
  }

  function collectClass(
    sf: ts.SourceFile,
    file: string,
    language: Language,
    cls: ts.ClassLikeDeclaration,
    name: string,
    exported: boolean,
    alias?: ts.Node,
  ) {
    const summary = classSummary(sf, cls);
    const c = mkNode(sf, file, language, cls, name, 'class', { exported }, summary);
    if (alias) declToId.set(alias, c.id);
    const isAbstract = ts.getModifiers(cls)?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword);
    c.signature = oneLine(`${isAbstract ? 'abstract ' : ''}class ${name}`);
    for (const h of cls.heritageClauses ?? []) {
      const kind = h.token === ts.SyntaxKind.ExtendsKeyword ? 'extends' : 'implements';
      for (const t of h.types) typeUses.push({ owner: c.id, node: t, sf, kind });
    }

    for (const m of cls.members) {
      if (ts.isConstructorDeclaration(m)) {
        const n = mkNode(sf, file, language, m, 'constructor', 'constructor', { parent: c.id, label: `${name}.constructor` });
        n.signature = signatureOf(sf, m, m.body);
        classCtor.set(c.id, n.id);
        edges.add(c.id, n.id, 'member');
        if (m.body) bodies.push({ owner: n.id, node: m.body, sf });
        addFnTypeUses(n.id, sf, m);
        // parameter properties -> la clase usa esos tipos
        for (const p of m.parameters) {
          if (p.type && ts.getModifiers(p)?.length) typeUses.push({ owner: c.id, node: p.type, sf, kind: 'uses' });
        }
      } else if (ts.isMethodDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) {
        const mname = propName(m.name);
        const prefix = ts.isGetAccessorDeclaration(m) ? 'get ' : ts.isSetAccessorDeclaration(m) ? 'set ' : '';
        const n = mkNode(sf, file, language, m, prefix + mname, 'method', {
          parent: c.id,
          label: `${name}.${prefix}${mname}`,
          isAsync: hasAsync(m),
        });
        n.signature = signatureOf(sf, m, m.body);
        edges.add(c.id, n.id, 'member');
        if (m.body) bodies.push({ owner: n.id, node: m.body, sf });
        addFnTypeUses(n.id, sf, m);
      } else if (ts.isPropertyDeclaration(m)) {
        const init = m.initializer && skipParens(m.initializer);
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          const mname = propName(m.name);
          const n = mkNode(sf, file, language, m, mname, 'method', { parent: c.id, label: `${name}.${mname}`, isAsync: hasAsync(init) });
          declToId.set(init, n.id);
          n.signature = oneLine(`${mname} = ${signatureOf(sf, init, init.body)}`);
          edges.add(c.id, n.id, 'member');
          bodies.push({ owner: n.id, node: init.body, sf });
          addFnTypeUses(n.id, sf, init);
        } else {
          if (m.type) typeUses.push({ owner: c.id, node: m.type, sf, kind: 'uses' });
          if (init) bodies.push({ owner: c.id, node: init, sf });
        }
      }
    }
  }

  /**
   * Vue Options API: `export default { methods: {...}, computed: {...}, mounted() {} }`
   * (o envuelto en `defineComponent(...)`). El componente se modela como una clase y
   * sus métodos como miembros; `this.x()` se resuelve por nombre entre ellos.
   */
  function collectVueOptions(sf: ts.SourceFile, file: string, language: Language, stmt: ts.Node, obj: ts.ObjectLiteralExpression) {
    const name = baseName(file).replace(/\.vue$/i, '');
    const c = mkNode(sf, file, language, stmt, name, 'class', { exported: true }, objectSummary(sf, stmt, obj));
    c.signature = `componente ${name} (Options API)`;
    const members = new Map<string, string>();
    vueMembers.set(c.id, members);
    const addMethod = (decl: ts.Node, mname: string, fn: ts.SignatureDeclarationBase & { body?: ts.Node }, group?: string) => {
      const n = mkNode(sf, file, language, decl, mname, 'method', {
        parent: c.id,
        label: `${name}.${mname}`,
        isAsync: hasAsync(fn),
      });
      n.signature = oneLine(`${group ? group + ': ' : ''}${signatureOf(sf, decl, fn.body)}`);
      edges.add(c.id, n.id, 'member');
      if (fn.body) bodies.push({ owner: n.id, node: fn.body, sf });
      addFnTypeUses(n.id, sf, fn);
      if (!members.has(mname)) members.set(mname, n.id);
    };
    const fnOf = (p: ts.ObjectLiteralElementLike): (ts.SignatureDeclarationBase & { body?: ts.Node }) | undefined => {
      if (ts.isMethodDeclaration(p)) return p;
      if (ts.isPropertyAssignment(p)) {
        const init = skipParens(p.initializer);
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) return init;
      }
      return undefined;
    };
    for (const p of obj.properties) {
      if (!p.name) continue;
      const key = propName(p.name);
      if (ts.isPropertyAssignment(p) && ['methods', 'computed', 'watch'].includes(key)) {
        const inner = skipParens(p.initializer);
        if (!ts.isObjectLiteralExpression(inner)) continue;
        for (const q of inner.properties) {
          if (!q.name) continue;
          const fn = fnOf(q);
          if (fn) addMethod(q, propName(q.name), fn, key === 'methods' ? undefined : key);
          else if (ts.isPropertyAssignment(q) && ts.isObjectLiteralExpression(skipParens(q.initializer))) {
            // computed: { x: { get() {}, set(v) {} } }
            for (const r of (skipParens(q.initializer) as ts.ObjectLiteralExpression).properties) {
              const g = r.name && fnOf(r);
              if (g) addMethod(r, `${propName(q.name)}.${propName(r.name!)}`, g, key);
            }
          }
        }
      } else {
        const fn = fnOf(p);
        if (fn) addMethod(p, key, fn);
      }
    }
  }

  // --- Resolución de símbolos ------------------------------------------------
  function resolveDecl(node: ts.Node): string | undefined {
    let sym: ts.Symbol | undefined;
    try {
      sym = checker.getSymbolAtLocation(node);
    } catch {
      return undefined;
    }
    if (!sym) return undefined;
    if (sym.flags & ts.SymbolFlags.Alias) {
      try {
        sym = checker.getAliasedSymbol(sym);
      } catch {
        /* ignorar */
      }
    }
    for (const d of sym.declarations ?? []) {
      const id = declToId.get(d);
      if (id) return id;
      // `const x = () => {}` -> VariableDeclaration -> VariableDeclarationList -> VariableStatement
      if (ts.isVariableDeclaration(d) && d.parent?.parent && declToId.has(d.parent.parent)) return declToId.get(d.parent.parent);
    }
    return undefined;
  }

  const isFlowId = (id: string) => {
    const k = nodesById.get(id)?.kind;
    return k === 'function' || k === 'method' || k === 'constructor';
  };

  // Relaciones de tipos primero (las necesita superCtor)
  for (const { owner, node, sf, kind } of typeUses) {
    const visit = (n: ts.Node) => {
      if (ts.isTypeReferenceNode(n)) {
        const t = resolveDecl(n.typeName);
        if (t && t !== owner && !isFlowId(t)) edges.add(owner, t, kind, lineOf(sf, n.getStart(sf)));
      } else if (ts.isExpressionWithTypeArguments(n)) {
        const t = resolveDecl(n.expression);
        if (t && t !== owner && !isFlowId(t)) edges.add(owner, t, kind, lineOf(sf, n.getStart(sf)));
      } else if (ts.isTypeQueryNode(n)) {
        const t = resolveDecl(n.exprName);
        if (t && t !== owner) edges.add(owner, t, 'uses', lineOf(sf, n.getStart(sf)));
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
  }

  for (const { owner, node, sf } of bodies) {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const target =
          n.expression.kind === ts.SyntaxKind.SuperKeyword
            ? superCtor(owner)
            : resolveDecl(calleeNameNode(n.expression)) ?? vueThisTarget(owner, n.expression);
        if (target) edges.add(owner, target, isFlowId(target) ? 'call' : 'uses', lineOf(sf, n.getStart(sf)));
        // funciones pasadas como callback: items.map(calcLine)
        for (const a of n.arguments) {
          if (ts.isIdentifier(a) || ts.isPropertyAccessExpression(a)) {
            const t = resolveDecl(calleeNameNode(a));
            if (t && isFlowId(t)) edges.add(owner, t, 'call', lineOf(sf, a.getStart(sf)));
          }
        }
      } else if (ts.isNewExpression(n)) {
        const t = resolveDecl(calleeNameNode(n.expression));
        if (t) {
          const ctor = classCtor.get(t);
          if (ctor) edges.add(owner, ctor, 'call', lineOf(sf, n.getStart(sf)));
          else edges.add(owner, t, 'uses', lineOf(sf, n.getStart(sf)));
        }
      } else if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
        const t = resolveDecl(n.tagName);
        if (t && isFlowId(t)) edges.add(owner, t, 'call', lineOf(sf, n.getStart(sf)));
      } else if (ts.isTypeReferenceNode(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression?.(n)) {
        // tipos usados dentro del cuerpo (casts, genéricos)
        if (ts.isTypeReferenceNode(n)) {
          const t = resolveDecl(n.typeName);
          if (t && !isFlowId(t)) edges.add(owner, t, 'uses', lineOf(sf, n.getStart(sf)));
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
  }

  function superCtor(ownerId: string): string | undefined {
    const owner = nodesById.get(ownerId);
    if (!owner?.parent) return undefined;
    const ext = edges.values().find((e) => e.from === owner.parent && e.kind === 'extends');
    return ext ? classCtor.get(ext.to) ?? ext.to : undefined;
  }

  // Eliminar pseudo-nodos de módulo sin llamadas
  const allEdges = edges.values();
  const keep = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    if (n.name === '<module>' && !allEdges.some((e) => e.from === n.id && (e.kind === 'call' || e.kind === 'uses'))) keep.delete(n.id);
  }

  return {
    nodes: nodes.filter((n) => keep.has(n.id)),
    edges: allEdges.filter((e) => keep.has(e.from) && keep.has(e.to)),
    files: files.map((f) => f.path),
    warnings,
  };
}

// --- utilidades -------------------------------------------------------------

function virtualPath(f: SourceFile): string {
  // Los archivos pegados pueden no tener extensión válida
  if (/\.(m|c)?[jt]sx?$/i.test(f.path)) return f.path;
  return f.path + (f.language === 'javascript' ? '.js' : '.ts');
}

function scriptKindFor(p: string): ts.ScriptKind {
  if (/\.tsx$/i.test(p)) return ts.ScriptKind.TSX;
  if (/\.jsx$/i.test(p)) return ts.ScriptKind.JSX;
  if (/\.(m|c)?js$/i.test(p)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function skipParens(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

function calleeNameNode(e: ts.Expression): ts.Node {
  e = skipParens(e);
  if (ts.isPropertyAccessExpression(e)) return e.name;
  if (ts.isElementAccessExpression(e)) return e.argumentExpression;
  if (ts.isNonNullExpression(e)) return calleeNameNode(e.expression);
  return e;
}

function propName(n: ts.PropertyName): string {
  if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) return n.text;
  return n.getText();
}

function lineStart(text: string, pos: number): number {
  const i = text.lastIndexOf('\n', pos - 1);
  return i + 1;
}

export function dedent(code: string): string {
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  let min = Infinity;
  for (const l of lines.slice(1)) {
    if (!l.trim()) continue;
    const m = /^[ \t]*/.exec(l)![0].length;
    if (m < min) min = m;
  }
  const firstIndent = /^[ \t]*/.exec(lines[0])![0].length;
  min = Math.min(min, firstIndent);
  if (!isFinite(min) || min === 0) return lines.join('\n').replace(/\s+$/, '');
  return lines.map((l) => l.slice(Math.min(min, /^[ \t]*/.exec(l)![0].length))).join('\n').replace(/\s+$/, '');
}

/** Objeto de opciones de un componente Vue: `{...}` o `defineComponent({...})`. */
function vueOptionsObject(e: ts.Expression): ts.ObjectLiteralExpression | undefined {
  e = skipParens(e);
  if (ts.isObjectLiteralExpression(e)) return e;
  if (ts.isCallExpression(e) && e.arguments.length && /^(defineComponent|Vue\.extend|extend)$/.test(e.expression.getText())) {
    const a = skipParens(e.arguments[0]);
    if (ts.isObjectLiteralExpression(a)) return a;
  }
  return undefined;
}

/** Código del objeto de opciones con los cuerpos de las funciones colapsados a `{ … }`. */
function objectSummary(sf: ts.SourceFile, stmt: ts.Node, obj: ts.ObjectLiteralExpression): string {
  const start = lineStart(sf.text, stmt.getStart(sf));
  const cuts: Array<[number, number]> = [];
  const visit = (n: ts.Node) => {
    let body: ts.Node | undefined;
    if (ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n)) body = n.body;
    else if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) body = n.body;
    if (body && ts.isBlock(body) && body.getText(sf).includes('\n')) {
      cuts.push([body.getStart(sf), body.getEnd()]);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(obj);
  cuts.sort((a, b) => a[0] - b[0]);
  let out = '';
  let pos = start;
  for (const [s, e] of cuts) {
    out += sf.text.slice(pos, s) + '{ … }';
    pos = e;
  }
  out += sf.text.slice(pos, stmt.getEnd());
  return dedent(out);
}

/** Código de la clase con los cuerpos de los métodos colapsados a `{ … }`. */
function classSummary(sf: ts.SourceFile, cls: ts.ClassLikeDeclaration): string {
  const start = lineStart(sf.text, cls.getStart(sf));
  const end = cls.getEnd();
  const cuts: Array<[number, number]> = [];
  for (const m of cls.members) {
    let body: ts.Node | undefined;
    if (ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) body = m.body;
    else if (ts.isPropertyDeclaration(m) && m.initializer) {
      const init = skipParens(m.initializer);
      if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) body = init.body;
    }
    if (body && ts.isBlock(body) && body.getText(sf).includes('\n')) cuts.push([body.getStart(sf), body.getEnd()]);
  }
  let out = '';
  let pos = start;
  for (const [s, e] of cuts) {
    out += sf.text.slice(pos, s) + '{ … }';
    pos = e;
  }
  out += sf.text.slice(pos, end);
  return dedent(out);
}

export function baseName(p: string): string {
  return p.replace(/\\/g, '/').split('/').pop() || p;
}
