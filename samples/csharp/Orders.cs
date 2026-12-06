using System;
using System.Collections.Generic;
using System.Linq;

namespace Shop.Orders
{
    public enum OrderStatus { Pending, Paid, Shipped }

    public record Product(string Id, string Name, decimal Price)
    {
        public int Stock { get; set; }
    }

    public class OrderItem
    {
        public Product Product { get; set; } = default!;
        public int Quantity { get; set; }
    }

    public class Order
    {
        public string Id { get; set; } = "";
        public List<OrderItem> Items { get; } = new();
        public OrderStatus Status { get; set; } = OrderStatus.Pending;
        public decimal Total { get; set; }
    }

    public interface IInventory
    {
        Product GetProduct(string id);
        void Reserve(string productId, int quantity);
    }

    public class Inventory : IInventory
    {
        private readonly Dictionary<string, Product> _products = new();

        public Inventory(IEnumerable<Product> products)
        {
            foreach (var p in products) _products[p.Id] = p;
        }

        public Product GetProduct(string id)
        {
            if (!_products.TryGetValue(id, out var product))
                throw new InvalidOperationException($"Producto {id} no existe");
            return product;
        }

        public void Reserve(string productId, int quantity)
        {
            var product = GetProduct(productId);
            if (product.Stock < quantity) throw new InvalidOperationException("Stock insuficiente");
            product.Stock -= quantity;
        }
    }

    public class OrderService
    {
        private readonly IInventory _inventory;

        public OrderService(IInventory inventory) => _inventory = inventory;

        private static decimal CalculateLineTotal(OrderItem item) => item.Product.Price * item.Quantity;

        public decimal CalculateOrderTotal(Order order) => order.Items.Sum(i => CalculateLineTotal(i));

        public void ReserveOrderStock(Order order)
        {
            foreach (var item in order.Items)
            {
                var product = _inventory.GetProduct(item.Product.Id);
                _inventory.Reserve(product.Id, item.Quantity);
            }
        }

        public Order ProcessOrder(Order order)
        {
            order.Total = CalculateOrderTotal(order);
            ReserveOrderStock(order);
            order.Status = OrderStatus.Paid;
            return order;
        }
    }

    public static class Program
    {
        public static void Main()
        {
            var inventory = new Inventory(new[] { new Product("p1", "Teclado", 40m) { Stock = 10 } });
            var service = new OrderService(inventory);
            var order = new Order { Id = "o1" };
            service.ProcessOrder(order);
        }
    }
}
