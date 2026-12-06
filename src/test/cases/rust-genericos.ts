/* Caso en línea: Rust: genéricos con bounds e impl Trait */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Rust: genéricos con bounds e impl Trait';

export function run() {
  const g = analyze([
    {
      path: 'src/lib.rs',
      text: `pub trait Inventory {
    fn reserve(&mut self, sku: &str) -> bool;
}
pub trait Notifier {
    fn notify(&self, msg: &str);
}
pub struct Warehouse;
impl Inventory for Warehouse {
    fn reserve(&mut self, sku: &str) -> bool { true }
}
pub struct Cart;
impl Cart {
    pub fn reserve(&self) {}
}

pub fn place<I: Inventory>(inv: &mut I, sku: &str) {
    inv.reserve(sku);
}
pub fn alert<N>(n: &N) where N: Notifier {
    n.notify("x");
}
fn make_inventory() -> impl Inventory { Warehouse }
pub fn restock() {
    let mut inv = make_inventory();
    inv.reserve("a");
}
`,
    },
  ]);
  expectEdge(g, 'place', 'Inventory.reserve', 'call');
  expectEdge(g, 'place', 'Warehouse.reserve', 'call');
  expectNoEdge(g, 'place', 'Cart.reserve', 'call');
  expectEdge(g, 'alert', 'Notifier.notify', 'call');
  expectEdge(g, 'restock', 'Inventory.reserve', 'call');
  expectNoEdge(g, 'restock', 'Cart.reserve', 'call');
}
