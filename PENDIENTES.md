# Pendientes

Mejoras planeadas para HCR – Horizontal Code Reader. Marca con `[x]` lo que se vaya terminando.

## 0. Lenguajes

Soportados desde el inicio: **TypeScript**, **JavaScript**, **C#** y **Python**.

### Backend

| Hecho | Lenguaje | Uso típico | Dificultad |
|:---:|---|---|---|
| [x] | **Java** | Spring, empresarial | Baja: sintaxis casi igual a C#, se reutiliza el motor común |
| [ ] | **Kotlin** | Spring, Android, Ktor | Media: funciones de extensión, lambdas y propiedades |
| [x] | **Go** | APIs, microservicios | Baja: sintaxis simple, métodos con receptor explícito |
| [x] | **PHP** | Laravel, WordPress, Symfony | Baja–media: `$this->`, `::`, namespaces |
| [ ] | **Ruby** | Rails | Media: llamadas sin paréntesis y mucha metaprogramación |
| [ ] | **Rust** | Servicios de alto rendimiento | Media: `impl`, traits, macros |
| [ ] | **C / C++** | Sistemas, módulos nativos | Alta: headers, plantillas y sobrecargas |
| [ ] | **Scala** | Akka, Play, datos | Alta: sintaxis muy flexible |
| [ ] | **Elixir** | Phoenix | Media: módulos y pipes `\|>` |
| [x] | **Dart** | Flutter (móvil y web) | Baja: muy parecido a Java/TS |
| [ ] | **Swift** | iOS, Vapor | Media |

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
| [ ] | **SQL** (procedimientos, funciones) | Qué procedimiento llama a cuál y qué tablas usa | Media |
| [x] | **Bash / PowerShell** | Funciones y llamadas en scripts de despliegue | Baja |
| [x] | **GraphQL** | Tipos y relaciones del esquema (solo el carril de datos) | Baja |
| [x] | **Protobuf** | Mensajes y servicios | Baja |

## 1. Resolución exacta con las extensiones de lenguaje de VS Code (prioridad alta)

Hoy los analizadores de C#, Java, Go, PHP, Dart y Python son heurísticos: leen el texto y adivinan a qué apunta cada llamada.
VS Code ya entiende el código gracias a las extensiones de cada lenguaje (Java de Red Hat, gopls, Intelephense,
Dart/Flutter, C# Dev Kit, Pylance), y otras extensiones pueden pedirle esa información con comandos.

- [ ] Usar la jerarquía de llamadas: `vscode.prepareCallHierarchy` + `vscode.provideOutgoingCalls` / `vscode.provideIncomingCalls`.
- [ ] Usar `vscode.executeDefinitionProvider` para resolver tipos de campos, parámetros y receptores.
- [ ] Usar `vscode.executeDocumentSymbolProvider` para obtener clases, métodos y rangos exactos.
- [ ] Respaldo: si no hay extensión del lenguaje (o aún está indexando), usar el analizador heurístico actual.
- [ ] Indicar en la vista qué modo se usó (exacto o aproximado) y quitar «· aprox.» de las aristas exactas.
- [ ] Mostrar progreso y permitir cancelar en carpetas grandes (es una consulta por llamada).
- [ ] Guardar en caché los resultados por archivo y versión del documento.

Limitación conocida: no sirve para código pegado (no está en un proyecto), ahí seguirá el modo aproximado.

## 2. Mejoras por lenguaje (modo heurístico)

### Java
- [ ] Distinguir sobrecargas por número de argumentos y, si se puede, por tipo.
- [ ] Clases anónimas y lambdas asignadas a interfaces funcionales.
- [ ] Resolver imports entre paquetes cuando hay clases con el mismo nombre.

### Go
- [ ] Analizar el módulo completo (`go.mod`) y seguir llamadas entre paquetes propios (`pkg.Func()`).
- [ ] Dejar fuera a propósito la biblioteca estándar (`fmt`, `errors`, …) para no llenar el lienzo.
- [ ] Goroutines (`go f()`) y `defer f()` como llamadas con una marca visual.
- [ ] Genéricos: métodos de tipos con parámetros de tipo.

### PHP
- [ ] Aprovechar stubs de Intelephense o de `laravel-ide-helper` para la «magia» de Laravel (Eloquent, facades).
- [ ] Traits: incluir sus métodos en las clases que los usan (`use MiTrait;`).
- [ ] Resolver `use` con alias (`use App\Foo as Bar;`).
- [ ] Código mezclado con HTML (plantillas `.php` y `.phtml`).

### Dart / Flutter
- [ ] Probar con proyectos reales de Flutter.
- [ ] Mostrar el árbol de widgets de `build()` como un bloque, igual que el «template» de Vue.
- [ ] Métodos de extensión (`extension X on Y`) resueltos desde el tipo extendido.
- [ ] Getters/setters con cuerpo de bloque y `setState`.

### C# / Python
- [ ] Sobrecargas en C#.
- [ ] Decoradores y `@property` en Python.

### Bash
- [ ] Llamadas dinámicas: `$cmd args`, `eval "…"`, `"$@"` no se pueden resolver (solo se dibujan nombres escritos tal cual).
- [ ] `source otro.sh` / `. otro.sh`: hoy las funciones se buscan por nombre en todos los archivos analizados, sin respetar qué archivo se cargó ni el orden.
- [ ] Alias (`alias x=…`) y funciones definidas dentro de otras funciones.
- [ ] Los comandos externos (`npm`, `git`, `docker`) no se dibujan; podría mostrarse una lista de comandos usados por función.

### PowerShell
- [ ] Llamadas dinámicas: `& $scriptBlock`, `Invoke-Expression`, `Invoke-Command` no se resuelven.
- [ ] Módulos (`Import-Module`, `.psm1` con `Export-ModuleMember`): las funciones se buscan por nombre en todos los archivos.
- [ ] Variables sin tipo explícito: `$x.Metodo()` solo se resuelve si `$x` viene de `[Tipo]::new()`, `New-Object` o un parámetro `[Tipo]$x`.
- [ ] Un nombre de función usado como argumento (`Write-Host Get-Order`) puede contarse como llamada.

### GraphQL
- [ ] Las directivas (`@auth`, `@deprecated`) y los escalares personalizados no se dibujan.
- [ ] Operaciones con selección sobre uniones/interfaces sin `... on Tipo` no saben a qué tipo concreto apuntan.
- [ ] Esquemas definidos en código (SDL dentro de strings `gql\`…\`` en TS/JS) no se analizan; solo archivos `.graphql` / `.gql`.
- [ ] Unir operaciones con los resolvers del backend (requiere entender el framework: Apollo, Hot Chocolate, graphql-go…).

### Protobuf
- [ ] Los `import` no se siguen: los tipos de otros `.proto` solo se conectan si esos archivos también se analizan.
- [ ] Opciones personalizadas (`option (x) = …`) y `extend` de proto2 se leen solo como campos.
- [ ] Unir los `rpc` con su implementación en el servidor (código generado).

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
- [ ] Pruebas por lenguaje en archivos separados (hoy están todas en `src/test/run.ts`).

## 5. Otros pendientes de la vista

- [ ] Verificar dentro de VS Code que `Ctrl+F` llega al webview y que el ancho de las tarjetas usa la fuente del editor.
- [ ] Contribución a la barra de estado (archivo actual / modo de análisis).
- [ ] Colores de sintaxis tomados del tema activo.
- [ ] Lenguajes que faltan: ver la sección 0.
