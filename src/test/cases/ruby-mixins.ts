/* Caso en línea: Ruby: mixins y attr_reader con tipo */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Ruby: mixins (include/extend) y attr_reader';

export function run() {
  const g = analyze([
    {
      path: 'shop.rb',
      text: `module Loggable
  def log(msg)
  end
end

module Finders
  def find_by_ref(ref)
  end
end

class Repo
  def save(order)
  end
end

class Order
  include Loggable
  extend Finders
  attr_reader :repo

  def initialize
    @repo = Repo.new
  end

  def place
    log("placing")
    repo.save(self)
  end
end

class Checkout
  def run(ref)
    order = Order.new
    order.log("x")
    order.repo.save(order)
  end
end
`,
    },
  ]);
  expectEdge(g, 'Order', 'Loggable', 'implements');
  expectEdge(g, 'Order', 'Finders', 'implements');
  expectEdge(g, 'Order#place', 'Loggable#log', 'call');
  expectEdge(g, 'Order#place', 'Repo#save', 'call');
  expectEdge(g, 'Checkout#run', 'Loggable#log', 'call');
  expectEdge(g, 'Checkout#run', 'Repo#save', 'call');
}
