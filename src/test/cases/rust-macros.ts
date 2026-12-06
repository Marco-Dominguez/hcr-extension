/* Caso en línea: Rust: macros propias y llamadas dentro de macros */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'Rust: macros propias y llamadas dentro de macros';

export function run() {
  const g = analyze([
    {
      path: 'src/lib.rs',
      text: `fn audit(msg: &str) {}

#[macro_export]
macro_rules! log_event {
    ($e:expr) => {
        audit(&format!("{}", $e))
    };
}

pub struct Order { total: u32 }
impl Order {
    pub fn total(&self) -> u32 { self.total }
}

pub fn report(o: &Order) {
    println!("total = {}", o.total());
    log_event!("report");
    let v = vec![o.total()];
}
`,
    },
  ]);
  check(g.nodes.some((n) => n.label === 'log_event!' && n.exported === true), 'macro log_event! es un bloque exportado');
  expectEdge(g, 'report', 'log_event!', 'call');
  expectEdge(g, 'log_event!', 'audit', 'call');
  expectEdge(g, 'report', 'Order.total', 'call');
}
