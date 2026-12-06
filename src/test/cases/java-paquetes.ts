/* Caso en línea: Java: clases con el mismo nombre en distintos paquetes */
import { analyze } from '../../analyzer';
import { check, expectEdge } from '../expect';

export const title = 'Java: clases con el mismo nombre en distintos paquetes';

export function run() {
  const g = analyze([
    { path: 'a/Mailer.java', text: 'package com.shop.mail;\npublic class Mailer {\n  public void send(String to) { }\n}\n' },
    { path: 'b/Mailer.java', text: 'package com.shop.sms;\npublic class Mailer {\n  public void send(String to) { }\n}\n' },
    { path: 'b/Alerts.java', text: 'package com.shop.sms;\npublic class Alerts {\n  private Mailer local;\n  void ping() { local.send("x"); }\n}\n' },
    {
      path: 'c/Orders.java',
      text: 'package com.shop.orders;\nimport com.shop.mail.Mailer;\npublic class Orders {\n  private Mailer mailer;\n  void confirm() { mailer.send("a@b.c"); }\n}\n',
    },
  ]);
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const target = (from: string) => g.edges.filter((e) => e.kind === 'call' && byId.get(e.from)?.label === from).map((e) => byId.get(e.to)!.file);
  expectEdge(g, 'Orders.confirm', 'Mailer.send', 'call');
  check(JSON.stringify(target('Orders.confirm')) === JSON.stringify(['a/Mailer.java']), 'Orders.confirm usa el Mailer importado (a/Mailer.java)');
  check(JSON.stringify(target('Alerts.ping')) === JSON.stringify(['b/Mailer.java']), 'Alerts.ping usa el Mailer de su paquete (b/Mailer.java)');
}
