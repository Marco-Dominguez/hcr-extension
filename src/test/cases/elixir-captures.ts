/* Caso en línea: Elixir: captures con argumentos y pipes */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Elixir: captures con &1 y pipes';

export function run() {
  const g = analyze([
    {
      path: 'lib/cart.ex',
      text: `defmodule Cart.Math do
  def add_tax(c, rate), do: c * rate
end

defmodule Cart do
  alias Cart.Math
  def totals(items) do
    items
    |> Enum.map(&line_total(&1))
    |> Enum.map(&Math.add_tax(&1, 1.16))
    |> then(fn xs -> summarize(xs) end)
  end
  defp line_total(i), do: i
  defp summarize(xs), do: xs
end
`,
    },
  ]);
  expectEdge(g, 'Cart.totals', 'Cart.line_total', 'call');
  expectEdge(g, 'Cart.totals', 'Cart.Math.add_tax', 'call');
  expectEdge(g, 'Cart.totals', 'Cart.summarize', 'call');
}
