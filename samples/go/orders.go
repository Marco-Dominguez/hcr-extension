package orders

import (
	"errors"
	"fmt"
)

type OrderStatus int

const (
	Pending OrderStatus = iota
	Paid
)

type Product struct {
	ID    string `json:"id"`
	Name  string
	Price float64
	Stock int
}

type OrderItem struct {
	Product  *Product
	Quantity int
}

type Order struct {
	ID     string
	Items  []OrderItem
	Status OrderStatus
	Total  float64
}

type Inventory interface {
	GetProduct(id string) (*Product, error)
	Reserve(productID string, quantity int) error
}

type MemoryInventory struct {
	products map[string]*Product
}

func NewMemoryInventory(products []*Product) *MemoryInventory {
	inv := &MemoryInventory{products: map[string]*Product{}}
	for _, p := range products {
		inv.products[p.ID] = p
	}
	return inv
}

func (m *MemoryInventory) GetProduct(id string) (*Product, error) {
	p, ok := m.products[id]
	if !ok {
		return nil, fmt.Errorf("producto %s no existe", id)
	}
	return p, nil
}

func (m *MemoryInventory) Reserve(productID string, quantity int) error {
	product, err := m.GetProduct(productID)
	if err != nil {
		return err
	}
	if product.Stock < quantity {
		return errors.New("stock insuficiente")
	}
	product.Stock -= quantity
	return nil
}

type OrderService struct {
	inventory Inventory
}

func calculateLineTotal(item OrderItem) float64 {
	return item.Product.Price * float64(item.Quantity)
}

func (s *OrderService) CalculateOrderTotal(order *Order) float64 {
	total := 0.0
	for _, item := range order.Items {
		total += calculateLineTotal(item)
	}
	return total
}

func (s *OrderService) ReserveOrderStock(order *Order) error {
	for _, item := range order.Items {
		if err := s.inventory.Reserve(item.Product.ID, item.Quantity); err != nil {
			return err
		}
	}
	return nil
}

func (s *OrderService) ProcessOrder(order *Order) error {
	order.Total = s.CalculateOrderTotal(order)
	if err := s.ReserveOrderStock(order); err != nil {
		return err
	}
	order.Status = Paid
	return nil
}

func Run() {
	inv := NewMemoryInventory([]*Product{{ID: "p1", Name: "Teclado", Price: 40, Stock: 10}})
	service := &OrderService{inventory: inv}
	order := &Order{ID: "o1"}
	_ = service.ProcessOrder(order)
}
