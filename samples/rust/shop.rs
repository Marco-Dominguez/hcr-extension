use std::collections::HashMap;

#[derive(Debug, Clone, PartialEq)]
pub enum OrderStatus {
    Pending,
    Paid,
}

#[derive(Debug, Clone)]
pub struct Product {
    pub id: String,
    pub name: String,
    pub price: f64,
}

pub struct OrderItem {
    pub product: Product,
    pub quantity: u32,
}

pub struct Order {
    pub id: String,
    pub items: Vec<OrderItem>,
    pub status: OrderStatus,
    pub total: f64,
}

pub trait Inventory {
    fn get_product(&self, id: &str) -> Result<&Product, String>;
    fn reserve(&mut self, product_id: &str, quantity: u32) -> Result<(), String>;
}

pub struct MemoryInventory {
    products: HashMap<String, Product>,
    stock: HashMap<String, u32>,
}

impl MemoryInventory {
    pub fn new(list: Vec<Product>) -> Self {
        let mut inv = MemoryInventory { products: HashMap::new(), stock: HashMap::new() };
        for p in list {
            inv.stock.insert(p.id.clone(), 10);
            inv.products.insert(p.id.clone(), p);
        }
        inv
    }
}

impl Inventory for MemoryInventory {
    fn get_product(&self, id: &str) -> Result<&Product, String> {
        self.products.get(id).ok_or_else(|| format!("Producto {} no existe", id))
    }

    fn reserve(&mut self, product_id: &str, quantity: u32) -> Result<(), String> {
        let id = self.get_product(product_id)?.id.clone();
        let left = self.stock.get(&id).copied().unwrap_or(0);
        if left < quantity {
            return Err("Stock insuficiente".to_string());
        }
        self.stock.insert(id, left - quantity);
        Ok(())
    }
}

impl OrderItem {
    pub fn line_total(&self) -> f64 {
        self.product.price * self.quantity as f64
    }
}

pub struct OrderService<'a> {
    inventory: &'a mut dyn Inventory,
}

impl<'a> OrderService<'a> {
    pub fn new(inventory: &'a mut dyn Inventory) -> Self {
        Self { inventory }
    }

    pub fn calculate_order_total(&self, order: &Order) -> f64 {
        order.items.iter().map(|i| i.line_total()).sum()
    }

    pub fn reserve_order_stock(&mut self, order: &Order) -> Result<(), String> {
        for item in &order.items {
            self.inventory.reserve(&item.product.id, item.quantity)?;
        }
        Ok(())
    }

    pub fn process_order(&mut self, mut order: Order) -> Result<Order, String> {
        order.total = self.calculate_order_total(&order);
        self.reserve_order_stock(&order)?;
        order.status = OrderStatus::Paid;
        Ok(order)
    }
}

fn main() {
    let mut inventory = MemoryInventory::new(vec![Product { id: "p1".into(), name: "Teclado".into(), price: 40.0 }]);
    let mut service = OrderService::new(&mut inventory);
    let order = Order { id: "o1".into(), items: vec![], status: OrderStatus::Pending, total: 0.0 };
    println!("{:?}", service.process_order(order).map(|o| o.total));
}
