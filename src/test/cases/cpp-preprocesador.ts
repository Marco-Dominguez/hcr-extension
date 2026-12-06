/* Caso en línea: C/C++: macros e #ifdef */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'C/C++: macros con parámetros, macros que generan funciones e #ifdef';

export function run() {
  const g = analyze([
    {
      path: 'geo.c',
      text: `#include <stdio.h>
#define SQUARE(x) ((x) * (x))
#define LOG_CALL(msg) \\
    log_message(msg)
#define DEFINE_GETTER(field) int get_##field() { return g_##field; }

static int g_width = 2, g_height = 3;
void log_message(const char* m) { puts(m); }
DEFINE_GETTER(width)
DEFINE_GETTER(height)
int area() { LOG_CALL("area"); return SQUARE(get_width()) * get_height(); }

#ifdef USE_FAST
int compute(int a) {
  if (a > 0) {
#else
int compute(int a) {
  if (a < 0) {
#endif
    return helper(a);
  }
  return 0;
}
#if 0
int dead() { return helper(1); }
#endif
int helper(int a) { return a; }
`,
    },
  ]);
  expectEdge(g, 'area', 'SQUARE', 'call');
  expectEdge(g, 'area', 'LOG_CALL', 'call');
  expectEdge(g, 'LOG_CALL', 'log_message', 'call');
  expectEdge(g, 'area', 'get_width', 'call');
  expectEdge(g, 'area', 'get_height', 'call');
  expectEdge(g, 'get_width', 'DEFINE_GETTER', 'uses');
  expectEdge(g, 'compute', 'helper', 'call');
  check(g.nodes.filter((n) => n.label === 'compute').length === 1, '#ifdef con llaves desbalanceadas: compute una sola vez');
  check(!g.nodes.some((n) => n.label === 'dead'), '#if 0 no se dibuja');
  check(g.nodes.some((n) => n.label === 'helper'), 'helper sigue apareciendo tras el #if 0');
}
