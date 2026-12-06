from dataclasses import dataclass, field
from enum import Enum
from typing import Dict, List


class OrderStatus(Enum):
    PENDING = "pending"
    PAID = "paid"


@dataclass
class Product:
    id: str
    name: str
    price: float
    stock: int = 0


@dataclass
class OrderItem:
    product: Product
    quantity: int


@dataclass
class Order:
    id: str
    items: List[OrderItem] = field(default_factory=list)
    status: OrderStatus = OrderStatus.PENDING
    total: float = 0.0


class Inventory:
    def __init__(self, products: List[Product]):
        self.products: Dict[str, Product] = {p.id: p for p in products}

    def get_product(self, product_id: str) -> Product:
        if product_id not in self.products:
            raise KeyError(f"Producto {product_id} no existe")
        return self.products[product_id]

    def reserve(self, product_id: str, quantity: int) -> None:
        product = self.get_product(product_id)
        if product.stock < quantity:
            raise ValueError("Stock insuficiente")
        product.stock -= quantity


def calculate_line_total(item: OrderItem) -> float:
    return item.product.price * item.quantity


def calculate_order_total(order: Order) -> float:
    return sum(map(calculate_line_total, order.items))


def reserve_order_stock(order: Order, inventory: Inventory) -> None:
    for item in order.items:
        product = inventory.get_product(item.product.id)
        inventory.reserve(product.id, item.quantity)


def process_order(order: Order) -> Order:
    inventory = Inventory([Product("p1", "Teclado", 40.0, 10)])
    order.total = calculate_order_total(order)
    reserve_order_stock(order, inventory)
    order.status = OrderStatus.PAID
    return order


if __name__ == "__main__":
    process_order(Order("o1", [OrderItem(Product("p1", "Teclado", 40.0), 2)]))
