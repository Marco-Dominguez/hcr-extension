/* Caso en línea: GraphQL: selección sobre uniones e interfaces sin `... on` */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'GraphQL: uniones e interfaces sin ... on';

export function run() {
  const g = analyze([
    {
      path: 'schema.graphql',
      text: `interface Node { id: ID! }
type Order implements Node { id: ID! total: Float }
type Customer implements Node { id: ID! name: String }
type Invoice { id: ID! }
union SearchResult = Order | Invoice
type Query {
  node(id: ID!): Node
  search(q: String): [SearchResult]
}
`,
    },
    {
      path: 'ops.graphql',
      text: `query ById { node(id: "1") { id } }
query Find { search(q: "x") { __typename ... on Order { total } } }
`,
    },
  ]);
  expectEdge(g, 'query ById', 'Order', 'uses');
  expectEdge(g, 'query ById', 'Customer', 'uses');
  expectEdge(g, 'query Find', 'Order', 'uses');
  expectNoEdge(g, 'query Find', 'Invoice', 'uses');
}
