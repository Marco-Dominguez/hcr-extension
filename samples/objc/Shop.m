#import "Shop.h"

@implementation Product
- (instancetype)initWithId:(NSString *)productId price:(double)price {
    if ((self = [super init])) {
        _productId = productId;
        _price = price;
    }
    return self;
}
@end

@implementation OrderItem
- (double)lineTotal {
    return self.product.price * self.quantity;
}
@end

@implementation Order
@end

@implementation MemoryInventory {
    NSMutableDictionary<NSString *, Product *> *_products;
    NSMutableDictionary<NSString *, NSNumber *> *_stock;
}

- (instancetype)initWithProducts:(NSArray<Product *> *)products {
    if ((self = [super init])) {
        _products = [NSMutableDictionary dictionary];
        _stock = [NSMutableDictionary dictionary];
        for (Product *p in products) {
            _products[p.productId] = p;
            _stock[p.productId] = @10;
        }
    }
    return self;
}

- (Product *)productWithId:(NSString *)productId {
    return _products[productId];
}

- (void)reserve:(NSString *)productId quantity:(NSInteger)quantity {
    Product *product = [self productWithId:productId];
    NSInteger left = [_stock[product.productId] integerValue] - quantity;
    if (left < 0) {
        [NSException raise:@"Stock" format:@"sin existencias"];
    }
    _stock[product.productId] = @(left);
}
@end

@implementation OrderService

- (instancetype)initWithInventory:(id<Inventory>)inventory {
    if ((self = [super init])) {
        _inventory = inventory;
    }
    return self;
}

- (double)calculateTotal:(Order *)order {
    double total = 0;
    for (OrderItem *item in order.items) {
        total += [item lineTotal];
    }
    return total;
}

- (Order *)processOrder:(Order *)order {
    order.total = [self calculateTotal:order];
    for (OrderItem *item in order.items) {
        [self.inventory reserve:item.product.productId quantity:item.quantity];
    }
    return order;
}
@end

static void printTotal(Order *order) {
    NSLog(@"total: %.2f", order.total);
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        Product *keyboard = [[Product alloc] initWithId:@"p1" price:40];
        MemoryInventory *inventory = [[MemoryInventory alloc] initWithProducts:@[keyboard]];
        OrderService *service = [[OrderService alloc] initWithInventory:inventory];
        Order *order = [service processOrder:[Order new]];
        printTotal(order);
    }
    return 0;
}
