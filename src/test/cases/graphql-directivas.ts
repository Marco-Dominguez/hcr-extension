/* Caso en línea: GraphQL: directivas y escalares personalizados */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'GraphQL: directivas y escalares personalizados';

export function run() {
  const g = analyze([
    {
      path: 'schema.graphql',
      text: `scalar DateTime
directive @auth(
  requires: Role = ADMIN
) on OBJECT | FIELD_DEFINITION
directive @cached(ttl: Int) on QUERY

enum Role { ADMIN USER }

type Order @auth(requires: USER) {
  id: ID!
  createdAt: DateTime
  total: Float @deprecated(reason: "use amount")
}
type Query { orders: [Order] }
`,
    },
    { path: 'ops.graphql', text: 'query Recent @cached(ttl: 60) {\n  orders { createdAt }\n}\n' },
  ]);
  expectEdge(g, 'Order', 'DateTime', 'uses');
  expectEdge(g, 'Order', '@auth', 'uses');
  expectEdge(g, '@auth', 'Role', 'uses');
  expectEdge(g, 'query Recent', '@cached', 'uses');
  check(!g.nodes.some((n) => n.label === '@deprecated'), '@deprecated (de GraphQL) no tiene bloque');
}
