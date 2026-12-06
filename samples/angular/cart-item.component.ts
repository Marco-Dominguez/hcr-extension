import { Component, Directive, Pipe, PipeTransform, Input, Output, EventEmitter } from '@angular/core';

@Component({
  selector: 'app-cart-item',
  template: `
    <span>{{ label() }}</span>
    <button (click)="onRemove()">Quitar</button>
  `,
})
export class CartItemComponent {
  @Input() item: any;
  @Output() removed = new EventEmitter<void>();
  label() { return this.item.name; }
  onRemove() { this.removed.emit(); }
}

@Directive({ selector: '[appHighlight]' })
export class HighlightDirective {}

@Pipe({ name: 'money' })
export class MoneyPipe implements PipeTransform {
  transform(v: number) { return v.toFixed(2); }
}
