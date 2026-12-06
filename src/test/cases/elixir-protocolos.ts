/* Caso en línea: Elixir: apply, protocolos y behaviours */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Elixir: apply, protocolos y behaviours';

export function run() {
  const g = analyze([
    {
      path: 'lib/shop.ex',
      text: `defprotocol Shop.Priceable do
  def price(item)
end

defmodule Shop.Book do
  defstruct [:cents]
end

defimpl Shop.Priceable, for: Shop.Book do
  def price(book), do: book.cents
end

defmodule Shop.Notifier do
  @callback notify(String.t()) :: :ok
end

defmodule Shop.Mailer do
  @behaviour Shop.Notifier
  @impl true
  def notify(msg), do: send_mail(msg)
  defp send_mail(_msg), do: :ok
end

defmodule Shop.Checkout do
  alias Shop.Priceable
  def total(items), do: Enum.map(items, &Priceable.price/1)
  def ping(msg), do: apply(Shop.Mailer, :notify, [msg])
end
`,
    },
  ]);
  expectEdge(g, 'Shop.Priceable.Shop.Book', 'Shop.Priceable', 'implements');
  expectEdge(g, 'Shop.Priceable.price', 'Shop.Priceable.Shop.Book.price', 'call');
  expectEdge(g, 'Shop.Checkout.total', 'Shop.Priceable.price', 'call');
  expectEdge(g, 'Shop.Mailer', 'Shop.Notifier', 'implements');
  expectEdge(g, 'Shop.Notifier', 'Shop.Mailer.notify', 'call');
  expectEdge(g, 'Shop.Checkout.ping', 'Shop.Mailer.notify', 'call');
}
