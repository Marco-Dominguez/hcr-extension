/* Caso en línea: PHP: plantillas mezcladas con HTML */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'PHP: plantillas mezcladas con HTML';

export function run() {
  const g = analyze([
    {
      path: 'list.phtml',
      text: `<?php
function price($p) { return number_format($p, 2); }
function badge($s) { return "<b>$s</b>"; }
?>
<ul>
<?php foreach ($items as $item): ?>
  <li class="it"><?= htmlspecialchars($item->name) ?> — <?= price($item->price) ?></li>
<?php endforeach; ?>
</ul>
<footer><?php echo badge('ok'); ?></footer>
`,
    },
  ]);
  expectEdge(g, '▶ list.phtml', 'price', 'call');
  expectEdge(g, '▶ list.phtml', 'badge', 'call');
}
