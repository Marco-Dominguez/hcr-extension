package shop.orders

enum class OrderStatus { PENDING, PAID }

data class Product(val id: String, val name: String, val price: Double)

data class OrderItem(val product: Product, val quantity: Int)

class Order(val id: String) {
    val items: MutableList<OrderItem> = mutableListOf()
    var status: OrderStatus = OrderStatus.PENDING
    var total: Double = 0.0
}

interface Inventory {
    fun getProduct(id: String): Product
    fun reserve(productId: String, quantity: Int)
}

class MemoryInventory(products: List<Product>) : Inventory {
    private val stock = products.associate { it.id to 10 }.toMutableMap()
    private val byId = products.associateBy { it.id }

    override fun getProduct(id: String): Product =
        byId[id] ?: throw IllegalArgumentException("Producto $id no existe")

    override fun reserve(productId: String, quantity: Int) {
        val product = getProduct(productId)
        val left = (stock[product.id] ?: 0) - quantity
        check(left >= 0) { "Stock insuficiente" }
        stock[product.id] = left
    }
}

fun OrderItem.lineTotal(): Double = product.price * quantity

class OrderService(private val inventory: Inventory) {
    fun calculateOrderTotal(order: Order): Double = order.items.sumOf { it.lineTotal() }

    fun reserveOrderStock(order: Order) {
        for (item in order.items) {
            inventory.reserve(item.product.id, item.quantity)
        }
    }

    suspend fun processOrder(order: Order): Order {
        order.total = calculateOrderTotal(order)
        reserveOrderStock(order)
        order.status = OrderStatus.PAID
        return order
    }

    companion object {
        fun create(products: List<Product>): OrderService = OrderService(MemoryInventory(products))
    }
}

suspend fun main() {
    val service = OrderService.create(listOf(Product("p1", "Teclado", 40.0)))
    service.processOrder(Order("o1"))
}
