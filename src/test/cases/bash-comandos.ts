/* Caso en línea: Bash: comandos externos usados por función */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'Bash: comandos externos en la firma';

export function run() {
  const g = analyze([
    {
      path: 'ship.sh',
      text: `log() { echo "$*"; }
ship() {
  local tag=v1
  log "building"
  if git diff --quiet; then
    docker build -t app:$tag . | tee build.log
  fi
  npm run test && kubectl apply -f k8s/
}
`,
    },
  ]);
  const sig = g.nodes.find((n) => n.label === 'ship')?.signature ?? '';
  check(/usa: git, docker, tee, npm, kubectl$/.test(sig), `ship usa git, docker, tee, npm, kubectl («${sig}»)`);
  check(!/usa:/.test(g.nodes.find((n) => n.label === 'log')?.signature ?? ''), 'log no usa comandos externos');
}
