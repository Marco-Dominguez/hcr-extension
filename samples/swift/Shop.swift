import Foundation

enum OrderStatus {
    case pending, paid
}

struct Product {
    let id: String
    let name: String
    let price: Double
}

struct OrderItem {
    let product: Product
    let quantity: Int
}

final class Order {
    let id: String
    var items: [OrderItem] = []
    var status: OrderStatus = .pending
    var total: Double = 0

    init(id: String) {
        self.id = id
    }
}

protocol Inventory {
    func getProduct(_ id: String) throws -> Product
    func reserve(_ productId: String, quantity: Int) throws
}

final class MemoryInventory: Inventory {
    private var stock: [String: Int] = [:]
    private var products: [String: Product] = [:]

    init(products list: [Product]) {
        for p in list {
            products[p.id] = p
            stock[p.id] = 10
        }
    }

    func getProduct(_ id: String) throws -> Product {
        guard let p = products[id] else { throw NSError(domain: "shop", code: 1) }
        return p
    }

    func reserve(_ productId: String, quantity: Int) throws {
        let product = try getProduct(productId)
        let left = (stock[product.id] ?? 0) - quantity
        guard left >= 0 else { throw NSError(domain: "shop", code: 2) }
        stock[product.id] = left
    }
}

extension OrderItem {
    func lineTotal() -> Double {
        product.price * Double(quantity)
    }
}

final class OrderService {
    private let inventory: Inventory

    init(inventory: Inventory) {
        self.inventory = inventory
    }

    func calculateOrderTotal(_ order: Order) -> Double {
        order.items.reduce(0) { $0 + $1.lineTotal() }
    }

    func reserveOrderStock(_ order: Order) throws {
        for item in order.items {
            try inventory.reserve(item.product.id, quantity: item.quantity)
        }
    }

    func processOrder(_ order: Order) async throws -> Order {
        order.total = calculateOrderTotal(order)
        try reserveOrderStock(order)
        order.status = .paid
        return order
    }
}

func runShop() async throws {
    let inventory = MemoryInventory(products: [Product(id: "p1", name: "Teclado", price: 40)])
    let service = OrderService(inventory: inventory)
    _ = try await service.processOrder(Order(id: "o1"))
}
