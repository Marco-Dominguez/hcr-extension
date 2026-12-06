/* Caso en línea: PowerShell: módulos e Import-Module */
import { analyze } from '../../analyzer';
import { check } from '../expect';

export const title = 'PowerShell: Import-Module, dot-source y Export-ModuleMember';

export function run() {
  const g = analyze([
    {
      path: 'modules/Orders.psm1',
      text: `function Get-Order { Format-Id 1 }
function Format-Id { param($x) $x }
Export-ModuleMember -Function Get-Order
`,
    },
    { path: 'legacy/old.ps1', text: 'function Get-Order { 0 }\nfunction Format-Id { 0 }\n' },
    { path: 'lib/util.ps1', text: 'function Write-Log { param($m) $m }\n' },
    {
      path: 'app.ps1',
      text: `Import-Module "$PSScriptRoot/modules/Orders.psm1"
. "$PSScriptRoot\\lib\\util.ps1"
function Start-App {
  Get-Order
  Write-Log "ok"
  Format-Id 2
}
`,
    },
  ]);
  const call = (from: string, to: string, file: string) =>
    g.edges.some((e) => {
      const a = g.nodes.find((n) => n.id === e.from);
      const b = g.nodes.find((n) => n.id === e.to);
      return e.kind === 'call' && a?.label === from && b?.label === to && b.file === file;
    });
  check(call('Start-App', 'Get-Order', 'modules/Orders.psm1') && !call('Start-App', 'Get-Order', 'legacy/old.ps1'), 'Start-App -> Get-Order [Orders.psm1]');
  check(call('Start-App', 'Write-Log', 'lib/util.ps1'), 'Start-App -> Write-Log [util.ps1]');
  check(!call('Start-App', 'Format-Id', 'modules/Orders.psm1'), 'Format-Id de Orders.psm1 es privada');
  check(call('Get-Order', 'Format-Id', 'modules/Orders.psm1'), 'Get-Order -> Format-Id dentro del módulo');
  check(g.nodes.find((n) => n.label === 'Format-Id' && n.file === 'modules/Orders.psm1')?.exported === false, 'Format-Id marcada como no exportada');
}
