from django.urls import path
from . import views

app_name = 'shop'
urlpatterns = [
    path('cart/', views.cart, name='cart'),
    path('checkout/', views.checkout, name='checkout'),
    path('orders/', views.OrderListView.as_view(), name='orders'),
]
