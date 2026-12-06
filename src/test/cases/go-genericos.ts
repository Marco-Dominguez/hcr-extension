/* Caso en línea: Go: genéricos */
import { analyze } from '../../analyzer';
import { expectEdge } from '../expect';

export const title = 'Go: genéricos';

export function run() {
  const g = analyze([
    {
      path: 'g.go',
      text: `package main

type Stack[T any] struct {
	items []T
}

func (s *Stack[T]) Push(v T) { s.grow() }
func (s *Stack[T]) grow()    {}

type Queue[T any] struct{}

func (q *Queue[T]) Push(v T) {}

func Map[T, U any](xs []T, f func(T) U) []U { return nil }

func main() {
	s := &Stack[int]{}
	s.Push(1)
	Map[int, string](nil, nil)
}
`,
    },
  ]);
  expectEdge(g, 'Stack.Push', 'Stack.grow', 'call');
  expectEdge(g, 'main', 'Stack.Push', 'call');
  expectEdge(g, 'main', 'Map', 'call');
  expectEdge(g, 'main', 'Stack', 'uses');
}
