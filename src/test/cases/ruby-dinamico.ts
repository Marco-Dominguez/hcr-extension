/* Caso en línea: Ruby: define_method y method_missing */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Ruby: define_method y method_missing';

export function run() {
  const g = analyze([
    {
      path: 'order.rb',
      text: `class Order
  define_method(:ship) do
    notify
  end
  def notify
  end
end

class Settings
  def method_missing(name, *args)
    lookup(name)
  end
  def lookup(name)
  end
end

class App
  def run
    order = Order.new
    order.ship
    settings = Settings.new
    settings.theme
  end
end
`,
    },
  ]);
  expectEdge(g, 'App#run', 'Order#ship', 'call');
  expectEdge(g, 'Order#ship', 'Order#notify', 'call');
  expectEdge(g, 'App#run', 'Settings#method_missing', 'call');
  expectNoEdge(g, 'App#run', 'Settings#lookup', 'call');
}
