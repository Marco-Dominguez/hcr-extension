/* Caso en línea: Java: referencias a métodos y clases anónimas */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Java: referencias a métodos y clases anónimas';

export function run() {
  const g = analyze([
    {
      path: 'Shop.java',
      text: `import java.util.*;
interface Pricing { double price(Item i); }
class Item { double cost() { return 1; } }
class Receipt { Receipt(double v) { } }
class Shop {
  double tax(Item i) { return 0.16; }
  double total(List<Item> items) {
    Pricing p = new Pricing() {
      public double price(Item i) { return audit(i); }
    };
    items.stream().mapToDouble(Item::cost).map(Receipt::new);
    return items.stream().mapToDouble(this::tax).sum();
  }
  double audit(Item i) { return 0; }
}`,
    },
  ]);
  expectEdge(g, 'Shop.total', 'Shop.tax', 'call');
  expectEdge(g, 'Shop.total', 'Item.cost', 'call');
  expectEdge(g, 'Shop.total', 'Receipt.constructor', 'call');
  expectEdge(g, 'Shop.total', 'Shop.audit', 'call');
  expectEdge(g, 'Shop.total', 'Pricing', 'uses');
}
