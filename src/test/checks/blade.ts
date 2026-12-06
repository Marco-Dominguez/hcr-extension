/* Verificaciones de samples/blade: Laravel (view(), route(), @include, @extends, <x-componente>) */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'OrderController.index', '▶ index.blade.php', 'call');
  expectEdge(g, 'OrderController.show', '▶ show.blade.php', 'call');
  expectEdge(g, 'StatusBadge.render', '▶ status-badge.blade.php', 'call');
  expectEdge(g, '▶ index.blade.php', '▶ app.blade.php', 'call');
  expectEdge(g, '▶ index.blade.php', '▶ _row.blade.php', 'call');
  expectEdge(g, '▶ _row.blade.php', 'OrderController.show', 'call');
  expectEdge(g, '▶ _row.blade.php', 'OrderController.cancel', 'call');
  expectEdge(g, '▶ _row.blade.php', 'Order.formattedTotal', 'call');
  expectEdge(g, '▶ _row.blade.php', '▶ status-badge.blade.php', 'call');
}
