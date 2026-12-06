import 'dart:collection';

enum OrderStatus { pending, paid }

class Product {
  final String id;
  final String name;
  final double price;
  int stock;

  Product(this.id, this.name, this.price, {this.stock = 0});
}

class OrderItem {
  final Product product;
  final int quantity;

  const OrderItem(this.product, this.quantity);

  double get lineTotal => product.price * quantity;
}

class Order {
  final List<OrderItem> items = [];
  OrderStatus status = OrderStatus.pending;
  double total = 0;
}

abstract class Inventory {
  Product getProduct(String id);
  void reserve(String productId, int quantity);
}

class MemoryInventory implements Inventory {
  final Map<String, Product> _products = HashMap();

  MemoryInventory(List<Product> products) {
    for (final p in products) {
      _products[p.id] = p;
    }
  }

  MemoryInventory.empty() : this([]);

  @override
  Product getProduct(String id) {
    final p = _products[id];
    if (p == null) throw ArgumentError('Producto $id no existe');
    return p;
  }

  @override
  void reserve(String productId, int quantity) {
    final product = getProduct(productId);
    if (product.stock < quantity) throw StateError('Stock insuficiente');
    product.stock -= quantity;
  }
}

class OrderService {
  final Inventory inventory;

  OrderService(this.inventory);

  static double calculateLineTotal(OrderItem item) => item.product.price * item.quantity;

  double calculateOrderTotal(Order order) =>
      order.items.fold(0, (sum, i) => sum + calculateLineTotal(i));

  void reserveOrderStock(Order order) {
    for (final item in order.items) {
      inventory.reserve(item.product.id, item.quantity);
    }
  }

  Future<Order> processOrder(Order order) async {
    order.total = calculateOrderTotal(order);
    reserveOrderStock(order);
    order.status = OrderStatus.paid;
    return order;
  }
}

void main() {
  final inventory = MemoryInventory([Product('p1', 'Teclado', 40, stock: 10)]);
  final service = OrderService(inventory);
  service.processOrder(Order());
}
