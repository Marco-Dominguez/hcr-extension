export class CartService {
  items: { id: number }[] = [];
  sum() { return 0; }
  count() { return this.items.length; }
  clear() { this.items = []; }
  remove(id: number) {}
}
