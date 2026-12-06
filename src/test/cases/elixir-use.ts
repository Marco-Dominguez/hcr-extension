/* Caso en línea: Elixir: use con __using__ propio y GenServer */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Elixir: use con __using__ y GenServer';

export function run() {
  const g = analyze([
    {
      path: 'lib/app.ex',
      text: `defmodule App.Audited do
  defmacro __using__(_opts) do
    quote do
      def audit(event), do: IO.inspect(event)
    end
  end
end

defmodule App.Counter do
  use GenServer
  use App.Audited

  def start_link(n), do: GenServer.start_link(__MODULE__, n, name: __MODULE__)
  def bump, do: GenServer.cast(__MODULE__, :bump)
  def value do
    audit(:value)
    GenServer.call(__MODULE__, :value)
  end

  @impl true
  def init(n), do: {:ok, n}
  @impl true
  def handle_cast(:bump, n), do: {:noreply, n + 1}
  @impl true
  def handle_call(:value, _from, n), do: {:reply, n, n}
end
`,
    },
  ]);
  expectEdge(g, 'App.Counter', 'App.Audited', 'extends');
  expectEdge(g, 'App.Counter.value', 'App.Audited.audit', 'call');
  expectEdge(g, 'App.Counter.value', 'App.Counter.handle_call', 'call');
  expectEdge(g, 'App.Counter.bump', 'App.Counter.handle_cast', 'call');
  expectEdge(g, 'App.Counter.start_link', 'App.Counter.init', 'call');
}
