/* Caso en línea: Dart/Flutter: árbol de widgets */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Dart/Flutter: árbol de widgets y callbacks';

export function run() {
  const g = analyze([
    {
      path: 'counter.dart',
      text: `import 'package:flutter/material.dart';

class CounterPage extends StatefulWidget {
  const CounterPage({super.key});
  @override
  State<CounterPage> createState() => _CounterPageState();
}

class _CounterPageState extends State<CounterPage> {
  int count = 0;

  void _increment() {
    setState(() => count++);
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      CountLabel(value: count),
      ElevatedButton(onPressed: _increment, child: const Text('+')),
    ]);
  }
}

class CountLabel extends StatelessWidget {
  final int value;
  const CountLabel({super.key, required this.value});
  @override
  Widget build(BuildContext context) => Text('$value');
}

class App extends StatelessWidget {
  @override
  Widget build(BuildContext context) => MaterialApp(home: CounterPage());
}`,
    },
  ]);
  expectEdge(g, '_CounterPageState.build', 'CountLabel.build', 'call');
  expectEdge(g, '_CounterPageState.build', '_CounterPageState._increment', 'call');
  expectEdge(g, 'App.build', '_CounterPageState.build', 'call');
}
