package shop.orders;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

enum OrderStatus { PENDING, PAID, SHIPPED }

record Product(String id, String name, double price) {}

class OrderItem {
    private final Product product;
    private final int quantity;

    OrderItem(Product product, int quantity) {
        this.product = product;
        this.quantity = quantity;
    }

    Product getProduct() { return product; }
    int getQuantity() { return quantity; }
}

class Order {
    private final List<OrderItem> items = new ArrayList<>();
    private OrderStatus status = OrderStatus.PENDING;
    private double total;

    List<OrderItem> getItems() { return items; }
    void setStatus(OrderStatus status) { this.status = status; }
    void setTotal(double total) { this.total = total; }
}

interface Inventory {
    Product getProduct(String id);
    void reserve(String productId, int quantity);
}

class MemoryInventory implements Inventory {
    private final Map<String, Integer> stock = new HashMap<>();
    private final Map<String, Product> products = new HashMap<>();

    MemoryInventory(List<Product> list) {
        for (Product p : list) {
            products.put(p.id(), p);
            stock.put(p.id(), 10);
        }
    }

    @Override
    public Product getProduct(String id) {
        Product p = products.get(id);
        if (p == null) throw new IllegalArgumentException("Producto " + id + " no existe");
        return p;
    }

    @Override
    public void reserve(String productId, int quantity) {
        Product product = getProduct(productId);
        int left = stock.get(product.id()) - quantity;
        if (left < 0) throw new IllegalStateException("Stock insuficiente");
        stock.put(product.id(), left);
    }
}

class OrderService {
    private final Inventory inventory;

    OrderService(Inventory inventory) {
        this.inventory = inventory;
    }

    private static double calculateLineTotal(OrderItem item) {
        return item.getProduct().price() * item.getQuantity();
    }

    double calculateOrderTotal(Order order) {
        double total = 0;
        for (OrderItem item : order.getItems()) total += calculateLineTotal(item);
        return total;
    }

    void reserveOrderStock(Order order) {
        for (OrderItem item : order.getItems()) {
            inventory.reserve(item.getProduct().id(), item.getQuantity());
        }
    }

    @Transactional(timeout = 5)
    public Order processOrder(Order order) {
        order.setTotal(calculateOrderTotal(order));
        reserveOrderStock(order);
        order.setStatus(OrderStatus.PAID);
        return order;
    }
}

public class Shop {
    public static void main(String[] args) {
        Inventory inventory = new MemoryInventory(List.of(new Product("p1", "Teclado", 40)));
        OrderService service = new OrderService(inventory);
        Order order = new Order();
        service.processOrder(order);
    }
}
