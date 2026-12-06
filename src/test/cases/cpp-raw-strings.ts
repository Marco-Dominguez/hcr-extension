/* Caso en línea: C++: raw strings y separadores de dígitos */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'C++: raw strings R"(…)" y 1\'000\'000 no rompen el enmascarado';

export function run() {
  const g = analyze([
    {
      path: 'queries.cpp',
      text: `#include <string>
void save(const std::string& q) {}
std::string build() {
  std::string q = R"sql(SELECT "name", '{' FROM t WHERE x = ")" )sql";
  std::string json = R"({"a": [1, 2], "b": "}"})";
  long big = 1'000'000;
  save(q);
  return q;
}
void after() { save(build()); }
`,
    },
  ]);
  check(g.nodes.some((n) => n.label === 'after'), 'la función que sigue al raw string existe');
  expectEdge(g, 'build', 'save', 'call');
  expectEdge(g, 'after', 'build', 'call');
  expectEdge(g, 'after', 'save', 'call');
}
