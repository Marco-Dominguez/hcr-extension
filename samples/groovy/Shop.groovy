// Tienda de ejemplo en Groovy: clases, interfaz, trait, constructores y código suelto del script

class Product {
    String id
    String name
    BigDecimal price
}

class OrderItem {
    Product product
    int quantity

    BigDecimal lineTotal() {
        product.price * quantity
    }
}

class Order {
    List<OrderItem> items = []
    BigDecimal total = 0
    String status = 'pending'
}

interface Inventory {
    Product getProduct(String id)
    void reserve(String productId, int quantity)
}

trait Logging {
    void log(String message) {
        println "[shop] $message"
    }
}

class MemoryInventory implements Inventory, Logging {
    private Map<String, Product> products = [:]
    private Map<String, Integer> stock = [:]

    MemoryInventory(List<Product> list) {
        list.each { p ->
            products[p.id] = p
            stock[p.id] = 10
        }
    }

    Product getProduct(String id) {
        def p = products[id]
        if (!p) throw new IllegalArgumentException("producto desconocido: $id")
        p
    }

    void reserve(String productId, int quantity) {
        Product product = getProduct(productId)
        int left = (stock[product.id] ?: 0) - quantity
        if (left < 0) throw new IllegalStateException('sin existencias')
        stock[product.id] = left
        log("reservado $productId")
    }
}

class OrderService {
    private final Inventory inventory

    OrderService(Inventory inventory) {
        this.inventory = inventory
    }

    BigDecimal calculateTotal(Order order) {
        order.items.sum { OrderItem item -> item.lineTotal() } ?: 0
    }

    def processOrder(Order order) {
        order.total = calculateTotal(order)
        for (OrderItem item in order.items) {
            inventory.reserve(item.product.id, item.quantity)
        }
        order.status = 'paid'
        return order
    }
}

def money(BigDecimal value) {
    String.format('$%.2f', value)
}

def keyboard = new Product(id: 'p1', name: 'Teclado', price: 40)
def service = new OrderService(new MemoryInventory([keyboard]))
def order = service.processOrder(new Order(items: [new OrderItem(product: keyboard, quantity: 2)]))
println money(order.total)
