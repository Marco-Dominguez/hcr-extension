/* Caso en línea: GraphQL: operaciones -> resolvers de TS (estilo Apollo) */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'GraphQL: operaciones enlazadas con resolvers de TS';

export function run() {
  const g = analyze([
    { path: 'schema.graphql', text: 'type Order { id: ID! }\ntype Query { orders(q: String): [Order] order(id: ID!): Order }\ntype Mutation { placeOrder(id: ID!): Order }\n' },
    { path: 'ops.graphql', text: 'query List { orders(q: "a") { id } }\nmutation Place { placed: placeOrder(id: "1") { id } }\n' },
    {
      path: 'resolvers.ts',
      text: `export const resolvers = {
  Query: {
    orders: async (_: unknown, args: { q: string }) => findOrders(args.q),
    order(_: unknown, { id }: { id: string }) {
      return findOrder(id);
    },
  },
  Mutation: {
    placeOrder: (_: unknown, { id }: { id: string }) => place(id),
  },
};
function findOrders(q: string) { return []; }
function findOrder(id: string) { return null; }
function place(id: string) { return null; }
`,
    },
  ]);
  expectEdge(g, 'query List', 'Query.orders', 'call');
  expectEdge(g, 'Query.orders', 'findOrders', 'call');
  expectEdge(g, 'Query.order', 'findOrder', 'call');
  expectEdge(g, 'mutation Place', 'Mutation.placeOrder', 'call');
  expectEdge(g, 'Mutation.placeOrder', 'place', 'call');
  const r = g.nodes.find((n) => n.label === 'Query.order');
  check(r?.line === 3 && r.endLine === 5, `Query.order en las líneas 4-6 (${r?.line}-${r?.endLine})`);
}
