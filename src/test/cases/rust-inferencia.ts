/* Caso en línea: Rust: inferencia de let con ?, métodos y closures */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Rust: tipos de let con ?, métodos y closures';

export function run() {
  const g = analyze([
    {
      path: 'src/lib.rs',
      text: `pub struct Order { lines: Vec<Line> }
pub struct Line { qty: u32 }
pub struct Invoice;
impl Line {
    pub fn total(&self) -> u32 { self.qty }
}
impl Invoice {
    pub fn total(&self) -> u32 { 0 }
    pub fn send(&self) {}
}
impl Order {
    pub fn sum(&self) -> u32 {
        self.lines.iter().map(|l| l.total()).sum()
    }
}
pub struct Repo;
impl Repo {
    pub fn find(&self, id: u32) -> Result<Invoice, String> { Ok(Invoice) }
}
pub struct Service { repo: Repo }
impl Service {
    pub fn bill(&self, id: u32) -> Result<(), String> {
        let inv = self.repo.find(id)?;
        inv.send();
        let total = |i: &Invoice| i.total();
        Ok(())
    }
}
`,
    },
  ]);
  expectEdge(g, 'Order.sum', 'Line.total', 'call');
  expectNoEdge(g, 'Order.sum', 'Invoice.total', 'call');
  expectEdge(g, 'Service.bill', 'Invoice.send', 'call');
  expectEdge(g, 'Service.bill', 'Invoice.total', 'call');
  expectNoEdge(g, 'Service.bill', 'Line.total', 'call');
}
