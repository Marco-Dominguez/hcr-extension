// @ts-check
/* Vista "historia horizontal" — corre dentro del webview de VS Code. */
(function () {
  'use strict';

  /** @type {{postMessage(m:any):void, getState():any, setState(s:any):void}} */
  // eslint-disable-next-line no-undef
  const vscode = acquireVsCodeApi();

  /** Traducciones: el host incrusta el bundle de vscode.l10n (vacío = inglés). */
  const L10N = (() => {
    try {
      return JSON.parse(document.getElementById('l10n')?.textContent || '{}');
    } catch {
      return {};
    }
  })();
  /** @param {string} s @param {...any} a */
  const t = (s, ...a) => String(Object.prototype.hasOwnProperty.call(L10N, s) ? L10N[s] : s).replace(/\{(\d+)\}/g, (m, i) => (a[+i] !== undefined ? String(a[+i]) : m));

  const FLOW = new Set(['function', 'method', 'constructor']);
  const KIND_LABEL = {
    function: t('function'),
    method: t('method'),
    constructor: t('constructor'),
    class: t('class'),
    interface: t('interface'),
    type: t('type'),
    enum: t('enum'),
    struct: t('struct'),
    record: t('record'),
  };
  const KIND_PLURAL = {
    function: t('Functions'),
    method: t('Methods'),
    constructor: t('Constructors'),
    class: t('Classes'),
    interface: t('Interfaces'),
    type: t('Types'),
    enum: t('Enums'),
    struct: t('Structs'),
    record: t('Records'),
  };
  const KIND_ORDER = ['function', 'method', 'constructor', 'class', 'interface', 'type', 'enum', 'struct', 'record'];

  /** Iconos de símbolo (forma = tipo, color = --c). */
  const KIND_ICON = {
    flow: '<path d="M8 1.5 14 4.8v6.4L8 14.5 2 11.2V4.8z"/><path d="M2 4.8 8 8l6-3.2M8 8v6.5"/>',
    class: '<path d="M2 5h5v6H2zM10 2.5h4v4h-4zM10 9.5h4v4h-4zM7 8h3M8.5 4.5v7"/>',
    interface: '<circle cx="5" cy="8" r="3"/><path d="M8 8h6.5"/>',
    type: '<path d="M3 3.5h10M8 3.5v9"/>',
    enum: '<rect x="1.5" y="2.5" width="6" height="5" rx="1"/><path d="M10 3.5h4.5M10 6.5h4.5M1.5 10.5h13M1.5 13.5h9"/>',
    struct: '<rect x="2.5" y="2.5" width="11" height="11" rx="1"/><path d="M2.5 6.5h11M6.5 6.5v7"/>',
  };
  const ICONS = {
    open: '<path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 10v3.5H2.5V4H6"/>',
    chevron: '<path d="M4 6l4 4 4-4"/>',
    prev: '<path d="M10 3.5 5.5 8l4.5 4.5"/>',
    next: '<path d="M6 3.5 10.5 8 6 12.5"/>',
    wrap: '<path d="M2 4h12M2 8h9.5a2.5 2.5 0 0 1 0 5H8M9.5 11 8 13l1.5 2M2 12h3"/>',
  };
  const svgIcon = (body, size = 16, sw = 1.2) =>
    `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const kindIcon = (k) =>
    svgIcon(FLOW.has(k) ? KIND_ICON.flow : KIND_ICON[k === 'record' ? 'struct' : k] || KIND_ICON.struct, 16, 1.25);

  const MIN_W = 280;
  const GAP_X = 110;
  const GAP_Y = 28;
  const COMP_GAP = 70;
  const LANE_GAP = 100;
  const HEAD_Y = 15; // centro de la cabecera
  const SECTION_KEYS = ['path', 'owner', 'out', 'in', 'members', 'deps', 'users'];

  // ---------------------------------------------------------------- estado
  const saved = vscode.getState() || {};
  const ui = {
    zoom: saved.zoom ?? 1,
    px: saved.px ?? 40,
    py: saved.py ?? 40,
    selected: saved.selected ?? null,
    collapsed: new Set(saved.collapsed ?? []),
    hiddenFiles: new Set(saved.hiddenFiles ?? []),
    hiddenKinds: new Set(saved.hiddenKinds ?? []),
    showCross: saved.showCross ?? null,
    chain: saved.chain ?? false,
    details: saved.details ?? window.innerWidth >= 900,
    sections: saved.sections ?? {},
    inCode: saved.inCode ?? false,
    hintSeen: saved.hintSeen ?? false,
    search: '',
    matchIdx: -1,
    hasView: saved.hasView ?? false,
  };
  /** @type {{nodes:any[], edges:any[], files:string[], warnings:string[]}} */
  let graph = { nodes: [], edges: [], files: [], warnings: [] };
  let meta = { title: '', mode: 'file', config: { codeLinesPerBlock: 18, showFunctionTypeUsage: false, maxBlockWidth: 640 } };
  /** @type {Map<string, any>} */ let nodeById = new Map();
  /** @type {Map<string, HTMLElement>} */ const cardEls = new Map();
  /** @type {Map<string, {x:number,y:number,w:number,h:number}>} */ let pos = new Map();
  /** @type {Set<string>} */ let backEdges = new Set();
  let out = new Map(); // id -> edges[]
  let inc = new Map();
  /** orden de lectura: id -> nº de paso (1..n) */
  let stepOf = new Map();
  /** @type {string[]} */ let steps = [];
  /** id -> padre en la ruta más corta desde una entrada */
  let pathParent = new Map();
  let charW = 7.5;

  function persist() {
    vscode.setState({
      zoom: ui.zoom,
      px: ui.px,
      py: ui.py,
      selected: ui.selected,
      collapsed: [...ui.collapsed],
      hiddenFiles: [...ui.hiddenFiles],
      hiddenKinds: [...ui.hiddenKinds],
      showCross: ui.showCross,
      chain: ui.chain,
      details: ui.details,
      sections: ui.sections,
      inCode: ui.inCode,
      hintSeen: ui.hintSeen,
      hasView: ui.hasView,
    });
  }

  // ---------------------------------------------------------------- DOM
  const $ = (/** @type {string} */ s) => /** @type {HTMLElement} */ (document.querySelector(s));
  const viewport = $('#viewport');
  const world = $('#world');
  const svg = /** @type {SVGSVGElement} */ (/** @type {unknown} */ ($('#edges')));
  const details = $('#details');
  const findEl = $('#find');
  const searchInput = /** @type {HTMLInputElement} */ ($('#search'));
  const searchCount = $('#searchCount');
  const inCodeBtn = $('#inCodeBtn');
  const zoomLabel = $('#zoomLabel');
  const legend = $('#legend');
  const filesBtn = $('#filesBtn');
  const filesLabel = $('#filesLabel');
  const filesPop = $('#filesPop');
  const crossBtn = $('#crossBtn');
  const chainBtn = $('#chainBtn');
  const detailsBtn = $('#detailsBtn');
  const collapseLabel = $('#collapseLabel');
  const emptyEl = $('#empty');
  const titleEl = $('#title');
  const warnEl = $('#warn');
  const progressEl = $('#progress');
  const miniEl = $('#minimap');
  const miniInner = $('#miniInner');
  const miniView = $('#miniView');
  const navHint = $('#navHint');
  const liveEl = $('#live');
  const measureEl = $('#measure');

  // ---------------------------------------------------------------- utilidades
  const esc = (/** @type {string} */ s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);
  const baseName = (/** @type {string} */ p) => p.replace(/\\/g, '/').split('/').pop() || p;
  const isFlow = (n) => FLOW.has(n.kind);
  const setPressed = (el, v) => el.setAttribute('aria-pressed', v ? 'true' : 'false');
  const byFileLine = (a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1);
  const progress = (on) => progressEl.classList.toggle('on', on);

  function shortPath(/** @type {string} */ p) {
    const parts = p.replace(/\\/g, '/').split('/');
    return parts.slice(-2).join('/');
  }

  function measureChar() {
    const w = measureEl.getBoundingClientRect().width / 50;
    return w > 3 && w < 30 ? w : 7.5;
  }

  // ---------------------------------------------------------------- resaltado de sintaxis
  const KW = {
    typescript:
      'abstract any as async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let module namespace never new null number object of private protected public readonly return set static string super switch symbol this throw true try type typeof undefined unknown var void while yield satisfies',
    csharp:
      'abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach get goto if implicit in init int interface internal is lock long namespace new null object operator out override params private protected public readonly record ref return sbyte sealed set short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile when where while yield required',
    python:
      'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield self cls match case',
    java:
      'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for if implements import instanceof int interface long native new null package private protected public record return short static strictfp super switch synchronized this throw throws transient true false try var void volatile while yield sealed permits',
    go:
      'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false iota bool byte error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 any',
    php:
      'abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enum extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new null or print private protected public readonly require require_once return self static parent switch throw trait try unset use var while xor yield true false int float string bool void mixed never',
    dart:
      'abstract as assert async await base break case catch class const continue covariant default deferred do dynamic else enum export extends extension external factory false final finally for get if implements import in interface is late library mixin new null on operator part required rethrow return sealed set show static super switch sync this throw true try typedef var void when while with yield int double num bool String',
    shell:
      'if then else elif fi case esac for while until do done in function return local export readonly declare source exit break continue select time true false',
    powershell:
      'begin break catch class continue data do dynamicparam else elseif end enum exit filter finally for foreach function hidden if in param process return static switch throw trap try until using while workflow true false null',
    graphql:
      'type interface input enum union scalar schema extend implements query mutation subscription fragment on directive repeatable true false null',
    protobuf:
      'syntax package import option message enum service rpc returns stream repeated optional required oneof map reserved extend to max public weak true false',
    kotlin:
      'abstract as break by catch class companion const constructor continue data do else enum false final finally for fun if import in init inner interface internal is lateinit null object open operator out override package private protected public return sealed super suspend this throw true try typealias val var when while Int Long Double Float Boolean String Unit Any',
    ruby:
      'alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield attr_reader attr_writer attr_accessor require require_relative private protected public new',
    rust:
      'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while i8 i16 i32 i64 u8 u16 u32 u64 f32 f64 usize isize bool char str String Vec Option Result Some None Ok Err',
    elixir:
      'after alias and case catch cond def defp defmodule defstruct defmacro defimpl defprotocol do else end false fn for if import in nil not or quote raise receive require rescue true try unless use when with',
    swift:
      'actor as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func guard if import in init inout internal is lazy let mutating nil open operator override private protocol public repeat rethrows return self Self static struct subscript super switch throw throws true try typealias var weak where while Int Double Float Bool String Void Any',
    sql:
      'select from where and or not in is null as on join inner left right full outer cross union all distinct group by order having limit offset top insert into values update set delete merge using matched create alter drop table view procedure proc function trigger returns return begin end declare if else elsif then case when while loop for each row before after instead of exec execute call perform language primary key foreign references unique check default constraint index exists between like go true false int integer bigint smallint numeric decimal float real text varchar nvarchar char boolean bit date datetime timestamp record',
    scala:
      'abstract case catch class def do else enum extends false final finally for forSome given if implicit import lazy match new null object override package private protected return sealed super then this throw trait true try type using val var while with yield Int Long Double Float Boolean String Unit Any Nothing Option Some None List Seq Map',
    cpp:
      'alignas alignof auto bool break case catch char class const constexpr const_cast continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator override final private protected public register reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile while size_t std string vector',
  };
  Object.assign(KW, {
    lua: 'and break do else elseif end false for function goto if in local nil not or repeat return then true until while self',
    objc:
      'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while self super nil YES NO id instancetype BOOL NSInteger NSUInteger SEL Class @interface @implementation @protocol @end @property @synthesize @selector @class @autoreleasepool @try @catch @finally @throw nonatomic atomic strong weak copy assign readonly readwrite',
    groovy:
      'abstract as assert boolean break byte case catch char class const continue def default do double else enum extends false final finally float for if implements import in instanceof int interface long native new null package private protected public return short static super switch synchronized this throw throws trait true try var void while String',
    r: 'if else repeat while function for in next break TRUE FALSE NULL Inf NaN NA return library require self private super',
    vb: 'addhandler addressof alias and andalso as boolean byref byte byval call case catch cbool char class const continue date decimal declare default delegate dim do double each else elseif end enum erase error event exit false finally for friend function get global gosub goto handles if implements imports in inherits integer interface is isnot let lib like long loop me mod module mustinherit mustoverride mybase myclass namespace narrowing new next not nothing notinheritable notoverridable object of on operator option optional or orelse overloads overridable overrides paramarray partial private property protected public raiseevent readonly redim removehandler resume return select set shadows shared short single static step stop string structure sub synclock then throw to true try trycast typeof using when while widening with withevents writeonly xor',
    fsharp:
      'abstract and as assert base begin class default delegate do done downcast downto elif else end exception extern false finally for fun function global if in inherit inline interface internal lazy let match member module mutable namespace new not null of open or override private public rec return static struct then to true try type upcast use val void when while with yield int string float decimal bool unit list option',
    haskell: 'case class data default deriving do else foreign if import in infix infixl infixr instance let module newtype of then type where qualified as hiding forall Int Integer Double Float String Bool Maybe Either IO True False Just Nothing Left Right',
    erlang: 'after and andalso band begin bnot bor bsl bsr bxor case catch cond div end fun if let not of or orelse receive rem try when xor true false undefined ok error',
    perl: 'my our local sub package use require no return if elsif else unless while until for foreach last next redo do eval die warn print say bless ref shift unshift push pop defined undef qw and or not eq ne lt gt le ge cmp __PACKAGE__ SUPER',
    zig: 'addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend opaque or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while true false null undefined void bool u8 u16 u32 u64 usize i8 i16 i32 i64 isize f32 f64 type anyerror Self',
    julia: 'abstract baremodule begin break catch const continue do else elseif end export false finally for function global if import let local macro module mutable primitive quote return struct true try type using where while nothing missing Int Float64 String Bool Vector Dict Any Symbol',
    solidity:
      'abstract address anonymous as assembly bool break bytes bytes32 calldata catch constant constructor continue contract delete do else emit enum error event external fallback false for function if immutable import indexed interface internal is library mapping memory modifier new override payable pragma private public pure receive return returns revert storage string struct this true try type uint uint256 int int256 unchecked using view virtual while require assert msg',
  });
  KW.javascript = KW.typescript;
  /** @type {Record<string, [string, string]>} */
  const BLOCK_COMMENTS = { haskell: ['{-', '-}'], fsharp: ['(*', '*)'], julia: ['#=', '=#'], lua: ['--[[', ']]'] };
  const KWSET = Object.fromEntries(Object.entries(KW).map(([k, v]) => [k, new Set(v.split(' '))]));
  /** Palabras de control de flujo (se pintan como en Dark+: morado). */
  const CTRL = new Set(
    'if else for foreach while do switch case default break continue return throw try catch finally await yield goto new delete raise except elif pass with match in of from import'.split(' '),
  );
  const PRIM = new Set('string number boolean bool int long double float decimal char byte object void any unknown never'.split(' '));

  /**
   * Tokeniza el código y lo devuelve como HTML por línea (los tokens que cruzan
   * líneas, como comentarios de bloque, se parten).
   * @param {string} code
   * @param {string} lang
   * @param {Map<string,string>} refs nombre -> id destino
   * @returns {string[]}
   */
  function highlightLines(code, lang, refs) {
    const kw = KWSET[lang] || KWSET.typescript;
    const py = lang === 'python';
    const hashCom = py || ['php', 'shell', 'powershell', 'graphql', 'ruby', 'elixir', 'r', 'perl', 'julia'].includes(lang);
    // `--` (SQL, Lua, Haskell), `%` (Erlang) y `'` (VB.NET) como comentario de línea; sin `//`
    const dashCom = lang === 'sql' || lang === 'lua' || lang === 'haskell';
    const pctCom = lang === 'erlang';
    const quoteCom = lang === 'vb';
    const noSlash = py || dashCom || pctCom || quoteCom || ['r', 'perl', 'julia'].includes(lang);
    const noCase = lang === 'sql' || lang === 'vb';
    /** @type {{t:string, c:string, ref?:string}[]} */
    const toks = [];
    const push = (t, c, ref) => toks.push({ t, c, ref });
    let i = 0;
    const n = code.length;
    while (i < n) {
      const c = code[i];
      const rest = code.slice(i, i + 3);
      // comentarios de bloque propios: {- -} (Haskell), (* *) (F#), #= =# (Julia), --[[ ]] (Lua)
      const blk = BLOCK_COMMENTS[lang];
      if (blk && code.startsWith(blk[0], i)) {
        const e = code.indexOf(blk[1], i + blk[0].length);
        const end = e < 0 ? n : e + blk[1].length;
        push(code.slice(i, end), 't-com');
        i = end;
        continue;
      }
      if ((!noSlash && c === '/' && code[i + 1] === '/') || (hashCom && c === '#') || (dashCom && c === '-' && code[i + 1] === '-') || (pctCom && c === '%') || (quoteCom && c === "'")) {
        const e = code.indexOf('\n', i);
        const end = e < 0 ? n : e;
        push(code.slice(i, end), 't-com');
        i = end;
        continue;
      }
      if (!py && c === '/' && code[i + 1] === '*') {
        const e = code.indexOf('*/', i + 2);
        const end = e < 0 ? n : e + 2;
        push(code.slice(i, end), 't-com');
        i = end;
        continue;
      }
      if ((py || lang === 'dart' || lang === 'java') && (rest === '"""' || rest === "'''")) {
        const e = code.indexOf(rest, i + 3);
        const end = e < 0 ? n : e + 3;
        push(code.slice(i, end), 't-str');
        i = end;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') {
        let j = i + 1;
        while (j < n && code[j] !== c && !(code[j] === '\n' && c !== '`')) j += code[j] === '\\' ? 2 : 1;
        const end = Math.min(n, j + 1);
        push(code.slice(i, end), 't-str');
        i = end;
        continue;
      }
      if (/[0-9]/.test(c) && !/[\w]/.test(code[i - 1] || '')) {
        const m = /^(0x[0-9a-f_]+|[0-9][0-9_]*(\.[0-9_]+)?(e[+-]?\d+)?)[a-z]*/i.exec(code.slice(i));
        if (m) {
          push(m[0], 't-num');
          i += m[0].length;
          continue;
        }
      }
      if (/[A-Za-z_$@]/.test(c)) {
        const m = /^[A-Za-z_$@][\w$]*/.exec(code.slice(i));
        const w = m ? m[0] : c;
        const after = /^\s*(<[^<>()]*>)?\s*\(/.test(code.slice(i + w.length));
        let cls = 't-var';
        if (kw.has(w) || (noCase && kw.has(w.toLowerCase()))) cls = PRIM.has(w.toLowerCase()) ? 't-type' : CTRL.has(w.toLowerCase()) ? 't-ctrl' : 't-kw';
        else if (after) cls = 't-fn';
        else if (/^[A-Z]/.test(w)) cls = 't-type';
        push(w, cls, refs.get(w));
        i += w.length;
        continue;
      }
      let j = i + 1;
      while (j < n && !/[A-Za-z_$@0-9"'`/#\n]/.test(code[j])) j++;
      if (code[i] === '\n') j = i + 1;
      push(code.slice(i, j), '');
      i = j;
    }
    const lines = [''];
    for (const tk of toks) {
      const parts = tk.t.split('\n');
      parts.forEach((part, k) => {
        if (k > 0) lines.push('');
        if (!part) return;
        const text = esc(part);
        if (tk.ref) lines[lines.length - 1] += `<span class="${tk.c} t-ref" data-ref="${esc(tk.ref)}" title="${esc(t('Go to {0}', text))}">${text}</span>`;
        else lines[lines.length - 1] += tk.c ? `<span class="${tk.c}">${text}</span>` : text;
      });
    }
    return lines;
  }

  /** Expande tabs y quita la sangría común del cuerpo (la 1ª línea ya empieza en la columna del bloque). */
  function normalizeCode(code) {
    const lines = code.replace(/\r/g, '').replace(/\t/g, '    ').split('\n');
    let min = Infinity;
    for (let k = 1; k < lines.length; k++) {
      if (!lines[k].trim()) continue;
      min = Math.min(min, /^ */.exec(lines[k])[0].length);
    }
    if (min > 0 && min < Infinity) {
      const firstIndent = /^ */.exec(lines[0])[0].length;
      const cut = Math.max(0, min - firstIndent);
      if (cut) for (let k = 1; k < lines.length; k++) lines[k] = lines[k].slice(Math.min(cut, /^ */.exec(lines[k])[0].length));
    }
    return lines;
  }

  // ---------------------------------------------------------------- índice del grafo
  function indexGraph() {
    nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    out = new Map();
    inc = new Map();
    for (const e of graph.edges) {
      if (!nodeById.has(e.from) || !nodeById.has(e.to)) continue;
      if (!out.has(e.from)) out.set(e.from, []);
      if (!inc.has(e.to)) inc.set(e.to, []);
      out.get(e.from).push(e);
      inc.get(e.to).push(e);
    }
    for (const list of out.values()) list.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    computeSteps();
  }

  const callsOut = (id) => (out.get(id) || []).filter((e) => e.kind === 'call' && e.to !== id);
  const callsIn = (id) => (inc.get(id) || []).filter((e) => e.kind === 'call' && e.from !== id);

  /** Orden de lectura: DFS desde cada punto de entrada siguiendo la línea de cada llamada. */
  function computeSteps() {
    stepOf = new Map();
    steps = [];
    pathParent = new Map();
    const flows = graph.nodes.filter(isFlow);
    const entries = flows.filter((n) => !callsIn(n.id).length && callsOut(n.id).length).sort(byFileLine);
    const visit = (id) => {
      if (stepOf.has(id)) return;
      steps.push(id);
      stepOf.set(id, steps.length);
      for (const e of callsOut(id)) visit(e.to);
    };
    for (const n of entries) visit(n.id);
    // ruta más corta desde las entradas (para las migas del panel)
    const q = entries.map((n) => n.id);
    const seen = new Set(q);
    while (q.length) {
      const v = q.shift();
      for (const e of callsOut(v))
        if (!seen.has(e.to)) {
          seen.add(e.to);
          pathParent.set(e.to, v);
          q.push(e.to);
        }
    }
  }

  function visibleNodes() {
    return graph.nodes.filter((n) => !ui.hiddenFiles.has(n.file) && !ui.hiddenKinds.has(n.kind));
  }

  // ---------------------------------------------------------------- tarjetas
  function refsFor(n) {
    const m = new Map();
    for (const e of out.get(n.id) || []) {
      const t = nodeById.get(e.to);
      if (!t || e.kind === 'member') continue;
      const name = t.kind === 'constructor' ? nodeById.get(t.parent)?.name : t.name;
      if (name && !m.has(name)) m.set(name, t.id);
    }
    return m;
  }

  /** Líneas (relativas al bloque) donde salen aristas: índice -> aristas. */
  function edgeLines(n, count) {
    const m = new Map();
    for (const e of out.get(n.id) || []) {
      if (e.kind === 'member' || typeof e.line !== 'number') continue;
      const rel = e.line - n.line;
      if (rel < 0 || rel >= count) continue;
      if (!m.has(rel)) m.set(rel, []);
      m.get(rel).push(e);
    }
    return m;
  }

  function buildCard(n) {
    const el = document.createElement('div');
    el.className = `card kind-${n.kind}`;
    el.dataset.id = n.id;
    const owner = n.parent ? nodeById.get(n.parent) : null;
    const titleHtml =
      owner && n.label.startsWith(owner.name + '.')
        ? `<span class="owner">${esc(owner.name)}.</span>${esc(n.label.slice(owner.name.length + 1))}`
        : esc(n.label);
    const tags = [];
    if (n.isAsync) tags.push('async');
    if (n.exported) tags.push(n.language === 'csharp' || n.language === 'java' || n.language === 'php' ? 'public' : n.language === 'typescript' || n.language === 'javascript' ? 'export' : '');
    let outN, inN;
    if (isFlow(n)) {
      outN = callsOut(n.id).length;
      inN = callsIn(n.id).length;
    } else {
      outN = (out.get(n.id) || []).filter((e) => e.kind !== 'call' && e.kind !== 'member').length;
      inN = (inc.get(n.id) || []).filter((e) => e.kind !== 'call' && e.kind !== 'member').length;
    }

    // --- código: sangría normalizada, ancho según la línea más larga, con tope
    const raw = normalizeCode(n.code || '');
    const html = highlightLines(raw.join('\n'), n.language, refsFor(n));
    const lastNo = n.line + raw.length;
    const digits = String(lastNo).length;
    const noW = Math.ceil(digits * charW + 6);
    const maxLines = meta.config.codeLinesPerBlock || 18;
    const fixed = 2 + noW + 12 + 14 + (raw.length > maxLines ? 8 : 0);
    // hrc.maxBlockWidth está pensado para la fuente por defecto (~7.7 px por carácter): con una fuente mayor, el
    // tope y el mínimo crecen en proporción para que quepan las mismas columnas
    const fontScale = Math.max(1, charW / 7.7);
    const minW = Math.round(MIN_W * fontScale);
    const maxW = Math.round(Math.max(MIN_W + 40, meta.config.maxBlockWidth || 640) * fontScale);
    const limit = Math.max(20, Math.floor((maxW - fixed) / charW));
    const longest = raw.reduce((m, l) => Math.max(m, l.length), 0);
    const step = stepOf.get(n.id);
    const headNeed = 120 + (n.label.length + (step ? 3 : 0)) * charW * 1.05 + (KIND_LABEL[n.kind] || '').length * 6.5;
    const width = Math.round(Math.min(maxW, Math.max(minW, fixed + longest * charW + 2, Math.min(headNeed, maxW))));
    const wrapped = longest > limit;
    const marks = edgeLines(n, raw.length);
    const rows = raw
      .map((line, k) => {
        const lead = /^ */.exec(line)[0].length;
        const ind = line.length > limit ? Math.min(lead + 4, Math.floor(limit / 2)) : 0;
        return `<div class="ln" data-l="${k}"${ind ? ` style="--ind:${ind}"` : ''}><span class="no">${n.line + k + 1}</span><span class="mk">${marks.has(k) ? '<i></i>' : ''}</span><span class="tx">${html[k] || ''}</span></div>`;
      })
      .join('');

    el.style.width = width + 'px';
    el.innerHTML = `
      <div class="card-head" title="${esc(n.signature || n.label)}">
        ${step ? `<span class="step" title="${t('Step {0} of the walkthrough', step)}">${step}</span>` : ''}
        <span class="kico">${kindIcon(n.kind)}</span>
        <span class="card-title">${titleHtml}</span>
        <span class="kind-label">${KIND_LABEL[n.kind] || n.kind}</span>
        <span class="card-tools">
          <button class="tool" data-act="open" title="${t('Open in the editor, to the side (double-click)')}" aria-label="${t('Open in the editor')}">${svgIcon(ICONS.open, 14, 1.3)}</button>
          <button class="tool" data-act="collapse" title="${t('Collapse / expand')}" aria-label="${t('Collapse block')}">${svgIcon(ICONS.chevron, 14, 1.5)}</button>
        </span>
      </div>
      <div class="card-sub">
        <span class="file" data-act="open" title="${esc(n.file)}">${esc(baseName(n.file))}:${n.line + 1}</span>
        ${tags.filter(Boolean).map((t) => `<span class="tag">${t}</span>`).join('')}
        ${wrapped ? `<span class="wrapflag" title="${t('Some lines are longer than the maximum width (hrc.maxBlockWidth); they are shown wrapped')}">${svgIcon(ICONS.wrap, 12, 1.4)}${t('wrap')}</span>` : ''}
        <span class="stat"><span class="s-out ${outN ? 'has' : ''}" title="${isFlow(n) ? t('Calls') : t('Depends on')}">→ ${outN}</span><span class="s-in ${inN ? 'has' : ''}" title="${isFlow(n) ? t('Called by') : t('Used by')}">← ${inN}</span></span>
      </div>
      <div class="card-code" style="--no-w:${noW}px">${rows}</div>`;
    const pre = /** @type {HTMLElement} */ (el.querySelector('.card-code'));
    pre.style.maxHeight = `calc(${maxLines} * var(--lh) + 16px)`;
    if (ui.collapsed.has(n.id)) el.classList.add('collapsed');
    return el;
  }

  function renderCards() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    const frag = document.createDocumentFragment();
    for (const n of graph.nodes) {
      const el = buildCard(n);
      cardEls.set(n.id, el);
      frag.appendChild(el);
    }
    world.appendChild(frag);
  }

  // ---------------------------------------------------------------- layout
  /**
   * Coloca un "carril" (flujo o datos). Devuelve la altura usada.
   * @param {any[]} nodes
   * @param {any[]} edges aristas dirigidas (from -> to) dentro del carril
   * @param {number} originY
   * @param {{labels:any[], width:number}} acc
   */
  function layoutLane(nodes, edges, originY, acc) {
    if (!nodes.length) return 0;
    const ids = new Set(nodes.map((n) => n.id));
    const succ = new Map();
    const pred = new Map();
    for (const id of ids) {
      succ.set(id, []);
      pred.set(id, []);
    }
    const sorted = [...edges].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
    for (const e of sorted) {
      if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
      if (!succ.get(e.from).includes(e.to)) succ.get(e.from).push(e.to);
      if (!pred.get(e.to).includes(e.from)) pred.get(e.to).push(e.from);
    }

    const comp = new Map();
    const comps = [];
    const order = [...nodes].sort(byFileLine);
    for (const n of order) {
      if (comp.has(n.id)) continue;
      const list = [];
      const stack = [n.id];
      comp.set(n.id, comps.length);
      while (stack.length) {
        const v = stack.pop();
        list.push(v);
        for (const w of [...succ.get(v), ...pred.get(v)])
          if (!comp.has(w)) {
            comp.set(w, comps.length);
            stack.push(w);
          }
      }
      comps.push(list);
    }
    const singles = comps.filter((c) => c.length === 1).map((c) => c[0]);
    const multi = comps.filter((c) => c.length > 1).sort((a, b) => b.length - a.length);

    let y = originY;
    let maxX = 0;
    for (const c of multi) {
      const r = layoutComponent(c, succ, pred, y);
      y += r.h + COMP_GAP;
      maxX = Math.max(maxX, r.w);
    }
    if (singles.length) {
      if (multi.length) acc.labels.push({ x: 0, y: y - 30, text: t('No relationships in this lane'), small: true });
      const rowMax = Math.max(maxX, 4 * (MIN_W + 60), 1400);
      const list = singles.map((id) => nodeById.get(id)).sort(byFileLine);
      let x = 0;
      let rowH = 0;
      for (const n of list) {
        const p = pos.get(n.id);
        if (x > 0 && x + p.w > rowMax) {
          y += rowH + GAP_Y;
          x = 0;
          rowH = 0;
        }
        p.x = x;
        p.y = y;
        x += p.w + GAP_X / 2;
        rowH = Math.max(rowH, p.h);
        maxX = Math.max(maxX, x);
      }
      y += rowH + COMP_GAP;
    }
    acc.width = Math.max(acc.width, maxX);
    return y - originY - COMP_GAP;
  }

  function layoutComponent(ids, succ, pred, originY) {
    const set = new Set(ids);
    const byLine = (a, b) => {
      const A = nodeById.get(a);
      const B = nodeById.get(b);
      if (A.name === '<module>' && B.name !== '<module>') return -1;
      if (B.name === '<module>' && A.name !== '<module>') return 1;
      return byFileLine(A, B);
    };
    let roots = ids.filter((id) => pred.get(id).length === 0).sort(byLine);
    if (!roots.length) roots = [ids.slice().sort(byLine)[0]];

    const state = new Map();
    const discovery = [];
    const visit = (start) => {
      const stack = [[start, 0]];
      state.set(start, 1);
      discovery.push(start);
      while (stack.length) {
        const top = stack[stack.length - 1];
        const [v, i] = top;
        const s = succ.get(v).filter((w) => set.has(w));
        if (i < s.length) {
          top[1]++;
          const w = s[i];
          const st = state.get(w);
          if (st === 1) backEdges.add(v + '\u0000' + w);
          else if (!st) {
            state.set(w, 1);
            discovery.push(w);
            stack.push([w, 0]);
          }
        } else {
          state.set(v, 2);
          stack.pop();
        }
      }
    };
    for (const r of roots) if (!state.has(r)) visit(r);
    for (const id of ids.slice().sort(byLine)) if (!state.has(id)) visit(id);

    const rank = new Map(ids.map((id) => [id, 0]));
    const indeg = new Map(ids.map((id) => [id, 0]));
    const dagSucc = (v) => succ.get(v).filter((w) => set.has(w) && !backEdges.has(v + '\u0000' + w));
    for (const v of ids) for (const w of dagSucc(v)) indeg.set(w, indeg.get(w) + 1);
    const queue = ids.filter((v) => indeg.get(v) === 0);
    while (queue.length) {
      const v = queue.shift();
      for (const w of dagSucc(v)) {
        rank.set(w, Math.max(rank.get(w), rank.get(v) + 1));
        indeg.set(w, indeg.get(w) - 1);
        if (indeg.get(w) === 0) queue.push(w);
      }
    }
    for (const v of ids) {
      const s = dagSucc(v);
      if (s.length) {
        const minChild = Math.min(...s.map((w) => rank.get(w)));
        if (minChild - 1 > rank.get(v) && pred.get(v).length === 0) rank.set(v, minChild - 1);
      }
    }

    const maxRank = Math.max(...rank.values());
    const cols = Array.from({ length: maxRank + 1 }, () => []);
    const disc = new Map(discovery.map((id, i) => [id, i]));
    for (const id of ids) cols[rank.get(id)].push(id);
    for (const c of cols) c.sort((a, b) => disc.get(a) - disc.get(b));

    for (let pass = 0; pass < 2; pass++) {
      for (let r = 1; r < cols.length; r++) {
        const prevIdx = new Map(cols[r - 1].map((id, i) => [id, i]));
        const bc = new Map();
        for (const id of cols[r]) {
          const ps = pred.get(id).filter((p) => prevIdx.has(p));
          bc.set(id, ps.length ? ps.reduce((s, p) => s + prevIdx.get(p), 0) / ps.length : Infinity);
        }
        cols[r].sort((a, b) => {
          const d = bc.get(a) - bc.get(b);
          return isNaN(d) || d === 0 ? disc.get(a) - disc.get(b) : d;
        });
      }
    }

    // X por columna: cada columna mide lo que su tarjeta más ancha
    const colX = [];
    let cx = 0;
    cols.forEach((col, r) => {
      colX[r] = cx;
      cx += Math.max(MIN_W, ...col.map((id) => pos.get(id).w)) + GAP_X;
    });

    const center = (id) => pos.get(id).y + Math.min(pos.get(id).h / 2, 60);
    let maxY = originY;
    cols.forEach((col, r) => {
      let cursor = originY;
      for (const id of col) {
        const p = pos.get(id);
        p.x = colX[r];
        const ps = pred.get(id).filter((q) => rank.get(q) < r && !backEdges.has(q + '\u0000' + id));
        let desired = cursor;
        if (ps.length) desired = Math.min(...ps.map((q) => pos.get(q).y));
        p.y = Math.max(desired, cursor);
        cursor = p.y + p.h + GAP_Y;
      }
      maxY = Math.max(maxY, cursor - GAP_Y);
    });
    for (let r = cols.length - 2; r >= 0; r--) {
      const col = cols[r];
      for (let i = 0; i < col.length; i++) {
        const id = col[i];
        const p = pos.get(id);
        const ch = succ.get(id).filter((w) => rank.get(w) === r + 1 && !backEdges.has(id + '\u0000' + w));
        if (ch.length < 2) continue;
        const ys = ch.map((w) => center(w));
        const target = (Math.min(...ys) + Math.max(...ys)) / 2 - Math.min(p.h / 2, 60);
        const prevBottom = i > 0 ? pos.get(col[i - 1]).y + pos.get(col[i - 1]).h + GAP_Y : originY;
        const nextTop = i < col.length - 1 ? pos.get(col[i + 1]).y - GAP_Y : Infinity;
        const ny = Math.min(Math.max(target, prevBottom), nextTop - p.h);
        if (ny > p.y) p.y = ny;
      }
    }
    for (const id of ids) maxY = Math.max(maxY, pos.get(id).y + pos.get(id).h);
    return { h: maxY - originY, w: cx - GAP_X };
  }

  function layout() {
    const vis = visibleNodes();
    const visSet = new Set(vis.map((n) => n.id));
    for (const [id, el] of cardEls) el.classList.toggle('hidden', !visSet.has(id));

    pos = new Map();
    for (const n of vis) {
      const el = cardEls.get(n.id);
      pos.set(n.id, { x: 0, y: 0, w: el.offsetWidth || MIN_W, h: el.offsetHeight || 60 });
    }
    backEdges = new Set();

    world.querySelectorAll('.lane-label').forEach((e) => e.remove());
    const acc = { labels: [], width: 0 };

    const flowNodes = vis.filter(isFlow);
    const dataNodes = vis.filter((n) => !isFlow(n));
    const flowEdges = graph.edges.filter((e) => e.kind === 'call');
    const dataEdges = graph.edges.filter((e) => e.kind === 'uses' || e.kind === 'extends' || e.kind === 'implements');

    let y = 0;
    if (flowNodes.length) {
      acc.labels.push({ x: 0, y: y, text: t('Execution flow') });
      y += 34;
      y += layoutLane(flowNodes, flowEdges, y, acc) + LANE_GAP;
    }
    if (dataNodes.length) {
      acc.labels.push({ x: 0, y: y, text: t('Data structures · who uses whom') });
      y += 34;
      y += layoutLane(dataNodes, dataEdges, y, acc);
    }

    for (const l of acc.labels) {
      const d = document.createElement('div');
      d.className = 'lane-label' + (l.small ? ' small' : '');
      d.textContent = l.text;
      d.style.left = l.x + 'px';
      d.style.top = l.y + 'px';
      d.style.setProperty('--lw', Math.max(200, acc.width - l.text.length * 8) + 'px');
      world.appendChild(d);
    }
    for (const [id, p] of pos) {
      const el = cardEls.get(id);
      el.style.left = p.x + 'px';
      el.style.top = p.y + 'px';
    }
    drawEdges();
    renderMinimap();
    emptyEl.classList.toggle('hidden', vis.length > 0);
    if (!vis.length) {
      emptyEl.querySelector('.big').textContent = graph.nodes.length
        ? t('All blocks are hidden by the filters')
        : t('No functions, classes or interfaces were found');
    }
  }

  // ---------------------------------------------------------------- flechas
  const SVGNS = 'http://www.w3.org/2000/svg';
  function showCross() {
    return ui.showCross ?? !!meta.config.showFunctionTypeUsage;
  }

  /** Y (coordenadas del mundo) de la línea donde ocurre la relación; si no se ve, la cabecera. */
  function anchorY(id, line) {
    const p = pos.get(id);
    const n = nodeById.get(id);
    const el = cardEls.get(id);
    const head = p.y + HEAD_Y;
    if (!el || !n || typeof line !== 'number' || ui.collapsed.has(id)) return head;
    const pre = /** @type {HTMLElement|null} */ (el.querySelector('.card-code'));
    const row = /** @type {HTMLElement|null} */ (el.querySelector(`.ln[data-l="${line - n.line}"]`));
    if (!pre || !row) return head;
    const lh = parseFloat(getComputedStyle(row).minHeight) || 18;
    const y = row.offsetTop - pre.scrollTop + lh / 2;
    if (y < pre.offsetTop + 4 || y > pre.offsetTop + pre.clientHeight - 4) return head;
    return p.y + y;
  }

  function drawEdges() {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    let maxX = 0;
    let maxY = 0;
    for (const p of pos.values()) {
      maxX = Math.max(maxX, p.x + p.w);
      maxY = Math.max(maxY, p.y + p.h);
    }
    svg.setAttribute('width', String(maxX + 400));
    svg.setAttribute('height', String(maxY + 400));

    const defs = document.createElementNS(SVGNS, 'defs');
    const markers = [
      ['m-call', 'var(--e-call)', false],
      ['m-uses', 'var(--e-uses)', false],
      ['m-ext', 'var(--e-ext)', true],
      ['m-out', 'var(--e-out)', false],
      ['m-in', 'var(--e-in)', false],
      ['m-dep', 'var(--e-dep)', false],
    ];
    for (const [id, color, hollow] of markers) {
      const m = document.createElementNS(SVGNS, 'marker');
      m.setAttribute('id', String(id));
      m.setAttribute('viewBox', '0 0 10 10');
      m.setAttribute('refX', '9');
      m.setAttribute('refY', '5');
      m.setAttribute('markerWidth', hollow ? '11' : '7');
      m.setAttribute('markerHeight', hollow ? '11' : '7');
      m.setAttribute('orient', 'auto-start-reverse');
      const path = document.createElementNS(SVGNS, 'path');
      path.setAttribute('d', 'M0,0 L10,5 L0,10 z');
      if (hollow) path.setAttribute('style', `fill: var(--bg); stroke: ${color}; stroke-width: 1.4px`);
      else path.setAttribute('style', `fill: ${color}`);
      m.appendChild(path);
      defs.appendChild(m);
    }
    svg.appendChild(defs);

    const cross = showCross();
    for (const e of graph.edges) {
      if (e.kind === 'member') continue;
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) continue;
      const fromN = nodeById.get(e.from);
      const toN = nodeById.get(e.to);
      const isCross = isFlow(fromN) !== isFlow(toN);
      if (isCross && !cross) continue;
      if (e.kind !== 'call' && isFlow(fromN) && isFlow(toN)) continue;

      const p = document.createElementNS(SVGNS, 'path');
      const back = backEdges.has(e.from + '\u0000' + e.to);
      p.setAttribute('d', edgePath(a, b, e.from === e.to, isCross, isCross ? a.y + HEAD_Y : anchorY(e.from, e.line)));
      let cls = `edge ${isCross ? 'cross' : e.kind}`;
      if (back) cls += ' back';
      if (e.mode) cls += ` mode-${e.mode}`;
      p.setAttribute('class', cls);
      p.dataset.from = e.from;
      p.dataset.to = e.to;
      p.dataset.kind = e.kind;
      p.dataset.base = baseMarker(e.kind);
      p.setAttribute('marker-end', `url(#${baseMarker(e.kind)})`);
      const title = document.createElementNS(SVGNS, 'title');
      title.textContent = `${fromN.label} ${edgeVerb(e.kind)} ${toN.label}${typeof e.line === 'number' ? ' · ' + t('line {0}', e.line + 1) : ''}${e.count > 1 ? ` (×${e.count})` : ''}${!e.exact && fromN.language !== 'typescript' && fromN.language !== 'javascript' ? ' · ' + t('approx.') : ''}${e.exact ? ' · ' + t('exact call') : ''}${e.mode === 'go' ? ' · goroutine (go)' : e.mode === 'defer' ? ' · ' + t('deferred (defer)') : ''}`;
      p.appendChild(title);
      svg.appendChild(p);
    }
    applyHighlight();
  }

  const baseMarker = (k) => (k === 'call' ? 'm-call' : k === 'extends' || k === 'implements' ? 'm-ext' : 'm-uses');
  const edgeVerb = (k) => ({ call: t('calls'), uses: t('uses'), extends: t('extends'), implements: t('implements') })[k] || k;

  function edgePath(a, b, self, isCross, sy) {
    const sx = a.x + a.w;
    if (self) return `M ${sx} ${sy} C ${sx + 50} ${sy}, ${sx + 50} ${a.y + HEAD_Y}, ${sx} ${a.y + HEAD_Y}`;
    const tx = b.x;
    const ty = b.y + HEAD_Y;
    if (isCross && Math.abs(a.x - b.x) < 40) {
      const lx = Math.min(a.x, b.x) - 40;
      return `M ${a.x} ${sy} C ${lx} ${sy}, ${lx} ${ty}, ${b.x} ${ty}`;
    }
    if (tx > sx + 20) {
      const dx = Math.max(40, (tx - sx) * 0.5);
      return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`;
    }
    // misma columna o hacia atrás: rodear por la derecha y entrar por el borde derecho del destino
    if (Math.abs(a.x - b.x) < 40) {
      const ex = b.x + b.w;
      const ox = Math.max(sx, ex) + 60;
      return `M ${sx} ${sy} C ${ox} ${sy}, ${ox} ${ty}, ${ex} ${ty}`;
    }
    const by = Math.max(a.y + a.h, b.y + b.h) + 30;
    return `M ${sx} ${sy} C ${sx + 90} ${sy}, ${sx + 90} ${by}, ${(sx + tx) / 2} ${by} S ${tx - 90} ${ty}, ${tx} ${ty}`;
  }

  let edgeFrame = 0;
  function redrawEdgesSoon() {
    if (edgeFrame) return;
    edgeFrame = requestAnimationFrame(() => {
      edgeFrame = 0;
      drawEdges();
    });
  }
  // el código de una tarjeta hace scroll vertical: la flecha sigue a su línea
  world.addEventListener('scroll', () => redrawEdgesSoon(), true);

  // ---------------------------------------------------------------- selección / resaltado
  function related(id) {
    const r = { callees: new Set(), callers: new Set(), deps: new Set(), users: new Set(), members: new Set() };
    const n = nodeById.get(id);
    if (!n) return r;
    if (ui.chain) {
      const walk = (start, map, key, set) => {
        const st = [start];
        while (st.length) {
          const v = st.pop();
          for (const e of map.get(v) || []) {
            if (e.kind !== 'call') continue;
            const w = e[key];
            if (!set.has(w) && w !== id) {
              set.add(w);
              st.push(w);
            }
          }
        }
      };
      walk(id, out, 'to', r.callees);
      walk(id, inc, 'from', r.callers);
    }
    for (const e of out.get(id) || []) {
      if (e.kind === 'call') e.to !== id && r.callees.add(e.to);
      else if (e.kind === 'member') r.members.add(e.to);
      else r.deps.add(e.to);
    }
    for (const e of inc.get(id) || []) {
      if (e.kind === 'call') e.from !== id && r.callers.add(e.from);
      else if (e.kind === 'member') r.members.add(e.from);
      else r.users.add(e.from);
    }
    return r;
  }

  function applyHighlight() {
    const id = ui.selected && nodeById.has(ui.selected) ? ui.selected : null;
    const r = id ? related(id) : null;
    for (const [nid, el] of cardEls) {
      el.classList.remove('sel', 'rel-callee', 'rel-caller', 'rel-dep', 'rel-user', 'dim');
      el.querySelectorAll('.ln.hot-out, .ln.hot-in').forEach((x) => x.classList.remove('hot-out', 'hot-in'));
      if (!r) continue;
      if (nid === id) el.classList.add('sel');
      else if (r.callees.has(nid)) el.classList.add('rel-callee');
      else if (r.callers.has(nid)) el.classList.add('rel-caller');
      else if (r.deps.has(nid) || r.members.has(nid)) el.classList.add('rel-dep');
      else if (r.users.has(nid)) el.classList.add('rel-user');
      else el.classList.add('dim');
    }
    if (id) {
      // líneas de la selección que llaman (verde) y líneas de los llamadores que la invocan (naranja)
      const hot = (nid, line, cls) => {
        const n = nodeById.get(nid);
        const row = cardEls.get(nid)?.querySelector(`.ln[data-l="${line - n.line}"]`);
        if (row) row.classList.add(cls);
      };
      for (const e of out.get(id) || []) if (e.kind !== 'member' && typeof e.line === 'number') hot(id, e.line, 'hot-out');
      for (const e of inc.get(id) || []) if (e.kind !== 'member' && typeof e.line === 'number') hot(e.from, e.line, 'hot-in');
    }
    const inChain = (a, b) =>
      r && (((a === id || r.callers.has(a)) && (b === id || r.callees.has(b))) || (r.callers.has(a) && r.callers.has(b)) || (r.callees.has(a) && r.callees.has(b)));
    svg.querySelectorAll('path.edge').forEach((p) => {
      const el = /** @type {SVGPathElement} */ (/** @type {unknown} */ (p));
      el.classList.remove('hl-out', 'hl-in', 'hl-dep', 'dim');
      const { from, to, kind, base } = el.dataset;
      let marker = base;
      if (r) {
        if (kind === 'call' && (from === id || (ui.chain && r.callees.has(from) && r.callees.has(to)))) {
          el.classList.add('hl-out');
          marker = 'm-out';
        } else if (kind === 'call' && (to === id || (ui.chain && r.callers.has(to) && r.callers.has(from)))) {
          el.classList.add('hl-in');
          marker = 'm-in';
        } else if (kind !== 'call' && (from === id || to === id)) {
          el.classList.add('hl-dep');
          marker = 'm-dep';
        } else if (!(ui.chain && kind === 'call' && inChain(from, to))) el.classList.add('dim');
      }
      el.setAttribute('marker-end', `url(#${marker})`);
      if (r && !el.classList.contains('dim')) el.parentNode && el.parentNode.appendChild(el);
    });
    miniInner.querySelectorAll('i').forEach((m) => {
      const mid = /** @type {HTMLElement} */ (m).dataset.id;
      m.className = !r ? '' : mid === id ? 'sel' : r.callees.has(mid) ? 'out' : r.callers.has(mid) ? 'in' : '';
    });
    renderDetails();
  }

  function select(id, opts = {}) {
    ui.selected = id;
    applyHighlight();
    persist();
    const n = id ? nodeById.get(id) : null;
    vscode.postMessage({ type: 'selection', id, file: n?.file, line: n?.line });
    if (n) {
      const r = related(id);
      liveEl.textContent = isFlow(n)
        ? t('{0}, calls {1}, called by {2}', n.label, r.callees.size, r.callers.size)
        : t('{0}, used by {1}', n.label, r.users.size);
    }
    if (id && opts.center) centerOn(id, true);
    else if (id && opts.reveal) revealIfOffscreen(id);
  }

  // ---------------------------------------------------------------- panel de detalles
  function sectionHtml(key, title, body, count) {
    const closed = ui.sections[key] === false;
    return `<div class="sec ${closed ? 'closed' : ''}" data-sec="${key}">
      <button class="sec-h" aria-expanded="${!closed}">${svgIcon(ICONS.chevron, 16, 1.3)}<span class="t">${esc(title)}</span>${count != null ? `<span class="badge">${count}</span>` : ''}</button>
      <div class="sec-b">${body}</div></div>`;
  }
  const listHtml = (items, empty) =>
    items.length ? `<ul>${items.join('')}</ul>` : `<div class="empty">${esc(empty)}</div>`;

  function itemHtml(n, extra = '') {
    if (!n) return '';
    return `<li data-goto="${esc(n.id)}" title="${esc(n.file)}:${n.line + 1}" style="--c: var(--k-${n.kind})"><span class="sw"></span><span class="l">${esc(n.label)}</span><span class="x">${esc(extra)}</span></li>`;
  }

  function renderDetails() {
    details.classList.toggle('hidden', !ui.details);
    setPressed(detailsBtn, ui.details);
    if (!ui.details) return;
    const n = ui.selected ? nodeById.get(ui.selected) : null;
    let html = `<div class="d-head">${t('Details')}</div>`;
    if (!n) {
      const flows = graph.nodes.filter(isFlow).length;
      const datas = graph.nodes.length - flows;
      const entries = graph.nodes.filter((x) => isFlow(x) && !callsIn(x.id).length && callsOut(x.id).length).sort(byFileLine);
      html += `<div class="d-hint">
          <p>${t('Select a block to see what it calls, who calls it and which types it uses.')}</p>
          ${t('{0} functions/methods', `<b>${flows}</b>`)} · ${t('{0} data structures', `<b>${datas}</b>`)}${graph.files.length > 1 ? ' · ' + t('{0} files', `<b>${graph.files.length}</b>`) : ''}
        </div>`;
      html += sectionHtml('entries', t('Entry points'), listHtml(entries.map((x) => itemHtml(x, stepOf.has(x.id) ? t('step {0}', stepOf.get(x.id)) : '')), t('No entry points detected')), entries.length);
      html += sectionHtml(
        'keys',
        t('Shortcuts'),
        `<div class="d-hint"><div class="keys">
          <kbd>${t('Click')}</kbd><span>${t('Select and highlight relationships')}</span>
          <kbd>${t('Drag')}</kbd><span>${t('Move the canvas (also over the cards)')}</span>
          <kbd>← →</kbd><span>${t('Walk in execution order')}</span>
          <kbd>Alt+← →</kbd><span>${t('Go to the caller / the first callee')}</span>
          <kbd>${t('Double-click')}</kbd><span>${t('Open the code to the side')}</span>
          <kbd>F12</kbd><span>${t('Go to the definition in the text')}</span>
          <kbd>Ctrl+F</kbd><span>${t('Find block')}</span>
          <kbd>${t('Ctrl+wheel')}</kbd><span>Zoom · <kbd>F</kbd> ${t('fit')}</span>
          <kbd>C</kbd><span>${t('Collapse / expand all')}</span>
          <kbd>Esc</kbd><span>${t('Clear selection')}</span>
        </div></div>`,
        null,
      );
      details.innerHTML = html;
      bindDetailItems();
      return;
    }
    const r = related(n.id);
    const directOut = new Set(callsOut(n.id).map((e) => e.to));
    const directIn = new Set(callsIn(n.id).map((e) => e.from));
    const owner = n.parent ? nodeById.get(n.parent) : null;
    const lineOf = (from, to) => {
      const e = (out.get(from) || []).find((x) => x.to === to && x.kind !== 'member');
      return e && typeof e.line === 'number' ? t('line {0}', e.line + 1) + (e.count > 1 ? ' ×' + e.count : '') : '';
    };
    const step = stepOf.get(n.id);
    html += `<div class="d-body" style="--c: var(--k-${n.kind})">
        <div class="d-kind"><span class="sw"></span>${KIND_LABEL[n.kind] || n.kind}${n.isAsync ? ' · async' : ''}<a data-act="open-sel" title="${esc(n.file)}">${esc(shortPath(n.file))}:${n.line + 1}</a></div>
        <h2>${esc(n.label)}</h2>
        <div class="d-sig">${esc(n.signature || n.label)}</div>
        <div class="d-row">
          <button class="btn primary" data-act="open-sel">${t('Open in the editor')}</button>
          <button class="btn" data-act="center-sel">${t('Center')}</button>
        </div>
        ${
          step
            ? `<div class="d-walk"><span class="lbl">${t('Walkthrough')}</span><span>${t('step {0} of {1}', step, steps.length)}</span><span class="grow"></span>
               <button class="tb icon" data-act="step-prev" title="${t('Previous step')} (←)" aria-label="${t('Previous step')}">${svgIcon(ICONS.prev, 14, 1.5)}</button>
               <button class="tb icon" data-act="step-next" title="${t('Next step')} (→)" aria-label="${t('Next step')}">${svgIcon(ICONS.next, 14, 1.5)}</button></div>`
            : ''
        }
      </div>`;
    if (isFlow(n)) {
      if (step) {
        const path = [];
        for (let p = n.id; p; p = pathParent.get(p)) path.unshift(p);
        const crumbs = `<div class="crumbs">${path
          .map((id, i) => {
            const x = nodeById.get(id);
            return `<button data-goto="${esc(id)}" class="${id === n.id ? 'cur' : ''}"><span class="x">${i + 1}</span>${esc(x.label)}</button>`;
          })
          .join('')}</div>`;
        html += sectionHtml('path', t('Path from the entry point'), crumbs, path.length);
      }
      if (owner) html += sectionHtml('owner', t('Belongs to'), listHtml([itemHtml(owner)], ''), null);
      const outs = [...r.callees].map((x) => itemHtml(nodeById.get(x), directOut.has(x) ? lineOf(n.id, x) : t('indirect')));
      const ins = [...r.callers].map((x) => itemHtml(nodeById.get(x), directIn.has(x) ? lineOf(x, n.id) : t('indirect')));
      html += sectionHtml('out', ui.chain ? t('Calls (chain)') : t('Calls'), listHtml(outs, t('Does not call other blocks')), outs.length);
      html += sectionHtml('in', ui.chain ? t('Called by (chain)') : t('Called by'), listHtml(ins, t('Entry point: nobody calls it')), ins.length);
      const deps = [...r.deps].map((x) => itemHtml(nodeById.get(x), lineOf(n.id, x)));
      html += sectionHtml('deps', t('Types it uses'), listHtml(deps, t('Uses no project types')), deps.length);
    } else {
      const members = [...r.members].filter((x) => nodeById.get(x)?.parent === n.id).map((x) => itemHtml(nodeById.get(x)));
      if (members.length) html += sectionHtml('members', t('Members'), listHtml(members, ''), members.length);
      const deps = [...r.deps].map((x) => itemHtml(nodeById.get(x), lineOf(n.id, x)));
      html += sectionHtml('deps', t('Uses / extends'), listHtml(deps, t('Does not depend on other types')), deps.length);
    }
    const users = [...r.users].map((x) => itemHtml(nodeById.get(x), lineOf(x, n.id)));
    html += sectionHtml('users', t('Where it is used'), listHtml(users, t('No block uses it')), users.length);
    details.innerHTML = html;
    bindDetailItems();
  }

  function bindDetailItems() {
    details.querySelectorAll('[data-goto]').forEach((li) =>
      li.addEventListener('click', () => {
        const id = /** @type {HTMLElement} */ (li).dataset.goto;
        if (id && !pos.has(id)) revealHidden(id);
        select(id, { center: true });
      }),
    );
    details.querySelectorAll('.sec-h').forEach((b) =>
      b.addEventListener('click', () => {
        const sec = /** @type {HTMLElement} */ (b.parentElement);
        const key = sec.dataset.sec;
        const closed = !sec.classList.contains('closed');
        sec.classList.toggle('closed', closed);
        b.setAttribute('aria-expanded', String(!closed));
        ui.sections[key] = !closed;
        persist();
      }),
    );
    details.querySelectorAll('[data-act="open-sel"]').forEach((b) => b.addEventListener('click', () => openNode(ui.selected)));
    details.querySelector('[data-act="center-sel"]')?.addEventListener('click', () => centerOn(ui.selected, true));
    details.querySelector('[data-act="step-prev"]')?.addEventListener('click', () => walk(-1));
    details.querySelector('[data-act="step-next"]')?.addEventListener('click', () => walk(1));
  }

  function revealHidden(id) {
    const n = nodeById.get(id);
    if (!n) return;
    let changed = false;
    if (ui.hiddenFiles.delete(n.file)) changed = true;
    if (ui.hiddenKinds.delete(n.kind)) changed = true;
    if (changed) {
      renderFilters();
      layout();
    }
  }

  function openNode(id) {
    const n = id && nodeById.get(id);
    if (n) vscode.postMessage({ type: 'reveal', file: n.file, line: n.line, endLine: n.endLine });
  }

  // ---------------------------------------------------------------- recorrido
  function walk(dir) {
    if (!steps.length) return;
    const i = stepOf.get(ui.selected);
    const next = i ? steps[(i - 1 + dir + steps.length) % steps.length] : steps[0];
    if (!pos.has(next)) revealHidden(next);
    select(next, { center: true });
  }
  function hop(dir) {
    const id = ui.selected;
    if (!id) return walk(1);
    const list = dir > 0 ? callsOut(id).map((e) => e.to) : callsIn(id).map((e) => e.from);
    if (!list.length) return;
    if (!pos.has(list[0])) revealHidden(list[0]);
    select(list[0], { center: true });
  }

  // ---------------------------------------------------------------- pan / zoom
  function applyTransform() {
    world.style.transform = `translate(${ui.px}px, ${ui.py}px) scale(${ui.zoom})`;
    zoomLabel.textContent = Math.round(ui.zoom * 100) + '%';
    updateMiniView();
  }
  let persistTimer = 0;
  function persistSoon() {
    clearTimeout(persistTimer);
    persistTimer = /** @type {any} */ (setTimeout(persist, 250));
  }

  function zoomAt(factor, cx, cy) {
    const z = Math.min(2.5, Math.max(0.08, ui.zoom * factor));
    const k = z / ui.zoom;
    ui.px = cx - (cx - ui.px) * k;
    ui.py = cy - (cy - ui.py) * k;
    ui.zoom = z;
    applyTransform();
    persistSoon();
  }

  function bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pos.values()) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x + p.w);
      y1 = Math.max(y1, p.y + p.h);
    }
    if (!pos.size) return null;
    return { x0: Math.min(x0, 0), y0: Math.min(y0, 0), x1, y1 };
  }

  function fit() {
    const b = bounds();
    if (!b) return;
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    const z = Math.min(1, Math.max(0.08, Math.min((vw - 60) / (b.x1 - b.x0), (vh - 60) / (b.y1 - b.y0))));
    ui.zoom = z;
    ui.px = (vw - (b.x1 - b.x0) * z) / 2 - b.x0 * z;
    ui.py = 30 - b.y0 * z;
    applyTransform();
    persist();
  }

  function animateTo(px, py) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    ui.px = px;
    ui.py = py;
    if (!reduce) world.style.transition = 'transform 0.2s ease';
    applyTransform();
    setTimeout(() => (world.style.transition = ''), 210);
    persistSoon();
  }

  function centerOn(id, flash) {
    const p = pos.get(id);
    if (!p) return;
    if (ui.zoom < 0.55) ui.zoom = 0.8;
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    animateTo(vw / 2 - (p.x + p.w / 2) * ui.zoom, vh / 2 - (p.y + Math.min(p.h, vh / ui.zoom - 40) / 2) * ui.zoom);
    if (flash) {
      const el = cardEls.get(id);
      if (el) {
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }
    }
  }

  /** Solo mueve el lienzo si el bloque queda fuera de la vista. */
  function revealIfOffscreen(id) {
    const p = pos.get(id);
    if (!p) return;
    const x0 = p.x * ui.zoom + ui.px;
    const y0 = p.y * ui.zoom + ui.py;
    const x1 = x0 + p.w * ui.zoom;
    const y1 = y0 + Math.min(p.h, 200) * ui.zoom;
    if (x0 >= 0 && y0 >= 0 && x1 <= viewport.clientWidth && y1 <= viewport.clientHeight) return;
    centerOn(id, false);
  }

  function hideHint() {
    if (ui.hintSeen) return;
    ui.hintSeen = true;
    navHint.classList.add('gone');
    persistSoon();
  }

  viewport.addEventListener(
    'wheel',
    (ev) => {
      const target = /** @type {HTMLElement} */ (ev.target);
      if (target.closest('#find, #minimap')) return;
      const rect = viewport.getBoundingClientRect();
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        zoomAt(Math.exp(-ev.deltaY * 0.0015), ev.clientX - rect.left, ev.clientY - rect.top);
        return;
      }
      // dejar que el código de una tarjeta haga scroll vertical si puede
      const pre = target.closest && target.closest('.card-code');
      if (pre && pre.scrollHeight > pre.clientHeight && !ev.shiftKey) {
        const atTop = pre.scrollTop <= 0 && ev.deltaY < 0;
        const atBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 1 && ev.deltaY > 0;
        if (!atTop && !atBottom) return;
      }
      ev.preventDefault();
      const dx = ev.shiftKey ? ev.deltaY : ev.deltaX;
      const dy = ev.shiftKey ? 0 : ev.deltaY;
      ui.px -= dx;
      ui.py -= dy;
      applyTransform();
      persistSoon();
    },
    { passive: false },
  );

  // Arrastrar mueve el lienzo desde cualquier punto, también sobre las tarjetas.
  // Un arrastre de más de 4 px no cuenta como clic.
  let drag = null;
  let suppressClick = false;
  viewport.addEventListener('pointerdown', (ev) => {
    const t = /** @type {HTMLElement} */ (ev.target);
    if (ev.button !== 0 && ev.button !== 1) return;
    if (t.closest('button, input, a, .t-ref, #find, #minimap, .file')) return;
    const pre = /** @type {HTMLElement|null} */ (t.closest('.card-code'));
    if (pre && ev.offsetX > pre.clientWidth) return; // barra de scroll del código
    if (ev.button === 1) ev.preventDefault();
    drag = { x: ev.clientX, y: ev.clientY, px: ui.px, py: ui.py, moved: false, onCard: !!t.closest('.card'), id: ev.pointerId };
  });
  viewport.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    const dy = ev.clientY - drag.y;
    if (!drag.moved) {
      if (Math.abs(dx) + Math.abs(dy) <= 4) return;
      drag.moved = true;
      viewport.setPointerCapture(drag.id);
      viewport.classList.add('panning');
      hideHint();
    }
    ui.px = drag.px + dx;
    ui.py = drag.py + dy;
    applyTransform();
  });
  const endDrag = (ev) => {
    if (!drag) return;
    if (drag.moved) {
      try {
        viewport.releasePointerCapture(drag.id);
      } catch {}
      viewport.classList.remove('panning');
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 0);
      persist();
    } else if (!drag.onCard && ev.type === 'pointerup' && ev.button === 0) select(null);
    drag = null;
  };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);

  // ---------------------------------------------------------------- minimapa
  let mini = { s: 1, ox: 0, oy: 0, b: null };
  function renderMinimap() {
    const b = bounds();
    miniEl.classList.toggle('hidden', !b);
    if (!b) return;
    const W = miniEl.clientWidth - 12;
    const H = miniEl.clientHeight - 12;
    const s = Math.min(W / (b.x1 - b.x0), H / (b.y1 - b.y0));
    mini = { s, ox: 6 - b.x0 * s, oy: 6 - b.y0 * s, b };
    let html = '';
    for (const [id, p] of pos) {
      const n = nodeById.get(id);
      html += `<i data-id="${esc(id)}" title="${esc(n.label)}" style="--c: var(--k-${n.kind}); left:${(p.x * s + mini.ox).toFixed(1)}px; top:${(p.y * s + mini.oy).toFixed(1)}px; width:${Math.max(3, p.w * s).toFixed(1)}px; height:${Math.max(3, p.h * s).toFixed(1)}px"></i>`;
    }
    miniInner.innerHTML = html;
    updateMiniView();
  }
  function updateMiniView() {
    if (!mini.b) return;
    const x = (-ui.px / ui.zoom) * mini.s + mini.ox;
    const y = (-ui.py / ui.zoom) * mini.s + mini.oy;
    const w = (viewport.clientWidth / ui.zoom) * mini.s;
    const h = (viewport.clientHeight / ui.zoom) * mini.s;
    const W = miniEl.clientWidth;
    const H = miniEl.clientHeight;
    const cx = Math.max(0, x);
    const cy = Math.max(0, y);
    miniView.style.left = cx + 'px';
    miniView.style.top = cy + 'px';
    miniView.style.width = Math.max(4, Math.min(W, x + w) - cx) + 'px';
    miniView.style.height = Math.max(4, Math.min(H, y + h) - cy) + 'px';
  }
  let miniDrag = false;
  const miniGo = (ev, animate) => {
    const r = miniEl.getBoundingClientRect();
    const wx = (ev.clientX - r.left - mini.ox) / mini.s;
    const wy = (ev.clientY - r.top - mini.oy) / mini.s;
    const px = viewport.clientWidth / 2 - wx * ui.zoom;
    const py = viewport.clientHeight / 2 - wy * ui.zoom;
    if (animate) animateTo(px, py);
    else {
      ui.px = px;
      ui.py = py;
      applyTransform();
    }
  };
  miniEl.addEventListener('pointerdown', (ev) => {
    miniDrag = true;
    miniEl.setPointerCapture(ev.pointerId);
    miniGo(ev, true);
  });
  miniEl.addEventListener('pointermove', (ev) => miniDrag && miniGo(ev, false));
  miniEl.addEventListener('pointerup', () => {
    miniDrag = false;
    persist();
  });

  // ---------------------------------------------------------------- eventos de tarjetas
  world.addEventListener('click', (ev) => {
    if (suppressClick) return;
    const t = /** @type {HTMLElement} */ (ev.target);
    const card = /** @type {HTMLElement|null} */ (t.closest('.card'));
    if (!card) return;
    const id = card.dataset.id;
    const ref = /** @type {HTMLElement|null} */ (t.closest('.t-ref'));
    if (ref) {
      const target = ref.dataset.ref;
      if (target && !pos.has(target)) revealHidden(target);
      select(target, { center: true });
      return;
    }
    const act = /** @type {HTMLElement|null} */ (t.closest('[data-act]'));
    if (act?.dataset.act === 'collapse') {
      toggleCollapse(id);
      return;
    }
    if (act?.dataset.act === 'open') {
      openNode(id);
      return;
    }
    select(ui.selected === id ? null : id);
  });
  world.addEventListener('dblclick', (ev) => {
    const t = /** @type {HTMLElement} */ (ev.target);
    if (t.closest('.tool') || t.closest('.t-ref')) return;
    const card = /** @type {HTMLElement|null} */ (t.closest('.card'));
    if (card) openNode(card.dataset.id);
  });

  function toggleCollapse(id) {
    const el = cardEls.get(id);
    if (!el) return;
    if (ui.collapsed.has(id)) ui.collapsed.delete(id);
    else ui.collapsed.add(id);
    el.classList.toggle('collapsed', ui.collapsed.has(id));
    updateCollapseLabel();
    layout();
    persist();
  }

  function setAllCollapsed(c) {
    ui.collapsed = c ? new Set(graph.nodes.map((n) => n.id)) : new Set();
    for (const el of cardEls.values()) el.classList.toggle('collapsed', c);
    updateCollapseLabel();
    layout();
    persist();
  }
  const mostlyCollapsed = () => ui.collapsed.size >= Math.max(1, graph.nodes.length / 2);
  function updateCollapseLabel() {
    collapseLabel.textContent = mostlyCollapsed() ? t('Expand all') : t('Collapse all');
  }

  // ---------------------------------------------------------------- búsqueda
  let matches = [];
  function openFind() {
    findEl.classList.remove('hidden');
    searchInput.focus();
    searchInput.select();
  }
  function closeFind() {
    findEl.classList.add('hidden');
    searchInput.value = '';
    runSearch();
    viewport.focus();
  }
  function runSearch() {
    const q = searchInput.value.trim().toLowerCase();
    ui.search = q;
    matches = [];
    document.body.classList.toggle('searching', !!q);
    for (const [id, el] of cardEls) {
      el.classList.remove('match', 'match-current');
      el.querySelectorAll('.ln.qhit').forEach((x) => x.classList.remove('qhit'));
      if (!q || el.classList.contains('hidden')) continue;
      const n = nodeById.get(id);
      // nombre, contenedor, firma (`OrderService::processOrder(…)`), archivo y tipo de bloque
      const parent = n.parent ? nodeById.get(n.parent)?.label || '' : '';
      const hay = (n.label + ' ' + parent + ' ' + (n.signature || '') + ' ' + baseName(n.file) + ' ' + (KIND_LABEL[n.kind] || '')).toLowerCase();
      let hit = hay.includes(q);
      if (ui.inCode) {
        el.querySelectorAll('.ln').forEach((row) => {
          if ((row.querySelector('.tx')?.textContent || '').toLowerCase().includes(q)) {
            row.classList.add('qhit');
            hit = true;
          }
        });
      }
      if (hit) {
        el.classList.add('match');
        matches.push(id);
      }
    }
    matches.sort((a, b) => pos.get(a).x - pos.get(b).x || pos.get(a).y - pos.get(b).y);
    ui.matchIdx = -1;
    updateCount();
  }
  function updateCount() {
    const q = ui.search;
    searchCount.classList.toggle('none', !!q && !matches.length);
    searchCount.textContent = !q
      ? t('No search')
      : !matches.length
        ? t('No results')
        : ui.matchIdx >= 0
          ? t('{0} of {1}', ui.matchIdx + 1, matches.length)
          : matches.length > 1
            ? t('{0} results', matches.length)
            : t('1 result');
  }
  function nextMatch(dir = 1) {
    if (!matches.length) return;
    if (ui.matchIdx >= 0) cardEls.get(matches[ui.matchIdx])?.classList.remove('match-current');
    ui.matchIdx = (ui.matchIdx + dir + matches.length) % matches.length;
    const id = matches[ui.matchIdx];
    cardEls.get(id)?.classList.add('match-current');
    updateCount();
    centerOn(id, true);
  }
  searchInput.addEventListener('input', runSearch);
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      if (ev.altKey && matches.length) select(matches[Math.max(0, ui.matchIdx)], { center: true });
      else nextMatch(ev.shiftKey ? -1 : 1);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      closeFind();
    } else if (ev.altKey && (ev.key === 'b' || ev.key === 'B')) {
      ev.preventDefault();
      toggleInCode();
    }
  });
  function toggleInCode() {
    ui.inCode = !ui.inCode;
    setPressed(inCodeBtn, ui.inCode);
    runSearch();
    persist();
  }
  inCodeBtn.addEventListener('click', toggleInCode);
  $('#prevMatch').addEventListener('click', () => nextMatch(-1));
  $('#nextMatch').addEventListener('click', () => nextMatch(1));
  $('#closeFind').addEventListener('click', closeFind);
  $('#findBtn').addEventListener('click', () => (findEl.classList.contains('hidden') ? openFind() : closeFind()));

  // ---------------------------------------------------------------- filtros
  function renderFilters() {
    const kinds = KIND_ORDER.filter((k) => graph.nodes.some((n) => n.kind === k));
    legend.innerHTML = kinds
      .map((k) => {
        const c = graph.nodes.filter((n) => n.kind === k).length;
        const onK = !ui.hiddenKinds.has(k);
        return `<button class="chip" data-kind="${k}" aria-pressed="${onK}" title="${t('Show or hide: {0}', KIND_PLURAL[k])}" style="--c: var(--k-${k})"><span class="sw"></span>${KIND_PLURAL[k]}<span class="n">${c}</span></button>`;
      })
      .join('');
    legend.querySelectorAll('.chip').forEach((ch) =>
      ch.addEventListener('click', () => {
        const k = /** @type {HTMLElement} */ (ch).dataset.kind;
        if (ui.hiddenKinds.has(k)) ui.hiddenKinds.delete(k);
        else ui.hiddenKinds.add(k);
        renderFilters();
        layout();
        runSearch();
        persist();
      }),
    );

    const files = graph.files.filter((f) => graph.nodes.some((n) => n.file === f));
    const hiddenCount = files.filter((f) => ui.hiddenFiles.has(f)).length;
    filesLabel.textContent = hiddenCount ? t('Files {0}/{1}', files.length - hiddenCount, files.length) : t('Files ({0})', files.length);
    filesBtn.classList.toggle('toggle', hiddenCount > 0);
    setPressed(filesBtn, hiddenCount > 0);
    filesBtn.parentElement.classList.toggle('hidden', files.length <= 1);
    const common = commonPrefix(files);
    filesPop.innerHTML =
      `<div class="actions"><button class="btn" data-all="1">${t('All')}</button><button class="btn" data-all="0">${t('None')}</button></div>` +
      files
        .map((f) => {
          const n = graph.nodes.filter((x) => x.file === f).length;
          return `<label title="${esc(f)}"><input type="checkbox" data-file="${esc(f)}" ${ui.hiddenFiles.has(f) ? '' : 'checked'}/> ${esc(f.slice(common.length) || baseName(f))}<span class="n">${n}</span></label>`;
        })
        .join('');
    filesPop.querySelectorAll('input[data-file]').forEach((cb) =>
      cb.addEventListener('change', () => {
        const input = /** @type {HTMLInputElement} */ (cb);
        const f = input.dataset.file;
        if (input.checked) ui.hiddenFiles.delete(f);
        else ui.hiddenFiles.add(f);
        afterFileFilter();
      }),
    );
    filesPop.querySelectorAll('[data-all]').forEach((b) =>
      b.addEventListener('click', () => {
        ui.hiddenFiles = /** @type {HTMLElement} */ (b).dataset.all === '1' ? new Set() : new Set(files);
        renderFilters();
        filesPop.classList.remove('hidden');
        afterFileFilter();
      }),
    );
  }
  function afterFileFilter() {
    const files = graph.files.filter((f) => graph.nodes.some((n) => n.file === f));
    const hiddenCount = files.filter((f) => ui.hiddenFiles.has(f)).length;
    filesLabel.textContent = hiddenCount ? t('Files {0}/{1}', files.length - hiddenCount, files.length) : t('Files ({0})', files.length);
    filesBtn.classList.toggle('toggle', hiddenCount > 0);
    setPressed(filesBtn, hiddenCount > 0);
    layout();
    runSearch();
    persist();
  }
  function commonPrefix(files) {
    if (files.length < 2) return '';
    let p = files[0].replace(/\\/g, '/');
    for (const f of files) {
      const g = f.replace(/\\/g, '/');
      while (!g.startsWith(p)) p = p.slice(0, p.lastIndexOf('/', p.length - 2) + 1);
    }
    return p;
  }

  filesBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    filesPop.classList.toggle('hidden');
  });
  document.addEventListener('click', (ev) => {
    const t = /** @type {HTMLElement} */ (ev.target);
    if (!t.closest('#filesPop') && !t.closest('#filesBtn')) filesPop.classList.add('hidden');
  });

  // ---------------------------------------------------------------- barra de herramientas
  const on = (sel, fn) => $(sel)?.addEventListener('click', fn);
  const zoomCenter = (f) => zoomAt(f, viewport.clientWidth / 2, viewport.clientHeight / 2);
  on('#zoomIn', () => zoomCenter(1.2));
  on('#zoomOut', () => zoomCenter(1 / 1.2));
  on('#zoomLabel', () => zoomCenter(1 / ui.zoom));
  on('#fitBtn', fit);
  on('#collapseBtn', () => setAllCollapsed(!mostlyCollapsed()));
  const toText = () => vscode.postMessage({ type: 'toggle', line: ui.selected ? nodeById.get(ui.selected)?.line : undefined });
  on('#toggleBtn', toText);
  on('#folderBtn', () => vscode.postMessage({ type: 'openFolder' }));
  on('#depsBtn', () => { progress(true); vscode.postMessage({ type: 'importDeps' }); });
  on('#refreshBtn', () => {
    progress(true);
    vscode.postMessage({ type: 'refresh' });
  });
  on('#pasteBtn', () => openPaste());
  const toggleCross = () => {
    ui.showCross = !showCross();
    setPressed(crossBtn, ui.showCross);
    drawEdges();
    persist();
  };
  const toggleChain = () => {
    ui.chain = !ui.chain;
    setPressed(chainBtn, ui.chain);
    applyHighlight();
    persist();
  };
  const toggleDetails = () => {
    ui.details = !ui.details;
    renderDetails();
    persist();
    requestAnimationFrame(updateMiniView);
  };
  crossBtn.addEventListener('click', toggleCross);
  chainBtn.addEventListener('click', toggleChain);
  detailsBtn.addEventListener('click', toggleDetails);

  document.addEventListener('keydown', (ev) => {
    const t = /** @type {HTMLElement} */ (ev.target);
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT';
    if ((ev.key === 'f' || ev.key === 'F') && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      openFind();
      return;
    }
    if (typing) return;
    const k = ev.key;
    if (ev.altKey && !ev.ctrlKey) {
      const lk = k.toLowerCase();
      if (k === 'ArrowRight') hop(1);
      else if (k === 'ArrowLeft') hop(-1);
      else if (lk === 'l') toggleChain();
      else if (lk === 't') toggleCross();
      else if (lk === 'd') toggleDetails();
      else if (lk === 'b') toggleInCode();
      else return;
      ev.preventDefault();
      return;
    }
    if (ev.ctrlKey || ev.metaKey) {
      if (k === 'Enter' && ui.selected) {
        ev.preventDefault();
        openNode(ui.selected);
      }
      return;
    }
    if (k === '/') {
      ev.preventDefault();
      openFind();
    } else if (k === 'Escape') {
      if (!findEl.classList.contains('hidden') && ui.search) closeFind();
      else select(null);
    } else if (k === 'ArrowRight') {
      ev.preventDefault();
      walk(1);
    } else if (k === 'ArrowLeft') {
      ev.preventDefault();
      walk(-1);
    } else if (k === 'F12' && ui.selected) {
      ev.preventDefault();
      if (meta.mode === 'file' && (!meta.mainFile || nodeById.get(ui.selected)?.file === meta.mainFile)) toText();
      else openNode(ui.selected);
    } else if (k === 'f' || k === 'F') fit();
    else if (k === '+' || k === '=') zoomCenter(1.2);
    else if (k === '-') zoomCenter(1 / 1.2);
    else if (k === '0') zoomCenter(1 / ui.zoom);
    else if (k === 'c' || k === 'C') setAllCollapsed(!mostlyCollapsed());
    else if (k === 'Enter' && ui.selected) openNode(ui.selected);
  });

  // ---------------------------------------------------------------- pegar código
  const pasteEl = $('#paste');
  const pasteText = /** @type {HTMLTextAreaElement} */ ($('#pasteText'));
  const pasteLang = /** @type {HTMLSelectElement} */ ($('#pasteLang'));
  function openPaste() {
    pasteEl.classList.remove('hidden');
    setTimeout(() => pasteText.focus(), 0);
  }
  on('#pasteCancel', () => pasteEl.classList.add('hidden'));
  on('#pasteGo', () => {
    if (!pasteText.value.trim()) return;
    progress(true);
    vscode.postMessage({ type: 'analyzePaste', code: pasteText.value, language: pasteLang.value });
    pasteEl.classList.add('hidden');
  });
  pasteText.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) $('#pasteGo').click();
    else if (ev.key === 'Escape') pasteEl.classList.add('hidden');
    else if (ev.key === 'Tab') {
      ev.preventDefault();
      const s = pasteText.selectionStart;
      pasteText.setRangeText('  ', s, pasteText.selectionEnd, 'end');
    }
  });

  // ---------------------------------------------------------------- mensajes de la extensión
  function rebuild() {
    indexGraph();
    renderCards();
    renderFilters();
    updateCollapseLabel();
    layout();
    runSearch();
  }

  function setGraph(g, m) {
    progress(false);
    graph = g;
    meta = { ...meta, ...m, config: { ...meta.config, ...(m && m.config) } };
    // colores de sintaxis del tema activo (si no se pudieron leer, queda la paleta Dark+/Light+)
    for (const k of ['kw', 'ctrl', 'str', 'com', 'num', 'type', 'fn', 'var']) {
      const c = meta.config.tokenColors && meta.config.tokenColors[k];
      if (c) document.documentElement.style.setProperty('--t-' + k, c);
      else document.documentElement.style.removeProperty('--t-' + k);
    }
    titleEl.textContent = meta.title || '';
    titleEl.title = meta.title || '';
    {
      // modo de análisis: exacto (compilador / extensión del lenguaje), mixto o aproximado (heurístico)
      const badge = $('#modeBadge');
      const heur = graph.nodes.some((n) => n.language !== 'typescript' && n.language !== 'javascript');
      const calls = graph.edges.filter((e) => e.kind === 'call');
      const exact = calls.filter((e) => e.exact).length;
      const mode = !heur ? 'exact' : exact === 0 ? 'approx' : exact === calls.length ? 'exact' : 'mixed';
      badge.textContent = mode === 'exact' ? t('exact') : mode === 'mixed' ? t('mixed') : t('approximate');
      badge.className = 'mode-badge' + (mode === 'exact' ? ' exact' : '') + (graph.nodes.length ? '' : ' hidden');
      badge.title =
        mode === 'exact'
          ? t('Calls resolved by the compiler or by the language extension')
          : mode === 'mixed'
            ? t('{0} of {1} calls resolved by the language extension; the rest, by the heuristic analyzer', exact, calls.length)
            : t('Calls inferred by the heuristic analyzer (install the language extension to resolve them exactly)');
    }
    document.body.dataset.mode = meta.mode;
    $('#toggleBtn').classList.toggle('hidden', meta.mode !== 'file');
    $('#folderBtn').classList.toggle('hidden', meta.mode !== 'file');
    $('#depsBtn').classList.toggle('hidden', !(meta.mode === 'file' && meta.canImportDeps));
    $('#depsBtn').setAttribute('aria-pressed', String(!!meta.withDeps));
    $('#depsLabel').textContent = meta.withDeps ? t('Remove dependencies') + (meta.depsCount ? ' (' + meta.depsCount + ')' : '') : t('Import dependencies');
    $('#depsBtn').title = meta.withDeps ? t('Show only this file again') : t('Bring in what this file uses from the files it imports');
    $('#pasteBtn').classList.toggle('hidden', meta.mode !== 'paste');
    setPressed(crossBtn, showCross());
    setPressed(chainBtn, ui.chain);
    setPressed(inCodeBtn, ui.inCode);
    for (const f of [...ui.hiddenFiles]) if (!graph.files.includes(f)) ui.hiddenFiles.delete(f);
    if (graph.warnings && graph.warnings.length) {
      warnEl.classList.remove('hidden');
      warnEl.title = t('{0} warning(s):', graph.warnings.length) + '\n' + graph.warnings.join('\n');
    } else warnEl.classList.add('hidden');

    charW = measureChar();
    rebuild();
    if (!ui.hasView) {
      fit();
      ui.hasView = true;
      persist();
    } else applyTransform();
  }

  function focusLine(line) {
    let best = null;
    for (const n of graph.nodes) {
      if (n.name === '<module>') continue;
      if (line >= n.line && line <= n.endLine && (!best || n.endLine - n.line < best.endLine - best.line)) best = n;
    }
    if (best) {
      revealHidden(best.id);
      select(best.id, { center: true });
    }
  }

  /** Textos que genera el analizador (en inglés): se traducen al recibir el grafo. */
  const ANALYZER_TEXTS = [
    'Error analyzing {0}: {1}',
    'Unsupported language: {0}',
    'Error linking SQL with the code: {0}',
    'Error linking gRPC services: {0}',
    'Error linking GraphQL resolvers: {0}',
    'Error analyzing Angular templates: {0}',
    'Error analyzing server templates: {0}',
    'Error analyzing templates: {0}',
    'Could not create the TypeScript program: {0}',
    'Could not read {0}',
  ].map((tpl) => ({ tpl, re: new RegExp('^' + tpl.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\d\}/g, '([\\s\\S]*?)') + '$') }));
  function localizeAnalyzerText(s) {
    for (const { tpl, re } of ANALYZER_TEXTS) {
      const m = re.exec(s);
      if (m) return t(tpl, ...m.slice(1));
    }
    return s;
  }
  function localizeGraph(g) {
    if (!g) return g;
    for (const n of g.nodes || []) {
      if (n.signature === 'top-level code') n.signature = t('top-level code');
      if (typeof n.label === 'string' && n.label.endsWith(' (generic)')) n.label = n.label.slice(0, -10) + ' ' + t('(generic)');
    }
    if (g.warnings) g.warnings = g.warnings.map(localizeAnalyzerText);
    return g;
  }

  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'graph') {
      setGraph(localizeGraph(msg.graph), msg.meta);
      if (typeof msg.focusLine === 'number') focusLine(msg.focusLine);
    } else if (msg.type === 'focusLine') focusLine(msg.line);
    else if (msg.type === 'openPaste') openPaste();
  });

  // si la fuente del editor termina de cargar después, recalcular anchos
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => {
      const w = measureChar();
      if (graph.nodes.length && Math.abs(w - charW) > 0.05) {
        charW = w;
        rebuild();
      }
    });
  }

  window.addEventListener('resize', () => {
    applyTransform();
    renderMinimap();
  });
  if (ui.hintSeen) navHint.classList.add('gone');
  progress(true);
  applyTransform();
  vscode.postMessage({ type: 'ready' });
})();
