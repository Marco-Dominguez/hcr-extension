# Pendientes

Mejoras planeadas para HCR – Horizontal Code Reader. Marca con `[x]` lo que se vaya terminando.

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

## 3. No resoluble (solo aproximable)

Código que decide en tiempo de ejecución a qué método llama. Ni un compilador puede saberlo sin ejecutar el programa:

- PHP: `$this->$nombre()`, `__call`, `call_user_func`.
- Java / C#: reflexión (`method.invoke`, `GetMethod(...)`).
- Inyección de dependencias configurada al arrancar la aplicación.

Lo más que se puede hacer es mostrar todas las opciones posibles, como ya ocurre con las interfaces
(se marcan todas sus implementaciones).

## 4. Organización del código

- [ ] Separar `src/analyzer/csharpAnalyzer.ts`, que hoy contiene C#, Java, Dart y PHP:
  - `braceParser.ts`: el motor común (bloques por llaves, tipos, miembros, resolución de llamadas).
  - `csharpAnalyzer.ts`, `javaAnalyzer.ts`, `dartAnalyzer.ts`, `phpAnalyzer.ts`: cada uno con su enmascarado,
    su forma de cabeceras y sus reglas propias (constructores, `$this->`, getters…), sin `if (lenguaje === …)` en el motor.
  - Pruebas por lenguaje en archivos separados.

## 5. Otros pendientes de la vista

- [ ] Verificar dentro de VS Code que `Ctrl+F` llega al webview y que el ancho de las tarjetas usa la fuente del editor.
- [ ] Contribución a la barra de estado (archivo actual / modo de análisis).
- [ ] Colores de sintaxis tomados del tema activo.
- [ ] Más lenguajes de dificultad media: Kotlin, Ruby, Rust, Elixir, Swift; y de datos: SQL, Bash/PowerShell, GraphQL, Protobuf.
