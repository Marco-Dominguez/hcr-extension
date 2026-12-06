/* Caso en línea: sobrecargas (Java y C#) */
import { analyze } from '../../analyzer';
import { expectEdgeSig, expectNoEdgeSig } from '../expect';

export const title = "sobrecargas (Java y C#)";

export function run() {
  const java = analyze([
    {
      path: 'Over.java',
      text: `class Printer {
  void show(String a) { }
  void show(String a, int times) { }
  void run() { show("x", 2); }
  void once() { this.show("y"); }
}`,
    },
  ]);
  expectEdgeSig(java, 'Printer.run', 'Printer.show', 'int times');
  expectNoEdgeSig(java, 'Printer.run', 'Printer.show', 'show(String a)');
  expectEdgeSig(java, 'Printer.once', 'Printer.show', 'show(String a)');
  const cs = analyze([
    {
      path: 'Over.cs',
      text: `class Printer {
  public void Print(string a) { }
  public void Print(string a, int times) { }
  public void Run() { Print("x", 2); }
}`,
    },
  ]);
  expectEdgeSig(cs, 'Printer.Run', 'Printer.Print', 'int times');
}
