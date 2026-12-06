/* Verificaciones de samples/razor: MVC (controlador, vista, parcial, view component) y Blazor */
import { Graph, expectEdge, expectNoEdge } from '../expect';

export default function check(g: Graph) {
  // controlador -> vista
  expectEdge(g, 'CartController.Index', '▶ Index.cshtml', 'call');
  expectEdge(g, 'CartController.Summary', '▶ _Summary.cshtml', 'call');
  expectEdge(g, 'MiniCartViewComponent.Invoke', '▶ Default.cshtml', 'call');
  // vista -> modelo, @inject (interfaz -> implementación), tag helpers, parcial, view component
  expectEdge(g, '▶ Index.cshtml', 'CartViewModel.IsEmpty', 'call');
  expectEdge(g, '▶ Index.cshtml', 'CartViewModel.Total', 'call');
  expectEdge(g, '▶ Index.cshtml', 'CartService.Currency', 'call');
  expectEdge(g, '▶ Index.cshtml', 'CartController.Checkout', 'call');
  expectEdge(g, '▶ Index.cshtml', '▶ _Summary.cshtml', 'call');
  expectEdge(g, '▶ Index.cshtml', 'MiniCartViewComponent.Invoke', 'call');
  expectEdge(g, '▶ _Summary.cshtml', 'CartController.Index', 'call');
  // Blazor: @onclick, expresiones y componentes hijos; el C# de @code se analiza
  expectEdge(g, '▶ Counter.razor', 'Counter.Increment', 'call');
  expectEdge(g, '▶ Counter.razor', 'Counter.Reset', 'call');
  expectEdge(g, '▶ Counter.razor', 'Counter.Format', 'call');
  expectEdge(g, '▶ Counter.razor', '▶ CounterLabel.razor', 'call');
  expectEdge(g, 'Counter.Increment', 'Counter.Log', 'call');
  expectNoEdge(g, '▶ Counter.razor', 'Counter.Log', 'call');
}
