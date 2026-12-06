#import <Foundation/Foundation.h>

@interface Product : NSObject
@property (nonatomic, copy) NSString *productId;
@property (nonatomic) double price;
- (instancetype)initWithId:(NSString *)productId price:(double)price;
@end

@interface OrderItem : NSObject
@property (nonatomic, strong) Product *product;
@property (nonatomic) NSInteger quantity;
- (double)lineTotal;
@end

@interface Order : NSObject
@property (nonatomic, strong) NSArray<OrderItem *> *items;
@property (nonatomic) double total;
@end

@protocol Inventory <NSObject>
- (Product *)productWithId:(NSString *)productId;
- (void)reserve:(NSString *)productId quantity:(NSInteger)quantity;
@end

@interface MemoryInventory : NSObject <Inventory>
- (instancetype)initWithProducts:(NSArray<Product *> *)products;
@end

@interface OrderService : NSObject
@property (nonatomic, strong) id<Inventory> inventory;
- (instancetype)initWithInventory:(id<Inventory>)inventory;
- (Order *)processOrder:(Order *)order;
@end
