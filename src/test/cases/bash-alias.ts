/* Caso en línea: Bash: alias y funciones anidadas */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Bash: alias y funciones anidadas';

export function run() {
  const g = analyze([
    {
      path: 'tools.sh',
      text: `deploy() { echo deploy; }
status() { echo ok; }
alias dp='deploy --prod'

setup() {
  helper() {
    status
  }
  helper
}

release() {
  dp
}
`,
    },
  ]);
  expectEdge(g, 'release', 'deploy', 'call');
  expectEdge(g, 'setup', 'helper', 'call');
  expectEdge(g, 'helper', 'status', 'call');
  expectNoEdge(g, 'setup', 'status', 'call');
}
