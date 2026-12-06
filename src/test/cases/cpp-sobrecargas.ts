/* Caso en línea: C++: sobrecargas y operadores */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'C++: sobrecargas por argumentos y operadores sobrecargados';

export function run() {
  const g = analyze([
    {
      path: 'money.cpp',
      text: `#include <string>
#include <ostream>
class Money {
public:
  Money() {}
  Money(long cents) {}
  Money(const std::string& text) {}
  Money operator+(const Money& o) const { return Money(); }
  bool operator==(const Money& o) const { return true; }
  long operator[](int i) const { return 0; }
};
std::ostream& operator<<(std::ostream& os, const Money& m) { return os; }
struct Adder { int operator()(int x) const { return x; } };

void log(int code) {}
void log(const std::string& msg) {}
void log(const std::string& msg, int level) {}

void demo(std::ostream& out) {
  Money a(150);
  Money b("1.50");
  Money c = a + b;
  if (a == b) { log("same"); }
  log(42);
  log("x", 2);
  long first = c[0];
  out << c;
  Adder add;
  add(3);
}
`,
    },
  ]);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const lineOf = (n: { line: number }) => n.line + 1;
  const targets = (label: string, line: number) =>
    g.edges
      .filter((e) => e.kind === 'call' && byId.get(e.from)?.label === 'demo' && e.line === line - 1 && byId.get(e.to)?.label === label)
      .map((e) => lineOf(byId.get(e.to)!));
  const one = (label: string, callLine: number, defLine: number, msg: string) => {
    const t = targets(label, callLine);
    check(t.length === 1 && t[0] === defLine, `${msg} (va a la línea ${t.join(', ') || '—'})`);
  };
  one('Money::constructor', 20, 6, 'Money a(150) -> Money(long)');
  one('Money::constructor', 21, 7, 'Money b("1.50") -> Money(const std::string&)');
  one('Money::operator+', 22, 8, 'a + b -> Money::operator+');
  one('Money::operator==', 23, 9, 'a == b -> Money::operator==');
  one('log', 23, 16, 'log("same") -> log(const std::string&)');
  one('log', 24, 15, 'log(42) -> log(int)');
  one('log', 25, 17, 'log("x", 2) -> log(string, int)');
  one('Money::operator[]', 26, 10, 'c[0] -> Money::operator[]');
  one('operator<<', 27, 12, 'out << c -> operator<<(ostream&, const Money&)');
  one('Adder::operator()', 29, 13, 'add(3) -> Adder::operator()');
}
