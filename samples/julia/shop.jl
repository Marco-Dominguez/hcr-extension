# Tienda de ejemplo en Julia: tipos abstractos, structs, despacho múltiple y funciones de una línea
module Shop

abstract type AbstractInventory end

struct Product
    id::String
    price::Float64
end

struct OrderItem
    product::Product
    quantity::Int
end

mutable struct Order
    items::Vector{OrderItem}
    total::Float64
    status::Symbol
end

Order(items) = Order(items, 0.0, :pending)

struct MemoryInventory <: AbstractInventory
    stock::Dict{String,Int}
end

struct LoggedInventory <: AbstractInventory
    inner::MemoryInventory
end

line_total(item::OrderItem) = item.product.price * item.quantity

available(inv::MemoryInventory, id) = get(inv.stock, id, 0)

function reserve!(inv::MemoryInventory, id::String, quantity::Int)
    left = available(inv, id) - quantity
    left < 0 && error("sin existencias")
    inv.stock[id] = left
    return inv
end

function reserve!(inv::LoggedInventory, id::String, quantity::Int)
    println("reservando ", id)
    reserve!(inv.inner, id, quantity)
end

struct OrderService
    inventory::AbstractInventory
end

calculate_total(order::Order) = sum(line_total, order.items)

function process_order!(svc::OrderService, order::Order)
    order.total = calculate_total(order)
    for item in order.items
        reserve!(svc.inventory, item.product.id, item.quantity)
    end
    order.status = :paid
    order
end

function main()
    keyboard = Product("p1", 40.0)
    svc = OrderService(LoggedInventory(MemoryInventory(Dict("p1" => 10))))
    order = Order([OrderItem(keyboard, 2)])
    process_order!(svc, order)
    println(order.total)
end

end # module
