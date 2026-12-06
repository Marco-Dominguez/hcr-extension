/* Caso en línea: Bash: `source` decide qué definición se usa */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'Bash: source elige la definición cargada';

export function run() {
  const g = analyze([
    { path: 'lib/log.sh', text: 'log() {\n  echo "[lib] $*"\n}\n' },
    { path: 'tools/log.sh', text: 'log() {\n  echo "[tools] $*"\n}\n' },
    { path: 'lib/common.sh', text: 'source "$(dirname "$0")/log.sh"\n' },
    { path: 'app.sh', text: '. ./tools/log.sh\nstart() {\n  log "start"\n}\n' },
    { path: 'job.sh', text: 'source lib/common.sh\nrun_job() {\n  log "job"\n}\n' },
  ]);
  const calls = (from: string, file: string) =>
    g.edges.some((e) => {
      const a = g.nodes.find((n) => n.id === e.from);
      const b = g.nodes.find((n) => n.id === e.to);
      return e.kind === 'call' && a?.label === from && b?.label === 'log' && b.file === file;
    });
  check(calls('start', 'tools/log.sh') && !calls('start', 'lib/log.sh'), 'start -call-> log [tools/log.sh]');
  check(calls('run_job', 'lib/log.sh') && !calls('run_job', 'tools/log.sh'), 'run_job -call-> log [lib/log.sh]');
}
