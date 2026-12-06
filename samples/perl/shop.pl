#!/usr/bin/perl
# Tienda de ejemplo en Perl: paquetes como clases, herencia con use parent y llamadas $self->metodo()
use strict;
use warnings;

package Shop::Inventory;

sub new {
    my ($class, @products) = @_;
    my $self = bless { products => {}, stock => {} }, $class;
    for my $p (@products) {
        $self->{products}{ $p->{id} } = $p;
        $self->{stock}{ $p->{id} } = 10;
    }
    return $self;
}

sub get_product {
    my ($self, $id) = @_;
    my $p = $self->{products}{$id} or die "producto desconocido: $id";
    return $p;
}

sub reserve {
    my ($self, $product_id, $quantity) = @_;
    my $product = $self->get_product($product_id);
    my $left = $self->{stock}{ $product->{id} } - $quantity;
    die "sin existencias" if $left < 0;
    $self->{stock}{ $product->{id} } = $left;
}

package Shop::LoggedInventory;
use parent -norequire, 'Shop::Inventory';

sub reserve {
    my ($self, @args) = @_;
    print "reservando $args[0]\n";
    $self->SUPER::reserve(@args);
}

package Shop::OrderService;

sub new {
    my ($class, %args) = @_;
    return bless { inventory => Shop::LoggedInventory->new(@{ $args{products} }) }, $class;
}

sub line_total {
    my ($item) = @_;
    return $item->{product}{price} * $item->{quantity};
}

sub calculate_total {
    my ($self, $order) = @_;
    my $total = 0;
    $total += line_total($_) for @{ $order->{items} };
    return $total;
}

sub process_order {
    my ($self, $order) = @_;
    $order->{total} = $self->calculate_total($order);
    for my $item (@{ $order->{items} }) {
        $self->{inventory}->reserve($item->{product}{id}, $item->{quantity});
    }
    $order->{status} = 'paid';
    return $order;
}

package main;

sub money { return sprintf('$%.2f', shift) }

my $keyboard = { id => 'p1', name => 'Teclado', price => 40 };
my $service = Shop::OrderService->new(products => [$keyboard]);
my $order = $service->process_order({ items => [{ product => $keyboard, quantity => 2 }] });
print money($order->{total}), "\n";
