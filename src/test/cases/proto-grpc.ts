/* Caso en línea: Protobuf: rpc -> implementación del servidor gRPC */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Protobuf: rpc enlazado con su implementación gRPC';

export function run() {
  const g = analyze([
    {
      path: 'orders.proto',
      text: 'syntax = "proto3";\nmessage Req { string id = 1; }\nmessage Res { string id = 1; }\nservice Orders {\n  rpc GetOrder(Req) returns (Res);\n  rpc ListOrders(Req) returns (Res);\n}\n',
    },
    {
      path: 'server/server.go',
      text: `package server

type ordersServer struct {
	pb.UnimplementedOrdersServer
}

func (s *ordersServer) GetOrder(ctx context.Context, r *pb.Req) (*pb.Res, error) { return nil, nil }
`,
    },
    {
      path: 'OrdersService.java',
      text: `public class OrdersService extends OrdersGrpc.OrdersImplBase {
  @Override
  public void getOrder(Req req, StreamObserver<Res> obs) { }
  @Override
  public void listOrders(Req req, StreamObserver<Res> obs) { }
}
`,
    },
    {
      path: 'server.py',
      text: `class OrdersServicer(orders_pb2_grpc.OrdersServicer):
    def ListOrders(self, request, context):
        return None
`,
    },
    { path: 'Other.java', text: 'public class Other {\n  public void getOrder() { }\n}\n' },
  ]);
  expectEdge(g, 'Orders.GetOrder', 'ordersServer.GetOrder', 'call');
  expectEdge(g, 'Orders.GetOrder', 'OrdersService.getOrder', 'call');
  expectEdge(g, 'Orders.ListOrders', 'OrdersService.listOrders', 'call');
  expectEdge(g, 'Orders.ListOrders', 'OrdersServicer.ListOrders', 'call');
  expectEdge(g, 'OrdersService', 'Orders', 'implements');
  expectNoEdge(g, 'Orders.GetOrder', 'Other.getOrder', 'call');
}
