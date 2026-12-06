/* Caso en línea: Go: goroutines y defer */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = "Go: goroutines y defer";

export function run() {
  const g = analyze([
    {
      path: 'w.go',
      text: `package main

func worker(n int) {}
func cleanup() {}
func run() {
	defer cleanup()
	go worker(1)
}`,
    },
  ]);
  const byId = new Map(g.nodes.map((n) => [n.id, n.label]));
  const modeOf = (to: string) => g.edges.find((e) => byId.get(e.from) === 'run' && byId.get(e.to) === to)?.mode;
  for (const [to, mode] of [['worker', 'go'], ['cleanup', 'defer']] as const) {
    check(modeOf(to) === mode, `run -call-> ${to} (${mode})`);
  }
}
