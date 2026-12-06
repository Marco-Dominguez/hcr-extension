#include <iostream>
#include "shop.h"

int main() {
    auto service = shop::OrderService::create({shop::Product{"p1", "Teclado", 40.0}});
    shop::Order order("o1");
    service->processOrder(order);
    std::cout << order.total << std::endl;
    return 0;
}
