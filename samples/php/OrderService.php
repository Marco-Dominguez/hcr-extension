<?php
declare(strict_types=1);

namespace App\Orders;

use App\Orders\Models\Order;

enum OrderStatus: string
{
    case Pending = 'pending';
    case Paid = 'paid';
}

class Product
{
    public function __construct(
        public readonly string $id,
        public readonly string $name,
        public readonly float $price,
        public int $stock = 0,
    ) {}
}

class OrderItem
{
    public function __construct(public Product $product, public int $quantity) {}
}

class Order
{
    /** @var OrderItem[] */
    public array $items = [];
    public OrderStatus $status = OrderStatus::Pending;
    public float $total = 0;
}

interface Inventory
{
    public function getProduct(string $id): Product;
    public function reserve(string $productId, int $quantity): void;
}

class MemoryInventory implements Inventory
{
    /** @var array<string, Product> */
    private array $products = [];

    public function __construct(array $products)
    {
        foreach ($products as $p) {
            $this->products[$p->id] = $p;
        }
    }

    public function getProduct(string $id): Product
    {
        if (!isset($this->products[$id])) {
            throw new \InvalidArgumentException("Producto $id no existe");
        }
        return $this->products[$id];
    }

    public function reserve(string $productId, int $quantity): void
    {
        $product = $this->getProduct($productId);
        if ($product->stock < $quantity) {
            throw new \RuntimeException('Stock insuficiente');
        }
        $product->stock -= $quantity;
    }
}

class OrderService
{
    public function __construct(private Inventory $inventory) {}

    private static function calculateLineTotal(OrderItem $item): float
    {
        return $item->product->price * $item->quantity;
    }

    public function calculateOrderTotal(Order $order): float
    {
        return array_sum(array_map(fn ($i) => self::calculateLineTotal($i), $order->items));
    }

    public function reserveOrderStock(Order $order): void
    {
        foreach ($order->items as $item) {
            $this->inventory->reserve($item->product->id, $item->quantity);
        }
    }

    public function processOrder(Order $order): Order
    {
        $order->total = $this->calculateOrderTotal($order);
        $this->reserveOrderStock($order);
        $order->status = OrderStatus::Paid;
        return $order;
    }
}

function makeService(): OrderService
{
    return new OrderService(new MemoryInventory([new Product('p1', 'Teclado', 40.0, 10)]));
}

$service = makeService();
$service->processOrder(new Order());
