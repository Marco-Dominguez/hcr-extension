/**
 * Protobuf <-> implementación del servidor gRPC en el código del proyecto. El código generado no se analiza:
 * se reconoce la clase que implementa el servicio por el nombre de la base que genera protoc para cada lenguaje:
 *
 * - Go:      struct que incrusta `pb.UnimplementedOrdersServer` (o métodos sobre un tipo `*OrdersServer`)
 * - Java/Kotlin: `extends OrdersGrpc.OrdersImplBase` / `OrdersGrpcKt.OrdersCoroutineImplBase`
 * - C#:      `: Orders.OrdersBase`
 * - Python:  `class X(orders_pb2_grpc.OrdersServicer)`
 * - Rust (tonic): `impl Orders for X`; TS/Node: `implements IOrdersServer` / `OrdersServer`
 *
 * Cada `rpc` llama al método del mismo nombre (sin distinguir mayúsculas ni `_`) y la clase implementa el servicio.
 */
import { CodeEdge, CodeGraph, CodeNode } from './model';

const norm = (s: string) => s.replace(/_/g, '').toLowerCase();

export function addGrpcImplementations(result: CodeGraph): void {
  const services = result.nodes.filter((n) => n.language === 'protobuf' && n.kind === 'interface');
  if (!services.length) return;
  const classes = result.nodes.filter((n) => n.language !== 'protobuf' && (n.kind === 'class' || n.kind === 'struct' || n.kind === 'record'));
  const members = new Map<string, CodeNode[]>();
  for (const n of result.nodes) {
    if (n.kind !== 'method' && n.kind !== 'function') continue;
    const owner = n.parent ?? (n.label.includes('.') ? `label:${n.language}:${n.label.slice(0, n.label.lastIndexOf('.'))}` : undefined);
    if (owner) members.set(owner, [...(members.get(owner) ?? []), n]);
  }
  const edges: CodeEdge[] = [];
  const has = new Set(result.edges.map((e) => `${e.from}|${e.to}|${e.kind}`));
  const add = (from: string, to: string, kind: CodeEdge['kind'], line: number) => {
    const k = `${from}|${to}|${kind}`;
    if (has.has(k)) return;
    has.add(k);
    edges.push({ from, to, kind, count: 1, line });
  };
  for (const svc of services) {
    const s = svc.name;
    const rpcs = result.nodes.filter((n) => n.parent === svc.id && n.kind === 'method');
    if (!rpcs.length) continue;
    const base = new RegExp(
      `\\b(?:Unimplemented${s}Server|${s}(?:Grpc(?:Kt)?\\s*\\.\\s*${s}(?:Coroutine)?ImplBase|ImplBase|Servicer|Base)|I?${s}Server)\\b|\\bimpl\\s+(?:[\\w:]+::)?${s}\\s+for\\b`,
    );
    for (const c of classes) {
      if (!base.test(c.code.slice(0, 600)) && !(c.language === 'go' && c.name === `${s}Server`)) continue;
      const methods = [...(members.get(c.id) ?? []), ...(members.get(`label:${c.language}:${c.label}`) ?? [])];
      // Rust: los métodos van en `impl Orders for X { … }`, que puede no ser hijo del struct
      if (c.language === 'rust')
        for (const n of result.nodes) if (n.language === 'rust' && n.label.startsWith(`${c.name}.`) && !methods.includes(n)) methods.push(n);
      let linked = false;
      for (const rpc of rpcs) {
        const impl = methods.find((mth) => norm(mth.name) === norm(rpc.name));
        if (impl) {
          add(rpc.id, impl.id, 'call', rpc.line);
          linked = true;
        }
      }
      if (linked) add(c.id, svc.id, 'implements', c.line);
    }
  }
  result.edges.push(...edges);
}
