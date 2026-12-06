from django.shortcuts import render
from django.views.generic import ListView
from .models import Order


def cart(request):
    order = Order()
    return render(request, 'shop/cart.html', {'order': order})


def checkout(request):
    return render(request, 'shop/done.html')


class OrderListView(ListView):
    template_name = 'shop/orders.html'

    def get_queryset(self):
        return []
