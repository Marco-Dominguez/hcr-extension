import { Inventory, Product } from './inventory';

export enum OrderStatus {
  Pending = 'pending',
  Paid = 'paid',
  Shipped = 'shipped',
}

export interface OrderItem {
  product: Product;
  quantity: number;
}

export interface Order {
  id: string;
  items: OrderItem[];
  status: OrderStatus;
  total?: number;
}

function calculateLineTotal(item: OrderItem): number {
  return item.product.price * item.quantity;
}

export function calculateOrderTotal(order: Order): number {
  return order.items.map(calculateLineTotal).reduce((a, b) => a + b, 0);
}

export function reserveOrderStock(order: Order, inventory: Inventory): void {
  for (const item of order.items) {
    const product = inventory.getProduct(item.product.id);
    inventory.reserve(product.id, item.quantity);
  }
}

export function processOrder(order: Order): Order {
  const inventory = new Inventory([
    { id: 'p1', name: 'Teclado', price: 40, stock: 10 },
    { id: 'p2', name: 'Mouse', price: 15, stock: 5 },
  ]);
  const total = calculateOrderTotal(order);
  reserveOrderStock(order, inventory);
  return { ...order, total, status: OrderStatus.Paid };
}
