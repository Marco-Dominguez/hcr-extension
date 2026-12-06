/* Caso en línea: Bash: llamadas indirectas con el nombre escrito tal cual */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Bash: llamadas por variable, eval y trap';

export function run() {
  const g = analyze([
    {
      path: 'run.sh',
      text: `#!/usr/bin/env bash
build() { echo build; }
deploy() { echo deploy; }
cleanup() { rm -rf /tmp/x; }
notify() { echo notify; }

main() {
  trap cleanup EXIT
  local step=build
  "$step" --fast
  eval "deploy prod"
  echo notify
  "$@"
}
main "$@"
`,
    },
  ]);
  expectEdge(g, 'main', 'cleanup', 'call');
  expectEdge(g, 'main', 'build', 'call');
  expectEdge(g, 'main', 'deploy', 'call');
  expectNoEdge(g, 'main', 'notify', 'call');
}
