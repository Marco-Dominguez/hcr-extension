/* Caso en línea: SQL: sobrecargas de funciones */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'SQL: sobrecargas por número de parámetros';

export function run() {
  const g = analyze([
    {
      path: 'fn.sql',
      text: `CREATE FUNCTION price(p_id INT) RETURNS NUMERIC AS $$ SELECT 1 $$ LANGUAGE sql;
CREATE FUNCTION price(p_id INT, p_currency TEXT) RETURNS NUMERIC AS $$ SELECT 2 $$ LANGUAGE sql;
CREATE FUNCTION one_arg() RETURNS NUMERIC AS $$ SELECT price(1) $$ LANGUAGE sql;
CREATE FUNCTION two_args() RETURNS NUMERIC AS $$ SELECT price(1, 'EUR') $$ LANGUAGE sql;
`,
    },
  ]);
  const target = (from: string) => {
    const e = g.edges.find((x) => x.kind === 'call' && g.nodes.find((n) => n.id === x.from)?.label === from);
    return g.nodes.find((n) => n.id === e?.to);
  };
  check(target('one_arg')?.line === 0, `price(1) -> la versión de 1 parámetro (línea ${(target('one_arg')?.line ?? -1) + 1})`);
  check(target('two_args')?.line === 1, `price(1, 'EUR') -> la versión de 2 parámetros (línea ${(target('two_args')?.line ?? -1) + 1})`);
}
