defmodule Shop.Product do
  defstruct [:id, :name, :price]
end

defmodule Shop.OrderItem do
  alias Shop.Product
  defstruct [:product, :quantity]

  def line_total(%__MODULE__{product: %Product{price: price}, quantity: q}), do: price * q
end

defmodule Shop.Inventory do
  @moduledoc "Inventario en memoria."

  def new(products), do: Map.new(products, fn p -> {p.id, {p, 10}} end)

  def find_product(inventory, id) do
    case Map.fetch(inventory, id) do
      {:ok, {product, _stock}} -> {:ok, product}
      :error -> {:error, "Producto #{id} no existe"}
    end
  end

  def reserve(inventory, product_id, quantity) do
    with {:ok, product} <- find_product(inventory, product_id),
         {_, stock} when stock >= quantity <- Map.fetch!(inventory, product.id) do
      {:ok, Map.put(inventory, product.id, {product, stock - quantity})}
    else
      _ -> {:error, "Stock insuficiente"}
    end
  end
end

defmodule Shop.Orders do
  alias Shop.{Inventory, OrderItem}

  def calculate_total(order) do
    order.items
    |> Enum.map(&OrderItem.line_total/1)
    |> Enum.sum()
  end

  defp reserve_stock(inventory, []), do: {:ok, inventory}

  defp reserve_stock(inventory, [item | rest]) do
    case Inventory.reserve(inventory, item.product.id, item.quantity) do
      {:ok, inv} -> reserve_stock(inv, rest)
      error -> error
    end
  end

  def process(order, inventory) do
    total = calculate_total(order)

    with {:ok, inv} <- reserve_stock(inventory, order.items) do
      {:ok, %{order | total: total, status: :paid}, inv}
    end
  end

  def demo do
    inventory = Inventory.new([%Shop.Product{id: "p1", name: "Teclado", price: 40}])
    process(%{items: [], total: 0, status: :pending}, inventory)
  end
end
