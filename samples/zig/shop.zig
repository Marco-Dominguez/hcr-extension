// Tienda de ejemplo en Zig: structs con métodos, Self, init y pruebas
const std = @import("std");

const OrderStatus = enum { pending, paid };

const Product = struct {
    id: []const u8,
    price: f64,
};

const OrderItem = struct {
    product: Product,
    quantity: u32,

    pub fn lineTotal(self: OrderItem) f64 {
        return self.product.price * @as(f64, @floatFromInt(self.quantity));
    }
};

const Order = struct {
    items: []const OrderItem,
    total: f64 = 0,
    status: OrderStatus = .pending,
};

const Inventory = struct {
    const Self = @This();
    stock: std.StringHashMap(u32),

    pub fn init(allocator: std.mem.Allocator) Self {
        return .{ .stock = std.StringHashMap(u32).init(allocator) };
    }

    fn available(self: *Self, id: []const u8) u32 {
        return self.stock.get(id) orelse 0;
    }

    pub fn reserve(self: *Self, id: []const u8, quantity: u32) !void {
        const left = self.available(id);
        if (left < quantity) return error.OutOfStock;
        try self.stock.put(id, left - quantity);
    }
};

const OrderService = struct {
    inventory: *Inventory,

    pub fn calculateTotal(self: OrderService, order: *const Order) f64 {
        _ = self;
        var total: f64 = 0;
        for (order.items) |item| total += item.lineTotal();
        return total;
    }

    pub fn processOrder(self: OrderService, order: *Order) !void {
        order.total = self.calculateTotal(order);
        for (order.items) |item| {
            try self.inventory.reserve(item.product.id, item.quantity);
        }
        order.status = .paid;
    }
};

pub fn main() !void {
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    var inventory = Inventory.init(gpa.allocator());
    try inventory.stock.put("p1", 10);
    const service = OrderService{ .inventory = &inventory };
    var order = Order{ .items = &[_]OrderItem{.{ .product = .{ .id = "p1", .price = 40 }, .quantity = 2 }} };
    try service.processOrder(&order);
    std.debug.print("total: {d}\n", .{order.total});
}

test "reservar descuenta existencias" {
    var inventory = Inventory.init(std.testing.allocator);
    try inventory.stock.put("p1", 10);
    try inventory.reserve("p1", 3);
}
