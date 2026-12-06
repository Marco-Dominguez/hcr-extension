#include "shop.h"
#include <stdexcept>

namespace shop {

MemoryInventory::MemoryInventory(const std::vector<Product>& products) {
    for (const auto& p : products) {
        products_[p.id] = p;
        stock_[p.id] = 10;
    }
}

const Product& MemoryInventory::getProduct(const std::string& id) const {
    auto it = products_.find(id);
    if (it == products_.end()) throw std::invalid_argument("Producto " + id + " no existe");
    return it->second;
}

void MemoryInventory::reserve(const std::string& productId, int quantity) {
    const Product& product = getProduct(productId);
    int left = stock_[product.id] - quantity;
    if (left < 0) throw std::runtime_error("Stock insuficiente");
    stock_[product.id] = left;
}

double OrderService::calculateOrderTotal(const Order& order) const {
    double sum = 0;
    for (const auto& item : order.items) sum += item.lineTotal();
    return sum;
}

void OrderService::reserveOrderStock(const Order& order) {
    for (const auto& item : order.items) {
        inventory_.reserve(item.product.id, item.quantity);
    }
}

Order& OrderService::processOrder(Order& order) {
    order.total = calculateOrderTotal(order);
    reserveOrderStock(order);
    order.status = OrderStatus::Paid;
    return order;
}

std::unique_ptr<OrderService> OrderService::create(const std::vector<Product>& products) {
    static MemoryInventory inventory(products);
    return std::make_unique<OrderService>(inventory);
}

}  // namespace shop
