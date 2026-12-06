/* Caso en línea: Protobuf: paquetes e imports */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'Protobuf: resolución por paquete';

export function run() {
  const g = analyze([
    { path: 'common/money.proto', text: 'syntax = "proto3";\npackage shop.common;\nmessage Money { int64 cents = 1; }\nmessage Timestamp { int64 s = 1; }\n' },
    { path: 'billing/money.proto', text: 'syntax = "proto3";\npackage billing;\nmessage Money { string iso = 1; }\n' },
    {
      path: 'orders/order.proto',
      text: `syntax = "proto3";
package shop.orders;
import "common/money.proto";
import "google/protobuf/timestamp.proto";
message Order {
  common.Money total = 1;
  billing.Money invoiced = 2;
  google.protobuf.Timestamp created = 3;
}
`,
    },
  ]);
  const uses = (from: string, to: string, file: string) =>
    g.edges.some((e) => {
      const a = g.nodes.find((n) => n.id === e.from);
      const b = g.nodes.find((n) => n.id === e.to);
      return e.kind === 'uses' && a?.label === from && b?.label === to && b.file === file;
    });
  check(uses('Order', 'Money', 'common/money.proto'), 'common.Money -> shop.common.Money (paquete padre)');
  check(uses('Order', 'Money', 'billing/money.proto'), 'billing.Money -> billing.Money');
  check(!uses('Order', 'Timestamp', 'common/money.proto'), 'google.protobuf.Timestamp no cae en un Timestamp propio');
}
