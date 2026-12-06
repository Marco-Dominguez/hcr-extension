/* Verificaciones de samples/shell */
import { Graph, expectEdge, expectNoEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'build', 'log', 'call');
  expectEdge(g, 'run_tests', 'fail', 'call');
  expectEdge(g, 'fail', 'log', 'call');
  expectEdge(g, 'publish', 'current_version', 'call');
  expectEdge(g, '▶ deploy.sh', 'build', 'call');
  expectEdge(g, '▶ deploy.sh', 'publish', 'call');
  expectNoEdge(g, 'publish', 'build', 'call'); // "build" dentro del heredoc no es una llamada
}
