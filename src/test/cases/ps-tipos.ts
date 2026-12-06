/* Caso en línea: PowerShell: tipos de variables sin anotación */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'PowerShell: tipo de variables sin anotación';

export function run() {
  const g = analyze([
    {
      path: 'a.ps1',
      text: `class Order {
  [void] Ship() { }
  [void] Cancel() { }
}
class Repo {
  [void] Save([Order]$o) { }
}
class Service {
  [Repo]$Repo
  [void] Process([Order[]]$orders) {
    $r = $this.Repo
    foreach ($o in $orders) {
      $o.Cancel()
      $r.Save($o)
    }
  }
}
function New-Order {
  [OutputType([Order])]
  param()
  return [Order]::new()
}
function Ship-One {
  $o = New-Order
  $o.Ship()
}
`,
    },
  ]);
  expectEdge(g, 'Ship-One', 'Order.Ship', 'call');
  expectEdge(g, 'Service.Process', 'Repo.Save', 'call');
  expectEdge(g, 'Service.Process', 'Order.Cancel', 'call');
}
