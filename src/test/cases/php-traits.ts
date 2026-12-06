/* Caso en línea: PHP: traits */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = "PHP: traits";

export function run() {
  const g = analyze([
    {
      path: 'T.php',
      text: '<?php\ntrait Loggable {\n  public function log($m) { }\n}\nclass Audit {\n  public function log($m) { }\n}\nclass Order {\n  use Loggable;\n  public function pay() { $this->log("paid"); }\n}\n',
    },
  ]);
  expectEdge(g, 'Order', 'Loggable', 'extends');
  expectEdge(g, 'Order.pay', 'Loggable.log', 'call');
}
