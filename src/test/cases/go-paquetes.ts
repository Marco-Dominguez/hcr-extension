/* Caso en línea: Go: llamadas entre paquetes propios */
import { analyze } from '../../analyzer';
import { expectEdge, expectNoEdge } from '../expect';

export const title = 'Go: llamadas entre paquetes propios';

export function run() {
  const g = analyze([
    {
      path: 'orders/service.go',
      text: `package orders

type Service struct{}

func NewService() *Service { return &Service{} }

func (s *Service) Place(id string) error { return nil }

func Join(a, b string) string { return a + b }
`,
    },
    {
      path: 'cmd/main.go',
      text: `package main

import (
	"fmt"
	"strings"
	ord "example.com/shop/orders"
)

func main() {
	svc := ord.NewService()
	svc.Place("o1")
	fmt.Println(strings.Join([]string{"a"}, ","))
}
`,
    },
  ]);
  expectEdge(g, 'main', 'NewService', 'call');
  expectEdge(g, 'main', 'Service.Place', 'call');
  expectNoEdge(g, 'main', 'Join', 'call');
}
