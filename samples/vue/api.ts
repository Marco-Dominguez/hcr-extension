export interface Order {
  id: string;
  total: number;
  status: 'pending' | 'paid';
}

export async function fetchOrders(): Promise<Order[]> {
  const res = await fetch('/api/orders');
  return parseOrders(await res.json());
}

function parseOrders(data: unknown): Order[] {
  return Array.isArray(data) ? (data as Order[]) : [];
}
