/* Caso en línea: C++: punteros a función, callbacks y macros de prueba */
import { analyze } from '../../analyzer';
import { check, expectEdge, expectNoEdge } from '../expect';

export const title = 'C++: funciones pasadas como valor y TEST(...) como bloques de prueba';

export function run() {
  const g = analyze([
    {
      path: 'ui.cpp',
      text: `#include <functional>
#include <algorithm>
#include <vector>
bool by_price(int a, int b) { return a < b; }
void on_click() {}
void notify(int code) {}
int counter() { return 0; }
struct Button { std::function<void()> handler; void press() { handler(); } };
class Sorter { public: bool cmp(int a, int b) { return a < b; } };
void setup(Button& b, std::vector<int>& v) {
  b.handler = on_click;
  std::sort(v.begin(), v.end(), by_price);
  void (*fp)(int) = &notify;
  auto m = &Sorter::cmp;
  int counter = 0;
}
auto pick() { return by_price; }
`,
    },
    {
      path: 'ui_test.cpp',
      text: `TEST(ButtonTest, Press) {
  Button b;
  b.press();
}
TEST_CASE("sorting works", "[sort]") {
  by_price(1, 2);
}
`,
    },
  ]);
  expectEdge(g, 'setup', 'on_click', 'call');
  expectEdge(g, 'setup', 'by_price', 'call');
  expectEdge(g, 'setup', 'notify', 'call');
  expectEdge(g, 'setup', 'Sorter::cmp', 'call');
  expectNoEdge(g, 'setup', 'counter', 'call');
  expectEdge(g, 'pick', 'by_price', 'call');
  check(!g.nodes.some((n) => n.label === 'TEST'), 'TEST(...) no se dibuja como una función TEST');
  expectEdge(g, 'TEST(ButtonTest, Press)', 'Button::press', 'call');
  expectEdge(g, 'TEST_CASE("sorting works", "[sort]")', 'by_price', 'call');
}
