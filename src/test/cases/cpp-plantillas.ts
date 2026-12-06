/* Caso en línea: C++: plantillas */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'C++: llamadas a través de T y especializaciones de plantillas';

export function run() {
  const g = analyze([
    {
      path: 'shapes.hpp',
      text: `struct Circle { void draw() {} double area() { return 1; } };
struct Square { void draw() {} double area() { return 4; } };
class Widget { public: virtual void paint() = 0; };
class Button : public Widget { public: void paint() override {} };

template<typename T>
void render(T& shape) { shape.draw(); }

template<class T>
class Box {
  T item_;
public:
  double measure() { return this->item_.area(); }
  static T make() { return T::create(); }
};

template<class T>
class Box<T*> {
public:
  Box() {}
  double measure() { return 0; }
};

template<>
void render<int>(int& x) {}

template<Widget W>
void show(W& w) { w.paint(); }
`,
    },
  ]);
  expectEdge(g, 'render', 'Circle::draw', 'call');
  expectEdge(g, 'render', 'Square::draw', 'call');
  expectEdge(g, 'Box::measure', 'Circle::area', 'call');
  expectEdge(g, 'Box::measure', 'Square::area', 'call');
  expectEdge(g, 'Box<T*>', 'Box', 'extends');
  check(g.nodes.some((n) => n.label === 'Box<T*>::measure'), 'el método de la especialización cuelga de Box<T*>');
  check(g.nodes.some((n) => n.label === 'Box<T*>::constructor'), 'constructor de la especialización');
  check(g.nodes.filter((n) => n.label === 'render').length === 2, 'render y su especialización render<int>');
  expectEdge(g, 'show', 'Button::paint', 'call');
}
