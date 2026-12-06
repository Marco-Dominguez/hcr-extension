/* Caso en línea: C++: inferencia de auto */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'C++: auto desde métodos, iteradores y lambdas';

export function run() {
  const g = analyze([
    {
      path: 'service.cpp',
      text: `#include <vector>
#include <algorithm>
class Order { public: double total() const { return 0; } void ship() {} void cancel() {} };
class Parcel { public: double total() const { return 1; } void ship() {} void cancel() {} void track() {} };
class Repo {
public:
  Order find(int id) { return Order(); }
  std::vector<Order> all() { return {}; }
};
class Service {
  Repo repo_;
  std::vector<Order> orders_;
public:
  void run() {
    auto o = repo_.find(1);
    o.ship();
    auto list = this->repo_.all();
    for (auto it = list.begin(); it != list.end(); ++it) { it->total(); }
    auto first = orders_.front();
    first.cancel();
    auto pick = [&](const Order& x) { return x.total(); };
    std::for_each(orders_.begin(), orders_.end(), [](auto& each) { each.cancel(); });
  }
};
`,
    },
  ]);
  expectEdge(g, 'Service::run', 'Repo::find', 'call');
  expectEdge(g, 'Service::run', 'Order::ship', 'call');
  expectEdge(g, 'Service::run', 'Order::total', 'call');
  expectEdge(g, 'Service::run', 'Order::cancel', 'call');
  expectNoEdge(g, 'Service::run', 'Parcel::ship', 'call');
  expectNoEdge(g, 'Service::run', 'Parcel::total', 'call');
  expectNoEdge(g, 'Service::run', 'Parcel::cancel', 'call');
}
