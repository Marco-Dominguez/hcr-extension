/* Caso en línea: Rust: use con alias y módulos en archivos separados */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Rust: use con alias y rutas de módulos';

export function run() {
  const g = analyze([
    {
      path: 'src/billing/mod.rs',
      text: `pub struct Invoice;
impl Invoice {
    pub fn new() -> Self { Invoice }
    pub fn send(&self) {}
}
pub fn compute(x: u32) -> u32 { x }
`,
    },
    {
      path: 'src/main.rs',
      text: `mod billing;
use crate::billing::Invoice as Bill;
use crate::billing::compute as calc;

fn read(p: &str) -> String { String::new() }

fn main() {
    let b = Bill::new();
    b.send();
    calc(1);
    crate::billing::compute(2);
    let s = std::fs::read("x");
}
`,
    },
  ]);
  expectEdge(g, 'main', 'Invoice.new', 'call');
  expectEdge(g, 'main', 'Invoice.send', 'call');
  expectEdge(g, 'main', 'compute', 'call');
  expectNoEdge(g, 'main', 'read', 'call');
}
