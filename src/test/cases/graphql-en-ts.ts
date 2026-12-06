/* Caso en línea: GraphQL dentro de gql`…` en TS */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'GraphQL: esquema y operaciones en gql`…` de TS/JS';

export function run() {
  const g = analyze([
    {
      path: 'src/schema.ts',
      text: `import { gql } from 'graphql-tag';

export interface Order { id: string }

export const typeDefs = gql\`
  type Order {
    id: ID!
    customer: Customer
  }
  type Customer { name: String }
  type Query { orders: [Order!]! }
\`;
`,
    },
    {
      path: 'src/orders.tsx',
      text: `const ORDERS = gql\`
  query GetOrders {
    orders { id customer { name } }
  }
\`;
export function useOrders() { return useQuery(ORDERS); }
`,
    },
  ]);
  expectEdge(g, 'Order', 'Customer', 'uses');
  expectEdge(g, 'query GetOrders', 'Customer', 'uses');
  const gq = g.nodes.find((n) => n.label === 'Order' && n.language === 'graphql');
  check(!!gq && gq.file === 'src/schema.ts' && gq.line === 5, 'tipo Order de GraphQL en src/schema.ts, línea 6');
  check(g.nodes.some((n) => n.label === 'Order' && n.language === 'typescript'), 'la interfaz Order de TS sigue ahí');
  check(new Set(g.nodes.map((n) => n.id)).size === g.nodes.length, 'ids únicos');
}
