/* Caso en línea: PowerShell: llamadas indirectas */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'PowerShell: llamadas con &, Invoke-Expression y variables';

export function run() {
  const g = analyze([
    {
      path: 'a.ps1',
      text: `function Get-Order { 1 }
function Save-Order { 2 }
function Remove-Order { 3 }
function Send-Mail { 4 }
function Audit-Order { 5 }
function Run-All {
  & 'Get-Order'
  Invoke-Expression "Save-Order -Id 1"
  $rm = \${function:Remove-Order}
  & $rm
  $cmd = Get-Command Send-Mail
  Invoke-Command -ScriptBlock $cmd
  $name = 'Audit-Order'
  Write-Host $name
}
`,
    },
  ]);
  expectEdge(g, 'Run-All', 'Get-Order', 'call');
  expectEdge(g, 'Run-All', 'Save-Order', 'call');
  expectEdge(g, 'Run-All', 'Remove-Order', 'call');
  expectEdge(g, 'Run-All', 'Send-Mail', 'call');
  expectNoEdge(g, 'Run-All', 'Audit-Order', 'call');
}
