# HCR – Horizontal Code Reader

**English** · [Español](README.es.md)

A VS Code extension that shows your code as a **left-to-right story** instead of reading it top to bottom.
Every function, method, class, interface, type and enum becomes a block; blocks are ordered by execution flow
(entry point on the left, what it calls to the right) and arrows show who calls whom and which structure uses which.

Languages: **TypeScript**, **JavaScript**, **C#**, **Python**, **Java**, **Go**, **PHP**, **Dart**, **Kotlin**, **Swift**, **Rust**, **Ruby**, **Elixir**, **Scala**, **C / C++**,
**Objective-C**, **Lua**, **Groovy**, **R**, **VB.NET**, **F#**, **Haskell**, **Erlang**, **Perl**, **Zig**, **Julia** and **Solidity**; **Vue** (`.vue`), **Svelte** (`.svelte`) and **Astro** (`.astro`) components; **HTML** pages (`.html`); **Razor / Blazor**, **Blade**, **Jinja / Django** and **Twig** templates; **Bash** and **PowerShell** scripts; **GraphQL** and **Protobuf** schemas; and **SQL** (tables, views, procedures, functions and triggers).
The full list of file extensions is in `src/languages.json` (in the repository).

The interface is available in **English** and **Spanish** and follows VS Code's display language.

## Usage

| Action | How |
| --- | --- |
| Toggle text ⇄ story for the current file | <kbd>⇄</kbd> button in the editor title bar, `Ctrl+Alt+H` (`Cmd+Alt+H` on Mac) or *HRC: Toggle normal view / horizontal story* |
| Visualize a folder | Right-click the folder in the Explorer → *Visualize folder as a horizontal story* |
| Visualize several files | Select them in the Explorer → right-click → *Visualize selected files…* |
| Visualize the whole workspace | *HRC: Visualize the whole workspace…* |
| Paste code | *HRC: Paste code and visualize it…* (separate several files with `// file: name.ts`) |

The view can also be chosen with *Reopen Editor With…* → *Horizontal story (HRC)*.
When toggling, the story centers on the block where the cursor was and, when going back to the text, the cursor moves to the selected block.

### Inside the view

- **Click** a block: highlights what it calls (green), who calls it (orange), its types/dependencies (purple) and where it is used.
  The exact lines where each call happens are highlighted too.
- **Drag** from anywhere, even over the cards, to move the canvas. A drag does not count as a click.
- **Walkthrough**: every block carries its step number in execution order. `←` / `→` move between steps and `Alt+←` / `Alt+→` go to the caller or the first callee.
  The panel shows the path from the entry point.
- **Full chain** (`Alt+L`): on selection, highlights the whole call chain forwards and backwards.
- **Double-click**, **↗** or `Ctrl+Enter`: opens the code in an editor to the side. `F12` goes back to the text view at that line.
  Underlined names inside the code jump to their block.
- **Find** (`Ctrl+F` or `/`): a widget like the editor's. With `{ }` (`Alt+B`) it also searches inside the code. **Enter** / **Shift+Enter** step through matches.
- **Zoom**: `Ctrl`+wheel, `+` / `−` / `0`, **Fit** (`F`). The **minimap** shows the current view and jumps anywhere with a click.
- **Collapse** single blocks or all of them (`C`).
- **Files**: filter by file. The kind buttons filter by block kind.
- **Used types** (`Alt+T`): shows arrows from functions/methods to the interfaces/classes they use.

Each card is as wide as its longest line, up to `hrc.maxBlockWidth`. Lines wider than that wrap with indentation,
like the editor's word wrap, and the card shows a «wrap» mark. Colors, fonts and icons come from the active VS Code theme.

The view has two lanes: **Execution flow** (functions, methods, constructors) and
**Data structures** (classes, interfaces, types, enums, records), where the arrow goes from the user to the used type
(e.g. `Order → OrderItem → Product`).

## How it analyzes

- **TypeScript / JavaScript**: uses the official TypeScript compiler (bundled with the extension) and its *type checker*,
  so it resolves imports across files, `new Class()`, `this.field.method()` and functions passed as callbacks.
- **Vue / Svelte / Astro**: the `<script>` (or Astro's frontmatter) is analyzed as TypeScript/JavaScript, keeping the file's line numbers.
  Vue's Options API is supported too (`methods`, `computed`, `watch` and `this.method()`). The template is shown as a
  «Component · template» block with arrows to the functions it uses (events, interpolations, directives) and to child components.
- **HTML**: each page is a «▶ page.html» block with arrows to the functions called by its inline handlers
  (`onclick`, `onsubmit`…), Alpine.js (`@click`, `x-on:`, `x-data`, `x-init`…) and htmx (`hx-on:`), and to the top-level code of its
  `<script>` tags. Inline `<script>` tags are analyzed as JavaScript with the .html line numbers, and local `<script src>` files are loaded automatically
  (`/js/x.js` from the workspace root; CDN scripts are ignored). In the page view, only what the page uses from those scripts is shown.
- **Server templates**: each view is a «▶ view» block linked both ways (the method that renders it calls it, and it
  calls what it uses). They are shown in full when visualizing the project folder; opened alone, the **Import dependencies** button (or the
  «with dependencies» context menu) brings in what is needed: partials, components and includes, the controller or code that renders it, the
  `@model` / `@inject` type, the routes it uses and their actions, the models with the methods it calls, and custom filters and tags.
  - **Razor / Blazor** (`.cshtml`, `.razor`): `return View()` / `PartialView("x")` → `Views/Controller/Action.cshtml` (or `Shared`), view components
    → `Components/X/Default.cshtml`; from the view: `@Model.Method()` (the `@model` type), `@inject`, `asp-action` / `asp-controller`,
    `Url.Action`, `Html.ActionLink`, `asp-page-handler`, `<partial>`, `Html.PartialAsync`, `Component.InvokeAsync`, `<vc:x>`. In Blazor, the C# in
    `@code { }` is analyzed as the component class, with `@onclick="Method"`, expressions and child components `<Counter />`.
  - **Blade** (`.blade.php`): `view('orders.index')` → the view; `@include`, `@extends`, `@component`, `<x-component>`, `route('name')` →
    the action in `routes/*.php` (`->name()` and `Route::resource`), `action([X::class, 'm'])`, `$obj->method()` (when the name is unique).
  - **Jinja / Django** (`.jinja`, `.j2`, and `.html` with `{% … %}`) and **Twig** (`.twig`): `render()`, `render_template()`, `template_name`,
    `$this->render()` → the view; `{% extends/include/import %}`, macros (blocks of their own), `{% url 'x' %}` → `urls.py`, `url_for('x')` → the
    Flask function, `path('x')` → the Symfony route, custom filters and tags (`@register.filter`, `template_filter`, `TwigFilter`).
- **React** (and Preact, Solid, Next.js…): components are functions or classes in `.tsx` / `.jsx`; `<Child />` is drawn as a call.
- **Angular**: each component's template (inline `template:` or the `templateUrl` .html, loaded automatically) is a
  «Component · template» block with arrows to the class methods it uses (`(click)`, `[prop]`, `{{ }}`, `*ngIf`, `@if`, `@for`, `@let`…),
  to child components by selector, attribute directives and pipes' `transform` (`| name`).
- **C#**, **Java**, **Dart** and **PHP** share a heuristic analyzer for brace languages (each with its own dialect:
  `extends/implements`, Dart named constructors, PHP's `$this->`, `self::`, `parent::` and promoted properties).
  In PHP, loose code in the file appears as a «▶ file.php» block.
- **Go**: detects structs, interfaces, functions and methods with receivers; interfaces are implemented implicitly
  (a type with all of an interface's methods shows up as an implementation).
- **Bash** and **PowerShell**: functions and the calls between them (a word counts as a call only in command position).
  PowerShell classes are understood too: `[Type]::new()`, `[Type]::Method()` and `$this.Method()`. Loose script code is a «▶ file» block.
- **GraphQL**: schema types go to the data lane; operations and fragments to the flow lane, with arrows to every type they select.
- **Protobuf**: messages (nested too) and enums in the data lane; each `service` is an interface and each `rpc` a method that uses its request and response.
- **Kotlin**, **Swift**, **Rust** and **Scala** share an engine for languages with `name: Type` declarations: classes/structs, interfaces/protocols/traits,
  `companion object`, `extension`, `impl` blocks (and `impl Trait for Type`, which marks the implementation), and `Type::new()` / `Self::…` calls.
- **Ruby**: modules, classes, `def self.x`, `Class.new` (goes to `initialize`), `@field.method` and calls without parentheses; loose code is «▶ file.rb».
- **Elixir**: each `defmodule` is a container; `def`/`defp` (with their clauses merged), `alias`, `|>` pipes, `&Mod.fun/1` captures and `%Struct{}`.
- **Scala**: `class`/`case class`/`trait`/`object` (a companion `object` adds its methods to the class), `extends … with …`, `def f: T = …`.
- **C / C++**: classes, structs, enums and interfaces (classes with only pure virtuals); methods inside the class or defined outside (`A::f`),
  constructors, C free functions, calls through `.`, `->` and `::`, and `new`/`make_unique`. `.h` and `.cpp` files are merged by class name.
- **SQL**: tables and views in the data lane (with arrows for `REFERENCES` and for the tables each view reads); procedures, functions
  and triggers in the flow lane, with `EXEC`/`CALL`/`PERFORM` and `function(...)` as calls and `FROM`/`JOIN`/`INTO`/`UPDATE`/`DELETE` as table usage.
  T-SQL (`GO`, `[dbo].[x]`), PL/pgSQL (`$$ … $$`) and MySQL are understood approximately.
- **Objective-C**, **Lua**, **Groovy**, **R**, **VB.NET**, **F#**, **Haskell**, **Erlang**, **Perl**, **Zig**, **Julia** and **Solidity** share a
  simple engine (`simpleEngine.ts`): each language says which types and functions it declares and where they end, and how its calls are written.
  - **Objective-C** (`.m`, `.mm`, and `.h` files with `@interface`): the `@interface` in the .h and the `@implementation` in the .m (and categories) form a
    single block; methods by selector (`reserve:quantity:`), `[obj sel:x]` messages, `[[Type alloc] initWith:…]`, `[super …]`, properties and ivars.
  - **Lua**: tables used as classes (`function Account:deposit()`, `Account.new()`, `M = { f = function() … end }`), inheritance with
    `setmetatable(Child, { __index = Base })` or `Base:extend()`, and `obj:method()`.
  - **Groovy** (`.groovy`, `.gvy`, `.gradle`): classes, interfaces, traits and enums, `def` or typed methods, constructors and loose script code.
  - **R**: `f <- function()` functions, **R6** classes (`X$new()` goes to `initialize`, `self$m()`), **S4** (`setClass`, `setGeneric`, `setMethod`)
    and **S3** (`UseMethod("f")` links to `f.class`); functions passed by name count too (`sapply(x, f)`).
  - **VB.NET**: `Class` / `Module` / `Interface` / `Structure` with their `End`, `Inherits` / `Implements`, `Sub`, `Function`, `Property`, `Sub New`,
    `Me.` and `MyBase.`; case-insensitive. Members of a `Module` can be called unqualified.
  - **F#**: modules, records, unions, interfaces (`abstract member`), classes with primary constructors, `member this.X`, `interface X with`;
    bodies are delimited by indentation, and calls without parentheses (`calculate order`, `|> List.sumBy subtotal`) count too.
  - **Haskell**: `data` / `newtype` (records), type classes as interfaces and instances that add their methods to the type; each function gathers its
    signature and all its clauses, and a call to a class method goes to all its instances.
  - **Erlang**: each `-module` is a container; functions with all their clauses, `-record` (and `#r{}` uses it), `-callback` / `-behaviour`,
    `mod:f()`, `Mod:f()` and `fun f/1`.
  - **Perl**: packages as classes (`package X;` or `package X { }`), `use parent` / `@ISA`, `Class->new`, `$self->m()`, `$self->{field}->m()`, `SUPER::`.
  - **Zig**: `const X = struct { … }` with fields and functions, `Self`, `X.init()` and `test "…"` blocks.
  - **Julia**: `struct`, `abstract type` (as an interface), `module`, block and one-line functions; because of multiple dispatch each method is
    shown as `f(::Type)` and a call to `f` goes to all of them.
  - **Solidity**: contracts, interfaces, libraries, structs, `is A, B`, `constructor`, modifiers (a function that uses `onlyOwner` calls it) and `new`.
- All of them, like the **Python** one, are heuristic (no compilation): they detect types, members and calls, and resolve receivers
  using the types of fields, properties, parameters, locals and implemented interfaces. They can miss things in very dynamic code
  or with ambiguous overloads.
- When the language's own extension is installed, calls are refined with its call hierarchy (`hrc.exactResolution`); the badge in the view says whether
  the result is **exact**, **mixed** or **approximate**.

## Languages

The interface is available in **English** and **Spanish** and follows VS Code's display language (*Configure Display Language*): commands, settings, messages, status bar and the whole view. Source strings are in English; the Spanish translations live in:

- `package.nls.json` / `package.nls.es.json`: command titles, setting descriptions and the extension description (`%key%` in package.json).
- `l10n/bundle.l10n.es.json`: extension messages (`vscode.l10n.t`) and view strings (`t()` in `media/main.js` and `src/webviewHtml.ts`; the host passes the bundle to the view).

`npm test` checks that every string has a translation with the same `{0}` placeholders. Adding another language only takes a `package.nls.<lang>.json` and an `l10n/bundle.l10n.<lang>.json`.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `hrc.maxFiles` | 400 | Maximum number of files when visualizing folders |
| `hrc.exclude` | `node_modules, bin, obj, dist…` | Exclusion glob |
| `hrc.codeLinesPerBlock` | 18 | Visible lines per block before scrolling |
| `hrc.maxBlockWidth` | 640 | Maximum block width in px; longer lines wrap |
| `hrc.showFunctionTypeUsage` | false | Show function → type arrows by default |
| `hrc.exactResolution` | true | Resolve calls with the installed language extension (call hierarchy); falls back to the heuristic analyzer |
| `hrc.askImportDependencies` | true | Ask whether to import dependencies when opening the view of a C, C++ or protobuf file |

## Development

```bash
npm install
npm run build      # builds to dist/
npm test           # tests the analyzers against samples/ (and that package.json is in sync)
npm run sync:languages  # updates package.json after editing src/languages.json
npm run preview    # writes preview.html to see the view in a browser (-- <folder> --es: in Spanish)
npm run package    # builds the .vsix
node scripts/make-icon.mjs  # regenerates media/icon.png
```

Press `F5` in VS Code to open a development window with the `samples/` folder.

### Publishing

Bump `"version"` in package.json, push, and create a GitHub release tagged `vX.Y.Z` (the same version). The `.github/workflows/publish.yml` workflow runs the tests, packages, publishes to the VS Code Marketplace (trusted publishing over OIDC, no token) and to Open VSX (repository secret `OVSX_PAT`; skipped without it), and attaches the `.vsix` to the release. A version that is already published on one of them is skipped.

## License

[MIT](LICENSE)
