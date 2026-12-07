# HCR – Horizontal Code Reader

[English](README.md) · **Español**

Extensión de VS Code que muestra el código como una **historia de izquierda a derecha** en lugar de leerlo de arriba a abajo.
Cada función, método, clase, interfaz, tipo y enum se convierte en un bloque; los bloques se ordenan según el flujo de ejecución
(punto de entrada a la izquierda, lo que llama hacia la derecha) y las flechas indican quién llama a quién y qué estructura usa a cuál.

Lenguajes: **TypeScript**, **JavaScript**, **C#**, **Python**, **Java**, **Go**, **PHP**, **Dart**, **Kotlin**, **Swift**, **Rust**, **Ruby**, **Elixir**, **Scala**, **C / C++**,
**Objective-C**, **Lua**, **Groovy**, **R**, **VB.NET**, **F#**, **Haskell**, **Erlang**, **Perl**, **Zig**, **Julia** y **Solidity**; componentes **Vue** (`.vue`), **Svelte** (`.svelte`) y **Astro** (`.astro`); páginas **HTML** (`.html`); plantillas **Razor / Blazor**, **Blade**, **Jinja / Django** y **Twig**; scripts **Bash** y **PowerShell**; esquemas **GraphQL** y **Protobuf**; y **SQL** (tablas, vistas, procedimientos, funciones y triggers).
La lista completa de extensiones está en `src/languages.json` (en el repositorio).

La interfaz está en **inglés** y **español** y sigue el idioma de VS Code.

## Uso

| Acción | Cómo |
| --- | --- |
| Alternar texto ⇄ historia del archivo actual | Botón <kbd>⇄</kbd> en la barra del editor, `Ctrl+Alt+H` (`Cmd+Alt+H` en Mac) o *HRC: Alternar vista normal / historia horizontal* |
| Visualizar una carpeta | Clic derecho en la carpeta en el Explorador → *Visualizar carpeta como historia horizontal* |
| Visualizar varios archivos | Selecciónalos en el Explorador → clic derecho → *Visualizar archivos seleccionados…* |
| Visualizar todo el workspace | *HRC: Visualizar todo el workspace…* |
| Pegar código | *HRC: Pegar código y visualizar…* (separa varios archivos con `// file: nombre.ts`) |

La vista también se puede elegir con *Reabrir editor con…* → *Historia horizontal (HRC)*.
Al alternar, la historia se centra en el bloque donde estaba el cursor y, al volver al texto, el cursor va al bloque seleccionado.

### Dentro de la vista

- **Clic** en un bloque: resalta lo que llama (verde), quién lo llama (naranja), sus tipos/dependencias (morado) y dónde se usa.
  También se resaltan las líneas exactas donde ocurre cada llamada.
- **Arrastrar** desde cualquier punto, incluso sobre las tarjetas, mueve el lienzo. Un arrastre no cuenta como clic.
- **Recorrido**: cada bloque lleva su número de paso en orden de ejecución. `←` / `→` avanzan el paso y `Alt+←` / `Alt+→` van al llamador o al primer llamado.
  El panel muestra la ruta desde la entrada.
- **Cadena completa** (`Alt+L`): al seleccionar, resalta toda la cadena de llamadas hacia adelante y hacia atrás.
- **Doble clic**, **↗** o `Ctrl+Enter`: abre el código en un editor al lado. `F12` vuelve a la vista de texto en esa línea.
  Los nombres subrayados dentro del código saltan a su bloque.
- **Buscar** (`Ctrl+F` o `/`): widget como el del editor. Con `{ }` (`Alt+B`) busca también dentro del código. **Enter** / **Shift+Enter** recorren las coincidencias.
- **Zoom**: `Ctrl`+rueda, `+` / `−` / `0`, **Ajustar** (`F`). El **minimapa** muestra la vista actual y lleva a cualquier punto con un clic.
- **Colapsar** bloques individuales o todos (`C`).
- **Archivos**: filtrar por archivo. Los botones de tipo filtran por clase de bloque.
- **Tipos usados** (`Alt+T`): muestra flechas desde funciones/métodos hacia las interfaces/clases que usan.

Cada tarjeta mide lo que su línea más larga, hasta `hrc.maxBlockWidth`. Las líneas que pasan de ese ancho se parten con sangría,
como el ajuste de línea del editor, y la tarjeta muestra la marca «ajuste». Los colores, las fuentes y los iconos salen del tema activo de VS Code.

La vista se divide en dos carriles: **Flujo de ejecución** (funciones, métodos, constructores) y
**Estructuras de datos** (clases, interfaces, tipos, enums, records), donde la flecha va de quien usa al tipo usado
(p. ej. `Order → OrderItem → Product`).

## Cómo analiza

- **TypeScript / JavaScript**: usa el compilador oficial de TypeScript (empaquetado en la extensión) con su *type checker*,
  así que resuelve imports entre archivos, `new Clase()`, `this.campo.metodo()` y funciones pasadas como callback.
- **Vue / Svelte / Astro**: el `<script>` (o el frontmatter de Astro) se analiza como TypeScript/JavaScript, con los mismos números de línea del archivo.
  Vue también admite la Options API (`methods`, `computed`, `watch` y `this.metodo()`). El template se muestra como un bloque
  «Componente · template» con flechas hacia las funciones que usa (eventos, interpolaciones, directivas) y hacia los componentes hijos.
- **HTML**: cada página es un bloque «▶ página.html» con flechas hacia las funciones que llaman sus manejadores en línea
  (`onclick`, `onsubmit`…), Alpine.js (`@click`, `x-on:`, `x-data`, `x-init`…) y htmx (`hx-on:`), y hacia el código de nivel superior de sus
  `<script>`. Los `<script>` en línea se analizan como JavaScript con las líneas del .html, y los `<script src>` locales se cargan solos
  (`/js/x.js` desde la raíz del workspace; los de CDN se ignoran). En la vista de la página, de esos scripts solo se muestra lo que usa.
- **Plantillas de servidor**: cada vista es un bloque «▶ vista» enlazado en las dos direcciones (el método que la muestra la llama, y ella
  llama a lo que usa). Se ven completas al visualizar la carpeta del proyecto; abierta sola, el botón **Importar dependencias** (o el menú
  contextual «con dependencias») trae lo necesario: parciales, componentes e includes, el controlador o código que la muestra, el tipo de
  `@model` / `@inject`, las rutas que usa y sus acciones, los modelos con los métodos que llama, y los filtros y tags propios.
  - **Razor / Blazor** (`.cshtml`, `.razor`): `return View()` / `PartialView("x")` → `Views/Controlador/Acción.cshtml` (o `Shared`), view components
    → `Components/X/Default.cshtml`; desde la vista: `@Model.Metodo()` (tipo de `@model`), `@inject`, `asp-action` / `asp-controller`,
    `Url.Action`, `Html.ActionLink`, `asp-page-handler`, `<partial>`, `Html.PartialAsync`, `Component.InvokeAsync`, `<vc:x>`. En Blazor, el C# de
    `@code { }` se analiza como la clase del componente, con `@onclick="Metodo"`, expresiones y componentes hijos `<Contador />`.
  - **Blade** (`.blade.php`): `view('orders.index')` → la vista; `@include`, `@extends`, `@component`, `<x-componente>`, `route('nombre')` →
    la acción de `routes/*.php` (`->name()` y `Route::resource`), `action([X::class, 'm'])`, `$obj->metodo()` (si el nombre es único).
  - **Jinja / Django** (`.jinja`, `.j2`, y `.html` con `{% … %}`) y **Twig** (`.twig`): `render()`, `render_template()`, `template_name`,
    `$this->render()` → la vista; `{% extends/include/import %}`, macros (bloques propios), `{% url 'x' %}` → `urls.py`, `url_for('x')` → la
    función de Flask, `path('x')` → la ruta de Symfony, filtros y tags propios (`@register.filter`, `template_filter`, `TwigFilter`).
- **React** (y Preact, Solid, Next.js…): los componentes son funciones o clases de `.tsx` / `.jsx`; `<Hijo />` se dibuja como una llamada.
- **Angular**: la plantilla de cada componente (`template:` en línea o el `.html` de `templateUrl`, que se carga solo) es un bloque
  «Componente · template» con flechas hacia los métodos de la clase que usa (`(click)`, `[prop]`, `{{ }}`, `*ngIf`, `@if`, `@for`, `@let`…),
  hacia los componentes hijos por su selector, las directivas de atributo y el `transform` de los pipes (`| nombre`).
- **C#**, **Java**, **Dart** y **PHP** comparten un analizador heurístico de lenguajes con llaves (cada uno con su dialecto:
  `extends/implements`, constructores con nombre de Dart, `$this->`, `self::`, `parent::` y propiedades promovidas de PHP).
  En PHP, el código suelto del archivo aparece como un bloque «▶ archivo.php».
- **Go**: detecta structs, interfaces, funciones y métodos con receptor; las interfaces se implementan de forma implícita
  (un tipo con todos los métodos de la interfaz aparece como implementación).
- **Bash** y **PowerShell**: funciones y las llamadas entre ellas (una palabra cuenta como llamada solo en posición de comando).
  PowerShell también entiende clases: `[Tipo]::new()`, `[Tipo]::Metodo()` y `$this.Metodo()`. El código suelto del script es un bloque «▶ archivo».
- **GraphQL**: los tipos del esquema van al carril de datos; las operaciones y fragmentos al de flujo, con flechas a cada tipo que seleccionan.
- **Protobuf**: mensajes (también anidados) y enums en el carril de datos; cada `service` es una interfaz y cada `rpc` un método que usa su petición y su respuesta.
- **Kotlin**, **Swift**, **Rust** y **Scala** comparten un motor para lenguajes con declaraciones `nombre: Tipo`: clases/structs, interfaces/protocolos/traits,
  `companion object`, `extension`, bloques `impl` (e `impl Trait for Tipo`, que marca la implementación), y llamadas `Tipo::new()` / `Self::…`.
- **Ruby**: módulos, clases, `def self.x`, `Clase.new` (va al `initialize`), `@campo.metodo` y llamadas sin paréntesis; el código suelto es «▶ archivo.rb».
- **Elixir**: cada `defmodule` es un contenedor; `def`/`defp` (con sus cláusulas unidas), `alias`, pipes `|>`, captures `&Mod.fun/1` y `%Struct{}`.
- **Scala**: `class`/`case class`/`trait`/`object` (un `object` compañero aporta sus métodos a la clase), `extends … with …`, `def f: T = …`.
- **C / C++**: clases, structs, enums e interfaces (clases con solo virtuales puros); métodos dentro de la clase o definidos fuera (`A::f`),
  constructores, funciones libres de C, llamadas con `.`, `->` y `::`, y `new`/`make_unique`. Los `.h` y `.cpp` se unen por nombre de clase.
- **SQL**: tablas y vistas en el carril de datos (con flechas por `REFERENCES` y por las tablas que lee cada vista); procedimientos, funciones
  y triggers en el de flujo, con `EXEC`/`CALL`/`PERFORM` y `funcion(...)` como llamadas y `FROM`/`JOIN`/`INTO`/`UPDATE`/`DELETE` como uso de tablas.
  Entiende T-SQL (`GO`, `[dbo].[x]`), PL/pgSQL (`$$ … $$`) y MySQL de forma aproximada.
- **Objective-C**, **Lua**, **Groovy**, **R**, **VB.NET**, **F#**, **Haskell**, **Erlang**, **Perl**, **Zig**, **Julia** y **Solidity** comparten un
  motor sencillo (`simpleEngine.ts`): cada lenguaje dice qué tipos y funciones declara y dónde terminan, y cómo se escriben sus llamadas.
  - **Objective-C** (`.m`, `.mm`, y los `.h` con `@interface`): el `@interface` del .h y el `@implementation` del .m (y las categorías) son un
    solo bloque; métodos por selector (`reserve:quantity:`), mensajes `[obj sel:x]`, `[[Tipo alloc] initCon:…]`, `[super …]`, propiedades e ivars.
  - **Lua**: tablas usadas como clases (`function Cuenta:depositar()`, `Cuenta.new()`, `M = { f = function() … end }`), herencia con
    `setmetatable(Hija, { __index = Base })` o `Base:extend()`, y `obj:metodo()`.
  - **Groovy** (`.groovy`, `.gvy`, `.gradle`): clases, interfaces, traits y enums, métodos `def` o tipados, constructores y el código suelto del script.
  - **R**: funciones `f <- function()`, clases **R6** (`X$new()` va a `initialize`, `self$m()`), **S4** (`setClass`, `setGeneric`, `setMethod`)
    y **S3** (`UseMethod("f")` enlaza con `f.clase`); también cuentan las funciones pasadas por nombre (`sapply(x, f)`).
  - **VB.NET**: `Class` / `Module` / `Interface` / `Structure` con su `End`, `Inherits` / `Implements`, `Sub`, `Function`, `Property`, `Sub New`,
    `Me.` y `MyBase.`; no distingue mayúsculas. Lo de un `Module` se puede llamar sin calificar.
  - **F#**: módulos, records, uniones, interfaces (`abstract member`), clases con constructor primario, `member this.X`, `interface X with`;
    los cuerpos se delimitan por sangría y las llamadas sin paréntesis (`calcular pedido`, `|> List.sumBy subtotal`) también cuentan.
  - **Haskell**: `data` / `newtype` (records), clases de tipos como interfaces e instancias que añaden sus métodos al tipo; cada función reúne su
    firma y todas sus cláusulas, y una llamada a un método de clase va a todas sus instancias.
  - **Erlang**: cada `-module` es un contenedor; funciones con todas sus cláusulas, `-record` (y `#r{}` lo usa), `-callback` / `-behaviour`,
    `mod:f()`, `Mod:f()` y `fun f/1`.
  - **Perl**: paquetes como clases (`package X;` o `package X { }`), `use parent` / `@ISA`, `Clase->new`, `$self->m()`, `$self->{campo}->m()`, `SUPER::`.
  - **Zig**: `const X = struct { … }` con campos y funciones, `Self`, `X.init()` y bloques `test "…"`.
  - **Julia**: `struct`, `abstract type` (como interfaz), `module`, funciones de bloque y de una línea; por el despacho múltiple cada método se
    muestra como `f(::Tipo)` y una llamada a `f` va a todos.
  - **Solidity**: contratos, interfaces, librerías, structs, `is A, B`, `constructor`, modificadores (una función que usa `onlyOwner` lo llama) y `new`.
- Todos ellos, igual que el de **Python**, son heurísticos (sin compilar): detectan tipos, miembros y llamadas, y resuelven receptores
  usando tipos de campos, propiedades, parámetros, locales e interfaces implementadas. Pueden fallar en código muy dinámico
  o con sobrecargas ambiguas.
- Si está instalada la extensión del lenguaje, las llamadas se refinan con su jerarquía de llamadas (`hrc.exactResolution`); la insignia de la vista
  dice si el resultado es **exacto**, **mixto** o **aproximado**.

## Idiomas

La extensión está en **inglés** y **español** y sigue el idioma de VS Code (*Configure Display Language*): comandos, ajustes, mensajes, barra de estado y toda la vista. Los textos fuente están en inglés; las traducciones al español viven en:

- `package.nls.json` / `package.nls.es.json`: títulos de comandos, descripciones de ajustes y descripción de la extensión (`%clave%` en package.json).
- `l10n/bundle.l10n.es.json`: mensajes de la extensión (`vscode.l10n.t`) y textos de la vista (`t()` en `media/main.js` y `src/webviewHtml.ts`; el host le pasa el bundle a la vista).

`npm test` comprueba que cada texto tenga su traducción con los mismos marcadores `{0}`. Para otro idioma basta con añadir `package.nls.<idioma>.json` y `l10n/bundle.l10n.<idioma>.json`.

## Configuración

| Ajuste | Por defecto | Descripción |
| --- | --- | --- |
| `hrc.maxFiles` | 400 | Máximo de archivos al visualizar carpetas |
| `hrc.exclude` | `node_modules, bin, obj, dist…` | Glob de exclusión |
| `hrc.codeLinesPerBlock` | 18 | Líneas visibles por bloque antes de scroll |
| `hrc.maxBlockWidth` | 640 | Ancho máximo de un bloque en px; las líneas más largas se parten |
| `hrc.showFunctionTypeUsage` | false | Mostrar por defecto las flechas función → tipo |
| `hrc.exactResolution` | true | Resolver las llamadas con la extensión del lenguaje instalada (jerarquía de llamadas); si no responde, se usa el analizador heurístico |
| `hrc.askImportDependencies` | true | Preguntar si importar las dependencias al abrir la vista de un archivo C, C++ o protobuf |

## Desarrollo

```bash
npm install
npm run build      # compila a dist/
npm test           # prueba los analizadores con samples/ (y que package.json esté sincronizado)
npm run sync:languages  # actualiza package.json después de editar src/languages.json
npm run preview    # genera preview.html para ver la vista en un navegador (-- <carpeta> --es: en español)
npm run package    # genera el .vsix
node scripts/make-icon.mjs  # regenera media/icon.png
```

Pulsa `F5` en VS Code para abrir una ventana de desarrollo con la carpeta `samples/`.

### Publicar

Sube `"version"` en package.json, haz push y crea un release en GitHub con la etiqueta `vX.Y.Z` (la misma versión). El flujo `.github/workflows/publish.yml` corre las pruebas, empaqueta y publica en el VS Code Marketplace (trusted publishing por OIDC, sin token) y en Open VSX (secreto `OVSX_PAT` del repositorio; sin él se salta), y adjunta el `.vsix` al release. Una versión que ya está publicada en alguno de los dos se salta.

## Licencia

[MIT](LICENSE)
