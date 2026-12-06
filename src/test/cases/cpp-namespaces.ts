/* Caso en línea: C++: namespaces, using y alias */
import { analyze } from '../../analyzer';
import { check, expectEdge, expectNoEdge } from '../expect';

export const title = 'C++: clases homónimas en namespaces distintos, using y alias';

export function run() {
  const g = analyze([
    { path: 'audit/logger.hpp', text: 'namespace audit {\nclass Logger { public: void write() {} };\n}\n' },
    { path: 'net/logger.hpp', text: 'namespace net {\nclass Logger { public: void write() {} void flush() {} };\n}\n' },
    {
      path: 'app.cpp',
      text: `namespace app {
namespace al = audit;
using Fast = net::Logger;
class Service {
  audit::Logger log_;
public:
  void run(net::Logger& n) { log_.write(); n.write(); }
  void other() { al::Logger l; l.write(); Fast f; f.flush(); }
};
}
using namespace net;
void standalone() { Logger x; x.write(); }
`,
    },
  ]);
  check(g.nodes.some((n) => n.label === 'audit::Logger') && g.nodes.some((n) => n.label === 'net::Logger'), 'las dos Logger se rotulan con su namespace');
  expectEdge(g, 'Service::run', 'audit::Logger::write', 'call');
  expectEdge(g, 'Service::run', 'net::Logger::write', 'call');
  expectEdge(g, 'Service::other', 'audit::Logger::write', 'call');
  expectEdge(g, 'Service::other', 'net::Logger::flush', 'call');
  expectNoEdge(g, 'Service::other', 'net::Logger::write', 'call');
  expectEdge(g, 'standalone', 'net::Logger::write', 'call');
  expectNoEdge(g, 'standalone', 'audit::Logger::write', 'call');

  // solo el .cpp (la clase está en un .h que no se analiza): los métodos conservan `Clase::método`
  const solo = analyze([{ path: 'shop.cpp', text: 'namespace shop {\nvoid OrderService::process() { reserve(); }\nvoid OrderService::reserve() {}\n}\n' }]);
  check(solo.nodes.some((n) => n.label === 'OrderService::process'), 'sin la cabecera, el método se rotula OrderService::process');
}
