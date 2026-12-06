import { Component } from '@angular/core';
import { CartService } from './cart.service';

@Component({
  selector: 'app-cart',
  templateUrl: './cart.component.html',
})
export class CartComponent {
  constructor(private cart: CartService) {}
  get total() { return this.cart.sum(); }
  isEmpty() { return this.cart.count() === 0; }
  checkout() { this.cart.clear(); }
  remove(id: number) { this.cart.remove(id); }
  unusedInTemplate() {}
}
