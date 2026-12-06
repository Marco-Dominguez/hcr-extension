/* Caso en línea: Elixir: import sin calificar */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Elixir: import con only y except';

export function run() {
  const g = analyze([
    {
      path: 'lib/util.ex',
      text: `defmodule Util.Money do
  def format(c), do: c
  def round_up(c), do: c
end

defmodule Util.Text do
  def format(s), do: s
  def slug(s), do: s
end

defmodule Shop do
  import Util.Money, only: [format: 1]
  import Util.Text, except: [format: 1]

  def label(p), do: format(p) <> slug("x")
  def other(p), do: round_up(p)
end
`,
    },
  ]);
  expectEdge(g, 'Shop.label', 'Util.Money.format', 'call');
  expectNoEdge(g, 'Shop.label', 'Util.Text.format', 'call');
  expectEdge(g, 'Shop.label', 'Util.Text.slug', 'call');
  expectNoEdge(g, 'Shop.other', 'Util.Money.round_up', 'call');
}
