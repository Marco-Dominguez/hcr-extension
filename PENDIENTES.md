# Pendientes

Mejoras planeadas para HCR – Horizontal Code Reader. Marca con `[x]` lo que se vaya terminando.

## Cómo retomar (flujo de trabajo acordado)

Orden: terminar **todos los lenguajes** de la sección 0 por grupos de dificultad (datos baja ✔ → backend media →
frontend media → datos media → backend alta), y después los **pendientes de las secciones 1–5, de uno en uno**.
Al terminar los pendientes, detenerse y esperar instrucciones.

- **Un commit por grupo de lenguajes** y **uno por cada pendiente**, hecho desde la terminal (`git commit`, usa el nombre
  configurado del usuario), en inglés, con el formato de los anteriores: `[Add]: Kotlin, Ruby… support` para lenguajes,
  `[Feat]: short message` para pendientes. Revisar con `git log --oneline`.
- **Agregar un lenguaje**: `src/languages.json` (nombre, extensiones, ids de VS Code) → analizador en `src/analyzer/`
  (lenguajes de llaves con clases: un dialecto de `braceParser.ts`; el resto: usar `graphBuilder.ts` y `heuristic.ts`) →
  registrarlo en `ANALYZERS` de `src/analyzer/index.ts` → detección en `guessLanguage` (`model.ts`) → palabras clave del
  resaltado en `media/main.js` (`KW`, y `hashCom` si usa `#`) → ejemplo en `samples/<lenguaje>/` → verificaciones en
  `src/test/checks/<lenguaje>.ts` (y registrarlas en `checks/index.ts`) → `npm run sync:languages` → `npm test`.
- Anotar en la sección 2 las limitaciones de cada lenguaje nuevo y marcarlo con `[x]` en la tabla.
- Al final de todo: `npm run package` y `code --install-extension horizontal-code-reader-0.1.0.vsix --force`.

### Estado actual (para retomar)

Actualizado el 2026-12-06 (noche): todo lo implementable está hecho, empaquetado e instalado.

- ✔ Todos los lenguajes de la sección 0 están hechos y commiteados.
- ✔ Sección 1 completa (`src/lsp.ts`: jerarquía de llamadas, ir a definición, símbolos, reintentos, progreso, caché).
- ✔ Sección 2 completa: todos los lenguajes, incluidos SQL, C/C++ y Scala; un commit `[Feat]: …` y un caso de prueba
  por punto. Las limitaciones que quedan están anotadas junto a cada punto; la sección 3 es lo no resoluble.
- ✔ Sección 4 completa (pruebas separadas).
- ✔ Sección 5 completa, incluida la verificación manual en VS Code. **No queda nada pendiente.**
- Flujo para cambios nuevos: un commit `[Feat]: …` por punto (en inglés, desde la terminal, con la línea
  `Co-Authored-By`), marcando `[x]` en el mismo commit; al terminar, `npm run package` y
  `code --install-extension horizontal-code-reader-0.1.0.vsix --force`, y **detenerse a esperar instrucciones**.
- Ojo: la herramienta Bash colapsa `\\` incluso en heredocs; escribir código con regex con Write/Edit, no con scripts.
- Pruebas: `npm test` (muestras en `samples/` con `src/test/checks/`, casos en línea en `src/test/cases/`).
  Un caso nuevo = un archivo en `src/test/cases/` registrado en `cases/index.ts`.
- Ojo al editar con scripts: `print`, `get`, `set`… están en `NOT_CALLS` de `heuristic.ts` (no cuentan como llamadas);
  `git checkout` deja los archivos con CRLF (normalizar antes de buscar con `\n`).

## 0. Lenguajes

Soportados desde el inicio: **TypeScript**, **JavaScript**, **C#** y **Python**.

### Backend

| Hecho | Lenguaje | Uso típico | Dificultad |
|:---:|---|---|---|
| [x] | **Java** | Spring, empresarial | Baja: sintaxis casi igual a C#, se reutiliza el motor común |
| [x] | **Kotlin** | Spring, Android, Ktor | Media: funciones de extensión, lambdas y propiedades |
| [x] | **Go** | APIs, microservicios | Baja: sintaxis simple, métodos con receptor explícito |
| [x] | **PHP** | Laravel, WordPress, Symfony | Baja–media: `$this->`, `::`, namespaces |
| [x] | **Ruby** | Rails | Media: llamadas sin paréntesis y mucha metaprogramación |
| [x] | **Rust** | Servicios de alto rendimiento | Media: `impl`, traits, macros |
| [x] | **C / C++** | Sistemas, módulos nativos | Alta: headers, plantillas y sobrecargas |
| [x] | **Scala** | Akka, Play, datos | Alta: sintaxis muy flexible |
| [x] | **Elixir** | Phoenix | Media: módulos y pipes `\|>` |
| [x] | **Dart** | Flutter (móvil y web) | Baja: muy parecido a Java/TS |
| [x] | **Swift** | iOS, Vapor | Media |

### Frontend

| Hecho | Formato | Qué implica | Dificultad |
|:---:|---|---|---|
| [x] | **Vue (`.vue`)** | Extraer el `<script>` y pasarlo al analizador de TS/JS | Baja |
| [x] | **Svelte (`.svelte`)** | Lo mismo que Vue | Baja |
| [x] | **Astro (`.astro`)** | El frontmatter es TS | Baja |
| [x] | **JSX / TSX** | Ya estaba soportado | — |

### Datos y scripts

| Hecho | Lenguaje | Qué se visualizaría | Dificultad |
|:---:|---|---|---|
| [x] | **SQL** (procedimientos, funciones) | Qué procedimiento llama a cuál y qué tablas usa | Media |
| [x] | **Bash / PowerShell** | Funciones y llamadas en scripts de despliegue | Baja |
| [x] | **GraphQL** | Tipos y relaciones del esquema (solo el carril de datos) | Baja |
| [x] | **Protobuf** | Mensajes y servicios | Baja |

## 1. Resolución exacta con las extensiones de lenguaje de VS Code (prioridad alta)

Hoy los analizadores de C#, Java, Go, PHP, Dart y Python son heurísticos: leen el texto y adivinan a qué apunta cada llamada.
VS Code ya entiende el código gracias a las extensiones de cada lenguaje (Java de Red Hat, gopls, Intelephense,
Dart/Flutter, C# Dev Kit, Pylance), y otras extensiones pueden pedirle esa información con comandos.

- [x] Usar la jerarquía de llamadas: `vscode.prepareCallHierarchy` + `vscode.provideOutgoingCalls` / `vscode.provideIncomingCalls`.
- [x] Usar `vscode.executeDefinitionProvider` para resolver tipos de campos, parámetros y receptores.
- [x] Usar `vscode.executeDocumentSymbolProvider` para obtener clases, métodos y rangos exactos.
- [x] Respaldo: si no hay extensión del lenguaje (o aún está indexando), usar el analizador heurístico actual.
- [x] Indicar en la vista qué modo se usó (exacto o aproximado) y quitar «· aprox.» de las aristas exactas.
- [x] Mostrar progreso y permitir cancelar en carpetas grandes (es una consulta por llamada).
- [x] Guardar en caché los resultados por archivo y versión del documento.

Limitación conocida: no sirve para código pegado (no está en un proyecto), ahí seguirá el modo aproximado.

## 2. Mejoras por lenguaje (modo heurístico)

### Java
- [x] Distinguir sobrecargas por número de argumentos (por tipo: pendiente, requiere inferir el tipo de cada argumento).
- [x] Clases anónimas y lambdas: sus llamadas cuentan desde el método que las contiene; referencias `this::m`, `Tipo::m`, `Tipo::new` son llamadas.
- [x] Resolver imports entre paquetes cuando hay clases con el mismo nombre (import explícito, luego el mismo paquete).

### Go
- [x] Seguir llamadas entre paquetes propios (`pkg.Func()`, con alias de import) al analizar la carpeta del módulo.
- [x] Dejar fuera a propósito la biblioteca estándar y paquetes externos (`fmt`, `strings.Join`…): una llamada sobre un import que no es del proyecto no se resuelve por nombre.
- [x] Goroutines (`go f()`) y `defer f()` como llamadas con una marca visual.
- [x] Genéricos: métodos de tipos con parámetros de tipo (`Stack[T]`) e instanciaciones (`Map[int, string](…)`, `&Stack[int]{}`).

### PHP
- [x] «Magia» de Laravel en modo aproximado: scopes locales (`User::active()` -> `scopeActive`) y accessors/mutators (`$u->full_name` -> `getFullNameAttribute`). Facades, relaciones y el query builder quedan para el modo exacto (Intelephense, que ya lee los stubs de `laravel-ide-helper`).
- [x] Traits: incluir sus métodos en las clases que los usan (`use MiTrait;`).
- [x] Resolver `use` con alias (`use App\Foo as Bar;`).
- [x] Código mezclado con HTML (plantillas `.php` y `.phtml`): el HTML se ignora y lo que hay en `<?php ?>` / `<?= ?>` va al bloque «▶ archivo».

### Dart / Flutter
- [x] Probado con una app de varios archivos al estilo real (modelo, repositorio, pantallas): ahora `runApp(App())` enlaza con el `build`, el State se reconoce por `extends State<X>` (no solo por el nombre `_XState`) y `widget.campo.metodo()` usa el tipo del campo del StatefulWidget.
- [x] Árbol de widgets de `build()` enlazado como el «template» de Vue: `Hijo(...)` llama al `build` del hijo (o de `_HijoState`), y los callbacks `onPressed: _metodo` son llamadas.
- [x] Métodos de extensión (`extension X on Y`) resueltos desde el tipo extendido.
- [x] Getters/setters (con cuerpo de bloque o `=>`): el acceso `obj.total` / `obj.x = v` cuenta como llamada; lo que va dentro de `setState(() { … })` cuenta desde el método.

### C# / Python
- [x] Sobrecargas en C# (por número de argumentos).
- [x] `@property` / `@cached_property` en Python: el acceso `obj.prop` cuenta como llamada (otros decoradores: solo se muestran en la firma).

### Bash
- [x] Llamadas indirectas con el nombre escrito tal cual: `step=build; "$step"`, `eval "deploy …"`, `trap cleanup EXIT`. Lo calculado al ejecutar (`"$@"`, `$1`, nombres armados con variables) sigue sin resolverse.
- [x] `source otro.sh` / `. otro.sh` (también `"$(dirname "$0")/x.sh"`): si un nombre está definido en varios archivos, gana el del mismo archivo y luego el de los archivos cargados (directa o indirectamente). El orden de ejecución (redefinir una función más abajo) no se tiene en cuenta.
- [x] Alias (`alias dp='deploy --prod'`: usar `dp` es llamar a `deploy`) y funciones definidas dentro de otras funciones (son bloques propios y lo que llaman cuenta para ellas).
- [x] Comandos externos (`npm`, `git`, `docker`…) usados por cada función: se listan en su firma (`ship()  · usa: git, docker, npm`), visible al pasar el ratón y en el detalle.

### PowerShell
- [x] Llamadas indirectas con el nombre escrito tal cual: `& 'Get-Order'`, `Invoke-Expression "Save-Order …"`, y variables con `'Nombre'`, `${function:Nombre}` o `Get-Command Nombre` usadas con `& $f`, `$f.Invoke()` o `Invoke-Command -ScriptBlock $f`. Los nombres armados al ejecutar siguen sin resolverse.
- [x] Módulos: `Import-Module` / `using module` / dot-source (`. ./lib.ps1`) deciden qué definición se usa cuando un nombre está en varios archivos; en un `.psm1` con `Export-ModuleMember -Function …` las demás funciones son privadas (no se ven desde fuera y se marcan como no exportadas).
- [x] Variables sin tipo explícito: además de `[Tipo]::new()`, `New-Object` y `[Tipo]$x`, ahora `$o = Get-Order` (con `[OutputType([Order])]` o `return [Order]::new()`), `$r = $this.Campo` y `foreach ($o in $lista)` con `[Order[]]$lista`.
- [x] Un nombre de función usado como argumento (`Write-Host Get-Order`, `Get-Help Save-Order`) no cuenta como llamada: solo la posición de comando (inicio, `|`, `(`, `=`, `{`…). Cubierto con un caso de prueba.

### GraphQL
- [x] Directivas declaradas (`directive @auth(…) on …`) y escalares personalizados (`scalar DateTime`) tienen bloque; los tipos, campos y operaciones que los usan apuntan a ellos. Las directivas propias de GraphQL (`@deprecated`, `@include`, `@skip`) no se dibujan.
- [x] Selección sobre una unión/interfaz sin `... on Tipo`: la operación apunta a todos sus tipos concretos posibles (miembros de la unión o tipos que implementan la interfaz), igual que con las interfaces de los otros lenguajes.
- [x] Esquemas y operaciones dentro de `gql\`…\`` / `graphql\`…\`` en TS/JS se analizan como GraphQL (en su archivo y línea originales, junto al código TS).
- [x] Unir operaciones con los resolvers en TS/JS al estilo Apollo / graphql-tools (`resolvers = { Query: { orders: … } }`): cada entrada es un bloque «Query.orders» que la operación llama y que llama a las funciones que usa. Otros frameworks (Hot Chocolate, graphql-go, Strawberry, decoradores de NestJS/TypeGraphQL) no se reconocen.

### Protobuf
- [x] Los `import "x/y.proto"` se siguen al abrir archivos `.proto` (se buscan junto al archivo y en sus carpetas padre, hasta 100), y los tipos se resuelven por paquete como protoc (`common.Money` desde `shop.orders` -> `shop.common.Money`; `google.protobuf.Timestamp` no cae en un `Timestamp` propio). Los importados que no están en el proyecto (`google/protobuf/*`) no se dibujan.
- [x] Cada `extend X { … }` es un bloque propio que usa `X` y los tipos de sus campos; las opciones personalizadas (`option (audit) = …`, `[(rule).min = 1]`) apuntan al `extend` que las declara.
- [x] Cada `rpc` llama a su implementación en el servidor cuando se analizan juntos el `.proto` y el código: la clase se reconoce por la base que genera protoc (`UnimplementedXServer` en Go, `XGrpc.XImplBase` en Java, `X.XBase` en C#, `XServicer` en Python, `impl X for` en Rust) y el método por nombre (sin distinguir mayúsculas ni `_`).

### Kotlin
- [x] Constructor primario implícito: `class A(val x: T)` tiene su bloque «A.constructor» y `A(...)` es una llamada (no en `data class`, que siguen siendo datos).
- [x] Lambdas con `it` o parámetro con nombre: `items.sumOf { it.lineTotal() }` / `forEach { line -> … }` usan el tipo del elemento de la colección declarada (`List<OrderLine>`); `x.let { it… }` / `also` usan el tipo de `x`.
- [x] Funciones de extensión con el mismo nombre en varios tipos receptor (cada una se resuelve por el tipo del receptor) y DSLs con receptor implícito: dentro de `x.apply {}` / `x.run {}` / `with(x) {}` las llamadas sin receptor van al tipo de `x`. Los DSL con receptores de tipo función propios (`fun html(block: Html.() -> Unit)`) no se siguen.
- [x] Interfaz → implementación: `inventory.reserve()` apunta a `Inventory.reserve` y a cada clase que la implementa.

### Swift
- [x] Trailing closures con `$0` o parámetro con nombre (`lines.map { $0.lineTotal() }`, `forEach { line in … }`) usan el tipo del elemento del arreglo declarado (`[OrderLine]`). Sin resolver: `$1`… y el miembro implícito `.pending` / `.make()`, que necesita el tipo esperado por el contexto (solo lo sabe el compilador; el modo exacto con SourceKit-LSP sí lo resuelve).
- [x] Protocol extensions: la implementación por defecto se usa solo si el tipo no tiene la suya (`o.log()` -> `Describable.log`, `i.describe()` -> `Invoice.describe`); las de extensiones con restricción llevan `· where Self: …` en la firma. Que el tipo cumpla la restricción no se comprueba.
- [x] Propiedades calculadas (`var total: Double { … }`, también con `get { }`) son bloques como funciones y su acceso sin paréntesis (`cart.total`) cuenta como llamada; las que solo tienen `willSet`/`didSet` siguen siendo campos.

### Rust
- [x] Macros propias: cada `macro_rules! x` es un bloque, `x!(…)` es una llamada y las funciones que usan sus reglas cuentan desde la macro; lo que va en los argumentos de `println!`/`vec!` también cuenta. No se expanden (las macros procedurales y lo que generan siguen sin verse).
- [x] Genéricos con bounds (`fn f<I: Inventory>(x: &mut I)`, `where N: Notifier`) se leen como el trait; `let x = make()` con `fn make() -> impl Inventory` (o `Box<dyn …>`, `Result<T, E>`) toma ese tipo. (Vale también para `<T : Foo>` de Kotlin/Swift y `[T <: Foo]` de Scala.)
- [x] Trait objects (`dyn Inventory`): la llamada apunta al método del trait y a cada `impl Trait for Tipo`.
- [x] Inferencia de `let` sin anotación: además de `Tipo::new(...)` / `Tipo { … }`, `let x = funcion()` y `let x = repo.find(id)?` / `self.repo.find(id)?` toman el tipo de retorno (sin `Result`/`Option`/`Box`); closures con parámetro anotado (`|i: &Invoice|`) y `xs.iter().map(|l| …)` con `xs: Vec<Line>`. Cadenas más largas (`a.b().c()?`) siguen sin tipo.
- [x] `use … as Alias` (tipos y funciones) y rutas de módulos del proyecto (`crate::billing::compute()`, `billing::Invoice::new()`, con `mod x;` en archivos separados); las rutas de crates externos (`std::fs::read`) no caen en funciones propias del mismo nombre. Dos funciones homónimas en módulos distintos siguen sin distinguirse.

### Ruby
- [x] `&:simbolo` (`items.sum(&:line_total)`), `method(:x)` y `send(:x)`/`public_send(:x)` con símbolo literal se detectan.
- [x] `define_method(:nombre)` crea un método (con sus llamadas); una llamada a un método inexistente sobre un objeto de tipo conocido que define `method_missing` va a `method_missing`; `send(:x)` ya contaba. Los nombres armados al ejecutar (`send("ship_#{tipo}")`, `define_method(nombre)`) no se pueden resolver.
- [x] Llamadas sin paréntesis ni receptor: cuentan si el nombre es un método del código analizado (si no, no hay a dónde apuntar) y no es una variable local, un parámetro del método ni un parámetro de bloque (`|subtotal|`).
- [x] Mixins: `include` / `extend` / `prepend` aportan los métodos del módulo a la clase (flecha «implementa» hacia el módulo); `attr_reader`/`attr_accessor` usan el tipo del `@campo` cuando se conoce (`@repo = Repo.new`), así `order.repo.save` llega a `Repo#save`.
- [x] Tipos de parámetros y retornos documentados: YARD (`# @param repo [Repo]`, `# @return [Invoice]`) y Sorbet (`sig { params(invoice: Invoice).returns(…) }`); `@repo = repo` toma el tipo del parámetro y `x = @repo.find(ref)` el del retorno. Los archivos `.rbi`/RBS aparte no se leen.

### Elixir
- [x] `apply(Mod, :fun, args)` / `Kernel.apply` con módulo y átomo escritos tal cual; `defprotocol` es una interfaz y cada `defimpl P, for: T` la implementa (la función del protocolo llama a cada implementación); `@behaviour B` implementa `B` y cada `@callback` apunta a la función del mismo nombre.
- [x] `use X` con un `__using__` del proyecto: el módulo extiende a X y las funciones definidas en su `quote` se pueden llamar sin módulo; `GenServer.call/cast/start_link(__MODULE__, …)` llega a `handle_call`/`handle_cast`/`init` del módulo destino. Las macros de librerías (Phoenix, Ecto) no se expanden.
- [x] `import Mod` (con `only:` / `except:`): `foo()` sin módulo se busca en el propio módulo y después en los importados, respetando las listas (las funciones privadas no se importan).
- [x] Captures con argumentos (`&line_total(&1)`, `&Math.add_tax(&1, 1.16)`) y lo que se llama dentro de `fn … end` o en un pipe cuentan desde la función que los contiene (cubierto con un caso de prueba). Una función anónima guardada en una variable (`f.(x)`) no es un bloque, así que no hay a dónde apuntar.

### SQL
- [x] SQL dinámico: el texto literal de `EXEC('…')`, `sp_executesql N'…'`, `EXECUTE '…'` / `EXECUTE format('…')` / `EXECUTE IMMEDIATE` y `PREPARE … FROM '…'` se lee como SQL (también varios literales unidos con `+`/`||`). Lo que se arma con variables (`'… FROM ' + @tabla`, `%I`) no se puede resolver.
- [x] Las CTE (`WITH x AS (…)`, `, y (a, b) AS (…)`) no se confunden con tablas; las tablas usadas que no se crean en los archivos analizados (otra base, migraciones de un ORM…) tienen un bloque «tabla externa» en su primer uso. Los alias de tabla (`orders o`) no se dibujan: son solo otro nombre.
- [x] Sinónimos (`CREATE SYNONYM s FOR …`), esquema activo (`SET search_path TO a, b`, `SET SCHEMA`, `CURRENT_SCHEMA =`, `USE db`) y nombres con base de datos (`db.schema.tabla` -> `schema.tabla`) se resuelven en ese orden antes de caer en el nombre corto.
- [x] Cada `PROCEDURE`/`FUNCTION` de un `CREATE PACKAGE BODY pkg` de Oracle es un bloque «pkg.rutina» (y `pkg.rutina(…)` lo llama); los procedimientos entre `DELIMITER $$ … $$` de MySQL quedan separados (cubierto con un caso de prueba). La especificación del paquete (sin BODY) no se dibuja.
- [x] Sobrecargas de funciones: la llamada va a la versión con tantos parámetros como argumentos tiene (`price(1)` / `price(1, 'EUR')`); con parámetros por defecto o por nombre puede elegir la primera.
- [x] Al analizar juntos `.sql` y código de otro lenguaje, los strings con SQL de cada función (`"SELECT … FROM orders"`, `"""DELETE FROM …"""`, `"CALL p()"`, o solo `"usp_close_month"`) apuntan a las tablas y procedimientos que nombran. Los ORMs (Entity Framework, Hibernate, ActiveRecord) generan el SQL al ejecutar: no se siguen.

### C / C++
- [x] Preprocesador: cada `#define F(x) …` con parámetros es un bloque «F» (sus invocaciones son llamadas y su cuerpo llama a lo que use); una macro que define una función o clase con `##` (`int get_##f() {…}`) crea ese bloque en cada invocación suelta (`DEFINE_GETTER(width)` → `get_width`, que usa la macro). En `#ifdef … #else … #endif` se leen todas las ramas salvo que desbalanceen las llaves (entonces solo la primera); `#if 0` se omite. Las macros sin parámetros (`#define MAX 10`) no se expanden.
- [x] Plantillas: las llamadas sobre una variable de tipo `T` (parámetro `T& x`, campo `T item_`, `T::create()`) van a todos los tipos del proyecto con ese método (hasta 6), o al de la restricción si es un tipo del proyecto (`template<Shape T>`). Las especializaciones (`template<> class Foo<int>`, `class Foo<T*>`, `void print<int>(…)`) son bloques propios («Foo<int>» extiende a Foo). No se instancian plantillas ni se siguen los argumentos explícitos (`f<Circle>(…)`).
- [x] Sobrecargas: la llamada (y la construcción `Money a(150)` / `make_unique<T>(…)`) va a la versión cuyo número de parámetros (contando los que tienen valor por defecto) y tipos encajan con los argumentos: literales (número, decimal, string, char, bool), variables de tipo conocido y `Tipo(…)`. Operadores sobrecargados: `a + b`, `a == b`, `v[i]`, `out << x` (miembro o libre, según el tipo de cada lado) y `fn(x)` con `operator()`. Con argumentos de tipo desconocido gana la primera que encaje por número.
- [x] `auto` se infiere también de `recv.metodo(…)` (tipo de retorno del método, también virtual puro), `xs[i]` / `operator[]`, y de los métodos de contenedores, iteradores y punteros inteligentes (`begin`, `front`, `find`, `get`…) sobre una colección de un tipo del proyecto (`it->total()`). Los parámetros de lambdas toman su tipo declarado, o con `auto` el elemento de la colección del algoritmo (`std::for_each(xs.begin(), …, [](auto& o) {…})`). Cadenas más largas (`a.b().c()`) y `auto [a, b]` siguen sin tipo.
- [x] Namespaces: dos clases con el mismo nombre en namespaces distintos se rotulan `a::Foo` / `b::Foo` y no se mezclan; se resuelven por nombre calificado (`audit::Logger log_`, `: public a::Base`, `void a::Foo::f()`), por el namespace del archivo y por `using namespace b;` / `using b::Foo;`; también `using Alias = b::Foo;`, `typedef` y `namespace al = a::b;`. Las funciones libres homónimas en namespaces distintos siguen sin distinguirse, y un archivo con varios namespaces desempata por el primero.
- [x] Una función del proyecto pasada como valor (`std::sort(…, by_price)`, `b.handler = on_click`, `&notify`, `return by_price;`) o un puntero a método (`&Sorter::cmp`) cuenta como llamada desde donde se pasa. `TEST(Suite, Name) { … }`, `TEST_CASE("…")` y otras macros en mayúsculas con cuerpo son bloques rotulados con la macro y sus argumentos, no una función «TEST». La llamada posterior a través de la variable (`handler()`) no sabe qué función se asignó.
- [x] Raw strings (`R"(…)"`, `R"sql(…)sql"`, con prefijos `u8R`/`LR`…) se enmascaran enteros aunque tengan comillas, llaves o saltos de línea dentro; también los separadores de dígitos `1'000'000`, que se leían como chars.

### Scala
- [x] Scala 3 sin llaves: `class/trait/object/enum … :` y `def f(…): T =` al final de la línea abren un bloque por indentación, que se lee con llaves virtuales hasta la siguiente línea menos indentada (las marcas `end Nombre` se respetan). Los bloques sin `:` (`extension (c: Circle)`, `given … with`) y las estructuras de control (`if … then`, `match`) no abren bloque propio: quedan dentro de la función que los contiene.
- [x] Llamadas sin paréntesis: un `def total: Money = …` sin lista de parámetros se usa como `o.total` o `total`; en lambdas (`lines.map(_.lineTotal)`, `xs.map(l => l.total)`, `{ case o => … }`) el `_` o el parámetro es el elemento de la colección (`List[Line]`, `Seq`, `Option`… de parámetros, campos, `val` anotados o del constructor primario). Operadores y métodos infijos (`a + b` con `def +(o: Money)`, `a combine b`) llaman al método del tipo de la izquierda si se conoce. Cadenas encadenadas sin tipo (`xs.filter(…).map(_.x)` sobre un resultado intermedio) siguen sin resolverse.
- [x] Extension methods de Scala 3 (`extension (c: Circle) def …`, en línea o en bloque) son métodos de Circle y ven `c`; los de una `implicit class RichOrder(o: Order)` también se usan sobre Order. Las instancias `given x: Ordering[Order] with` / `given Ordering[Order] with` / `implicit object X extends Ordering[Order]` son bloques, y un parámetro `(using ord: Ordering[Order])` o `(implicit …)` de ese tipo llama a sus métodos. Las conversiones implícitas (`implicit def`, `Conversion[A, B]`), `summon`/`implicitly` y el código dentro de `s"…${…}"` no se siguen.
- [x] Pattern matching: `case c: Circle =>`, `case sq @ Square(_) =>` y `case Order(id, line) =>` (cada nombre toma el tipo del campo del case class en esa posición) tipan las variables hasta el siguiente `case`. `Order(…)` en un patrón usa el `unapply` del compañero (o el case class), y `Order(…)` fuera de patrones llama al `apply` del compañero si existe (`new Order(…)` sigue siendo el constructor). Extractores personalizados de otro nombre (`object Even { def unapply… }`) y patrones anidados no aportan tipos.
- [x] Un trait con métodos implementados o valores (`def describe(…) = …`, `val kind = …`) se dibuja como clase (es un mixin; su firma sigue diciendo `trait`); solo los traits completamente abstractos son interfaces. Las clases que lo mezclan con `with` lo implementan.

## 3. No resoluble (solo aproximable)

Código que decide en tiempo de ejecución a qué método llama. Ni un compilador puede saberlo sin ejecutar el programa:

- PHP: `$this->$nombre()`, `__call`, `call_user_func`.
- Java / C#: reflexión (`method.invoke`, `GetMethod(...)`).
- Inyección de dependencias configurada al arrancar la aplicación.

Lo más que se puede hacer es mostrar todas las opciones posibles, como ya ocurre con las interfaces
(se marcan todas sus implementaciones).

## 4. Organización del código

- [x] Separar C#, Java, Dart y PHP, que compartían `csharpAnalyzer.ts`:
  - `braceParser.ts`: el motor común (bloques por llaves, tipos, miembros, resolución de llamadas).
  - `csharpAnalyzer.ts`, `javaAnalyzer.ts`, `dartAnalyzer.ts`, `phpAnalyzer.ts`: cada uno con su enmascarado,
    su forma de cabeceras y sus reglas propias (constructores, `$this->`, getters…), sin `if (lenguaje === …)` en el motor.
- [x] Pruebas por lenguaje en archivos separados: `src/test/checks/<lenguaje>.ts` (muestras), `src/test/cases/*.ts` (fragmentos en línea), ayudantes en `src/test/expect.ts`.

## 5. Otros pendientes de la vista

- [x] Verificado en VS Code (2026-12-06): `Ctrl+F`, `/` y el botón Buscar abren la búsqueda de la vista; la búsqueda mira también el contenedor y la firma (`OrderService` encuentra sus métodos aunque solo se abra el .cpp). El ancho de las tarjetas crece con la fuente del editor (el tope `hrc.maxBlockWidth` se escala), y alternar texto/historia ya no da «Webview is disposed».
- [x] Contribución a la barra de estado (archivo actual / modo de análisis).
- [x] Colores de sintaxis tomados del tema activo (scopes TextMate del JSON del tema; si no se puede leer, paleta Dark+/Light+).
- [x] Lenguajes que faltan: ver la sección 0 (todos hechos).
- [x] «Importar dependencias» en la vista de un archivo (no es el comportamiento por defecto) — `src/dependencies.ts`:
  - Botón junto a Buscar, solo en TS/JS (y Vue/Svelte/Astro), C/C++, protobuf y Rust; alterna con «Quitar dependencias (n)».
  - Menú contextual del explorador «Visualizar como historia horizontal con dependencias» (mismas extensiones, clave `hrc.depsExtensions`).
  - C, C++ y protobuf: al abrir la vista se pregunta si importar (solo si hay algo que importar); «No volver a preguntar» apaga `hrc.askImportDependencies`.
  - Solo dependencias directas: TS imports relativos (1 nivel), `#include "…"` (2), `import "….proto"` (3), Rust `mod` / `use crate|super|self::` (1); máx. 40 archivos de ≤ 512 KB.
  - Busca junto al archivo y hacia arriba sin salir de la carpeta del workspace (sin workspace, solo la carpeta del archivo); nunca hacia abajo.
  - El grafo muestra el archivo completo y, de las dependencias, solo lo que usa directamente más sus contenedores; abrir un bloque importado abre su archivo.
  - `followProtoImports` (vista de carpeta) tampoco sale del workspace; sin workspace solo busca junto al archivo.
- [x] Angular: plantillas de componentes (`src/analyzer/angular.ts`). Por componente, un bloque «Componente · template» (el `template:` en línea o el `.html` de `templateUrl`, que las vistas cargan solas; la vista del componente se actualiza al editar su `.html`), con flechas a los métodos de la clase que usa (`(evento)`, `[prop]`, `{{ }}`, `*ngIf`, `@if`, `@for`, `@let`…), a los componentes hijos por selector, a las directivas de atributo y al `transform` de los pipes. Muestra en `samples/angular`. Los `.html` sueltos no se analizan.
- [x] Páginas HTML (`.html`, en `sfc.ts` como un componente más): bloque «▶ página.html» con flechas a las funciones que llaman los manejadores en línea (`onclick`…), Alpine.js (`@click`, `x-on:`, `x-data`…) y htmx (`hx-on:`), y al código de nivel superior de sus `<script>` («página.html · <script>»). Los `<script src>` locales se cargan solos (`htmlScriptFiles`: `/js/x.js` desde la raíz del workspace, nunca fuera de él; los de CDN no), y en la vista de la página solo se muestra lo que usa de ellos. Un `.html` que es `templateUrl` de Angular sigue siendo su plantilla. Muestra en `samples/html`. No enlaza `getElementById` con elementos ni plantillas de servidor (Jinja, Blade…).
- [x] Plantillas de servidor (`src/analyzer/serverTemplates.ts`): Razor / Blazor (`.cshtml`, `.razor`), Blade (`.blade.php`), Jinja / Django (`.jinja`, `.j2`, `.html` con `{% %}`) y Twig (`.twig`). Cada vista es un bloque «▶ vista» enlazado en las dos direcciones: el método que la muestra (`View()`, `view()`, `render()`, `render_template()`, `template_name`, `$this->render()`) la llama, y ella llama a lo que usa: métodos del `@model` / `@inject` / `@code`, tag helpers y acciones, parciales, view components, componentes Blazor y Blade, rutas con nombre (Laravel, Django, Flask, Symfony), macros, filtros y tags propios. Muestras en `samples/razor`, `samples/blade` y `samples/django`. Limitación: en la vista de un solo archivo solo se ve la plantilla (salvo Blazor con `@code`); el cuadro completo, al visualizar la carpeta.
- [x] «Importar dependencias» también en las plantillas de servidor (`src/templateDeps.ts`): Razor (code-behind, parciales, componentes, tipo de `@model` / `@inject` y su implementación, controlador de la carpeta o los que nombran una vista compartida, view components), Blade (vistas y componentes por nombre, `routes/*.php` y sus controladores, quién llama a `view('esta.vista')`, modelos con los métodos usados) y Jinja / Django / Twig (includes, el código que la renderiza, `urls.py` + views.py, filtros y tags). Por convención y con búsquedas en el workspace (`findFiles`, respeta `hrc.exclude`, como mucho 300 archivos leídos por búsqueda). La vista muestra también quién llama a la plantilla. Menú contextual también en `.blade.php` y `.html`.
- [x] Doce lenguajes más sobre un motor común (`src/analyzer/simpleEngine.ts`: cada dialecto da el enmascarado, las declaraciones con su extensión y cómo se leen sus llamadas; el motor crea los bloques, el «▶ archivo» y resuelve con el resolutor común): Objective-C (`.m`, `.mm`, `.h` con `@interface`; .h y .m unidos, mensajes `[obj sel:x]`), Lua, Groovy, R (R6, S4, S3), VB.NET (sin mayúsculas), F# (sangría, llamadas sin paréntesis), Haskell (clases de tipos e instancias), Erlang (módulos, cláusulas, records, behaviours), Perl (paquetes, `->`), Zig, Julia (despacho múltiple `f(::T)`) y Solidity (contratos, modificadores). Muestras en `samples/<lenguaje>`, verificaciones en `src/test/checks`, caso `lenguajes-nuevos` (código pegado, VB.NET sin mayúsculas, .h de Objective-C). Resaltado de sintaxis y comentarios propios de cada uno en la vista. Pendiente: Haskell/F#/Julia no siguen tipos de variables locales sin anotar; `Mod:f()` de Erlang con módulo en variable solo se resuelve cuando hay un behaviour.
- [x] Inglés y español: la extensión sigue el idioma de VS Code. `package.nls.json` / `package.nls.es.json` para comandos, ajustes y descripción (`sync-languages` escribe la descripción en los dos); `vscode.l10n.t` + `l10n/bundle.l10n.es.json` para los mensajes del host y la barra de estado; la vista recibe el bundle incrustado en el HTML (`src/i18n.ts`, `t()` en `main.js`). El analizador produce sus textos en inglés («top-level code», «(generic)», advertencias) y la vista los traduce al recibir el grafo. Caso `traducciones`: todo texto tiene traducción, sin sobrantes y con los mismos `{n}`.
- [x] Publicación automática: release de GitHub `vX.Y.Z` → `.github/workflows/publish.yml` publica en el VS Code Marketplace por trusted publishing (OIDC, `vsce publish --oidc`, requiere @vscode/vsce 4) y en Open VSX con el secreto `OVSX_PAT`, y adjunta el `.vsix`. package.json con `repository`, `homepage` y `bugs`. Pendiente del dueño: reclamar el namespace `marco-dominguez` en Open VSX tras la primera publicación en el Marketplace.
- [x] Página del Marketplace (0.1.1): icono `media/icon.png` (generado con `scripts/make-icon.mjs`, sin dependencias), README en inglés con `README.es.md` en español, `CHANGELOG.md`, y el flujo de publicación con `--skip-duplicate` en el Marketplace y en Open VSX.
