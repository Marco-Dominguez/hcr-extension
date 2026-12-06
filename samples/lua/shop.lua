-- Tienda de ejemplo en Lua: tablas como clases, herencia con setmetatable y llamadas obj:metodo()

local Inventory = {}
Inventory.__index = Inventory

function Inventory.new(products)
  local self = setmetatable({}, Inventory)
  self.stock = {}
  self.products = {}
  for _, p in ipairs(products) do
    self.products[p.id] = p
    self.stock[p.id] = 10
  end
  return self
end

function Inventory:getProduct(id)
  local p = self.products[id]
  if not p then
    error("producto desconocido: " .. id)
  end
  return p
end

function Inventory:reserve(productId, quantity)
  local product = self:getProduct(productId)
  local left = (self.stock[product.id] or 0) - quantity
  if left < 0 then
    error("sin existencias")
  end
  self.stock[product.id] = left
end

-- inventario con registro: hereda de Inventory
local LoggedInventory = setmetatable({}, { __index = Inventory })
LoggedInventory.__index = LoggedInventory

function LoggedInventory.new(products)
  local self = Inventory.new(products)
  return setmetatable(self, LoggedInventory)
end

function LoggedInventory:reserve(productId, quantity)
  print("reservando " .. productId)
  Inventory.reserve(self, productId, quantity)
end

local function lineTotal(item)
  return item.product.price * item.quantity
end

local OrderService = {}
OrderService.__index = OrderService

function OrderService.new(inventory)
  local self = setmetatable({}, OrderService)
  self.inventory = inventory
  return self
end

function OrderService:calculateTotal(order)
  local total = 0
  for _, item in ipairs(order.items) do
    total = total + lineTotal(item)
  end
  return total
end

function OrderService:processOrder(order)
  order.total = self:calculateTotal(order)
  for _, item in ipairs(order.items) do
    self.inventory:reserve(item.product.id, item.quantity)
  end
  order.status = "paid"
  return order
end

local format = {
  money = function(value)
    return string.format("$%.2f", value)
  end,
}

local inventory = LoggedInventory.new({ { id = "p1", name = "Teclado", price = 40 } })
local service = OrderService.new(inventory)
local order = service:processOrder({ items = { { product = inventory:getProduct("p1"), quantity = 2 } } })
print(format.money(order.total))
