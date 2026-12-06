// Tienda de ejemplo en C++.
#pragma once
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace shop {

enum class OrderStatus { Pending, Paid };

struct Product {
    std::string id;
    std::string name;
    double price;
};

struct OrderItem {
    Product product;
    int quantity;

    double lineTotal() const { return product.price * quantity; }
};

class Order {
public:
    explicit Order(std::string id) : id_(std::move(id)) {}

    std::string id_;
    std::vector<OrderItem> items;
    OrderStatus status = OrderStatus::Pending;
    double total = 0;
};

class Inventory {
public:
    virtual ~Inventory() = default;
    virtual const Product& getProduct(const std::string& id) const = 0;
    virtual void reserve(const std::string& productId, int quantity) = 0;
};

class MemoryInventory : public Inventory {
public:
    explicit MemoryInventory(const std::vector<Product>& products);
    const Product& getProduct(const std::string& id) const override;
    void reserve(const std::string& productId, int quantity) override;

private:
    std::unordered_map<std::string, Product> products_;
    std::unordered_map<std::string, int> stock_;
};

class OrderService {
public:
    explicit OrderService(Inventory& inventory) : inventory_{inventory} {}

    double calculateOrderTotal(const Order& order) const;
    void reserveOrderStock(const Order& order);
    Order& processOrder(Order& order);

    static std::unique_ptr<OrderService> create(const std::vector<Product>& products);

private:
    Inventory& inventory_;
};

}  // namespace shop
