# Tienda de ejemplo en Ruby.
module Shop
  class Product
    attr_reader :id, :name, :price

    def initialize(id, name, price)
      @id = id
      @name = name
      @price = price
    end
  end

  class OrderItem
    attr_reader :product, :quantity

    def initialize(product, quantity)
      @product = product
      @quantity = quantity
    end

    def line_total
      product.price * quantity
    end
  end

  class Order
    attr_accessor :items, :status, :total

    def initialize
      @items = []
      @status = :pending
    end
  end

  class MemoryInventory
    def initialize(products)
      @products = products.to_h { |p| [p.id, p] }
      @stock = Hash.new(10)
    end

    def find_product(id)
      @products.fetch(id) { raise ArgumentError, "Producto #{id} no existe" }
    end

    def reserve(product_id, quantity)
      product = find_product(product_id)
      raise 'Stock insuficiente' if @stock[product.id] < quantity
      @stock[product.id] -= quantity
    end
  end

  class OrderService
    def initialize(inventory)
      @inventory = inventory
    end

    def self.build(products)
      new(MemoryInventory.new(products))
    end

    def calculate_order_total(order)
      order.items.sum(&:line_total)
    end

    def reserve_order_stock(order)
      order.items.each do |item|
        @inventory.reserve(item.product.id, item.quantity)
      end
    end

    def process_order(order)
      order.total = calculate_order_total(order)
      reserve_order_stock(order)
      order.status = :paid
      order
    end
  end
end

service = Shop::OrderService.build([Shop::Product.new('p1', 'Teclado', 40)])
service.process_order(Shop::Order.new)
