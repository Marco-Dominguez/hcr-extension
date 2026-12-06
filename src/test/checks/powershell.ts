/* Verificaciones de samples/powershell */
import { Graph, expectEdge } from '../expect';

export default function check(g: Graph) {
  expectEdge(g, 'Invoke-Deploy', 'Invoke-Build', 'call');
  expectEdge(g, 'Invoke-Deploy', 'Get-CurrentVersion', 'call');
  expectEdge(g, 'Invoke-Deploy', 'Release.constructor', 'call');
  expectEdge(g, 'Invoke-Deploy', 'Release.Publish', 'call');
  expectEdge(g, 'Release.Publish', 'Write-Log', 'call');
  expectEdge(g, 'Release.Publish', 'Release.Describe', 'call');
  expectEdge(g, 'Invoke-Build', 'Write-Log', 'call');
  expectEdge(g, '▶ Deploy.ps1', 'Invoke-Deploy', 'call');
}
