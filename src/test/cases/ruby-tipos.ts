/* Caso en línea: Ruby: tipos de YARD y Sorbet */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Ruby: tipos de parámetros con YARD y Sorbet';

export function run() {
  const g = analyze([
    {
      path: 'billing.rb',
      text: `class Invoice
  def send_mail
  end
end

class Order
  def send_mail
  end
end

class Repo
  # @param ref [String]
  # @return [Invoice]
  def find(ref)
    Invoice.new
  end
end

class Billing
  # @param repo [Repo] donde se buscan
  def initialize(repo)
    @repo = repo
  end

  sig { params(invoice: Invoice).returns(T::Boolean) }
  def deliver(invoice)
    invoice.send_mail
  end

  def run(ref)
    inv = @repo.find(ref)
    inv.send_mail
  end
end
`,
    },
  ]);
  expectEdge(g, 'Billing#deliver', 'Invoice#send_mail', 'call');
  expectNoEdge(g, 'Billing#deliver', 'Order#send_mail', 'call');
  expectEdge(g, 'Billing#run', 'Repo#find', 'call');
  expectEdge(g, 'Billing#run', 'Invoice#send_mail', 'call');
  expectNoEdge(g, 'Billing#run', 'Order#send_mail', 'call');
}
