/* Caso en línea: Protobuf: extend y opciones personalizadas */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Protobuf: extend y opciones personalizadas';

export function run() {
  const g = analyze([
    {
      path: 'opts.proto',
      text: `syntax = "proto2";
package shop;
import "google/protobuf/descriptor.proto";

message Rule { optional int32 min = 1; }
extend google.protobuf.FieldOptions {
  optional Rule rule = 50001;
}
extend google.protobuf.MethodOptions {
  optional string audit = 50002;
}

message Note { optional string text = 1; }
message Order {
  optional int32 qty = 1 [(rule).min = 1];
  extensions 100 to 199;
}
extend Order {
  optional Note note = 100;
}
service Orders {
  rpc Place(Order) returns (Order) {
    option (shop.audit) = "orders";
  }
}
`,
    },
  ]);
  expectEdge(g, 'extend Order', 'Order', 'uses');
  expectEdge(g, 'extend Order', 'Note', 'uses');
  expectEdge(g, 'extend google.protobuf.FieldOptions', 'Rule', 'uses');
  expectEdge(g, 'Order', 'extend google.protobuf.FieldOptions', 'uses');
  expectEdge(g, 'Orders.Place', 'extend google.protobuf.MethodOptions', 'uses');
}
