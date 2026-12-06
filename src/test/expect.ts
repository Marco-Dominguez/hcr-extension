/* Ayudantes de verificación compartidos por las pruebas */
import { analyze } from '../analyzer';

export type Graph = ReturnType<typeof analyze>;

export const state = { failed: 0 };

export function check(ok: boolean, message: string) {
  console.log(`${ok ? '  ✔' : '  ✘'} ${message}`);
  if (!ok) state.failed++;
}

export function expectEdge(g: Graph, from: string, to: string, kind: string) {
  const byLabel = new Map(g.nodes.map((n) => [n.id, n.label]));
  check(g.edges.some((e) => byLabel.get(e.from) === from && byLabel.get(e.to) === to && e.kind === kind), `${from} -${kind}-> ${to}`);
}

export function expectNoEdge(g: Graph, from: string, to: string, kind: string) {
  const byLabel = new Map(g.nodes.map((n) => [n.id, n.label]));
  check(!g.edges.some((e) => byLabel.get(e.from) === from && byLabel.get(e.to) === to && e.kind === kind), `sin ${from} -${kind}-> ${to}`);
}

/** Arista de llamada hacia el nodo con esa etiqueta cuya firma contiene `sig` (para sobrecargas). */
function hasSig(g: Graph, from: string, to: string, sig: string) {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  return g.edges.some((e) => e.kind === 'call' && byId.get(e.from)?.label === from && byId.get(e.to)?.label === to && byId.get(e.to)!.signature.includes(sig));
}

export function expectEdgeSig(g: Graph, from: string, to: string, sig: string) {
  check(hasSig(g, from, to, sig), `${from} -call-> ${to} [${sig}]`);
}

export function expectNoEdgeSig(g: Graph, from: string, to: string, sig: string) {
  check(!hasSig(g, from, to, sig), `sin ${from} -call-> ${to} [${sig}]`);
}
