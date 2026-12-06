/* Caso en línea: PowerShell: un nombre de función como argumento no es llamada */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'PowerShell: nombres de función como argumento';

export function run() {
  const g = analyze([
    {
      path: 'a.ps1',
      text: `function Get-Order { 1 }
function Save-Order { 2 }
function Show-Help {
  Write-Host Get-Order
  Get-Help Save-Order -Full
  if ($true) { Write-Output Get-Order }
}
function Run-All {
  $o = Get-Order
  Write-Host (Save-Order)
}
`,
    },
  ]);
  expectNoEdge(g, 'Show-Help', 'Get-Order', 'call');
  expectNoEdge(g, 'Show-Help', 'Save-Order', 'call');
  expectEdge(g, 'Run-All', 'Get-Order', 'call');
  expectEdge(g, 'Run-All', 'Save-Order', 'call');
}
