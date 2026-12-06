export interface Product {
  id: string;
  name: string;
  price: number;
  stock: number;
}

export class Inventory {
  private products = new Map<string, Product>();

  constructor(products: Product[]) {
    for (const p of products) this.products.set(p.id, p);
  }

  getProduct(id: string): Product {
    const product = this.products.get(id);
    if (!product) throw new Error(`Producto ${id} no existe`);
    return product;
  }

  reserve(productId: string, quantity: number): void {
    const product = this.getProduct(productId);
    if (product.stock < quantity) throw new Error('Stock insuficiente');
    product.stock -= quantity;
  }
}
