package shop.orders

import scala.collection.mutable

sealed trait OrderStatus
case object Pending extends OrderStatus
case object Paid extends OrderStatus

case class Product(id: String, name: String, price: Double)

case class OrderItem(product: Product, quantity: Int) {
  def lineTotal: Double = product.price * quantity
}

class Order(val id: String) {
  var items: List[OrderItem] = Nil
  var status: OrderStatus = Pending
  var total: Double = 0.0
}

trait Inventory {
  def getProduct(id: String): Product
  def reserve(productId: String, quantity: Int): Unit
}

class MemoryInventory(products: Seq[Product]) extends Inventory {
  private val stock = mutable.Map(products.map(p => p.id -> 10): _*)
  private val byId = products.map(p => p.id -> p).toMap

  override def getProduct(id: String): Product =
    byId.getOrElse(id, throw new IllegalArgumentException(s"Producto $id no existe"))

  override def reserve(productId: String, quantity: Int): Unit = {
    val product = getProduct(productId)
    val left = stock.getOrElse(product.id, 0) - quantity
    require(left >= 0, "Stock insuficiente")
    stock(product.id) = left
  }
}

class OrderService(val inventory: Inventory) {
  def calculateOrderTotal(order: Order): Double = order.items.map(_.lineTotal).sum

  def reserveOrderStock(order: Order): Unit =
    order.items.foreach(item => inventory.reserve(item.product.id, item.quantity))

  def processOrder(order: Order): Order = {
    order.total = calculateOrderTotal(order)
    reserveOrderStock(order)
    order.status = Paid
    order
  }
}

object OrderService {
  def create(products: Seq[Product]): OrderService = new OrderService(new MemoryInventory(products))
}

object Main {
  def main(args: Array[String]): Unit = {
    val service = OrderService.create(Seq(Product("p1", "Teclado", 40.0)))
    service.processOrder(new Order("o1"))
  }
}
