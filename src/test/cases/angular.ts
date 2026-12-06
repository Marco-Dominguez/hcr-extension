/* Caso en línea: plantillas de Angular */
import * as path from 'path';
import { analyze, angularTemplateFiles } from '../../analyzer';
import { check, expectEdge, expectNoEdge } from '../expect';

export const title = 'Angular: plantillas (templateUrl y en línea), hijos, directivas y pipes';

const root = path.resolve('/ng');
const p = (f: string) => path.join(root, f);

const cartTs = `import { Component } from '@angular/core';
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
`;

const cartHtml = `<h2>Carrito</h2>
<!-- {{ unusedInTemplate() }} -->
@if (!isEmpty()) {
  @for (item of cart.items; track item.id) {
    <app-cart-item [item]="item" (removed)="remove(item.id)" appHighlight></app-cart-item>
  }
  <p>Total: {{ total | money }}</p>
  <button (click)="checkout()" [disabled]="isEmpty() || false">Pagar</button>
}
`;

const itemTs = `import { Component, Directive, Pipe, PipeTransform, Input, Output, EventEmitter } from '@angular/core';

@Component({
  selector: 'app-cart-item',
  template: \`
    <span>{{ label() }}</span>
    <button (click)="onRemove()">Quitar</button>
  \`,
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
`;

const serviceTs = `export class CartService {
  items: { id: number }[] = [];
  sum() { return 0; }
  count() { return this.items.length; }
  clear() { this.items = []; }
  remove(id: number) {}
}
`;

export async function run() {
  const ts = [
    { path: p('cart.component.ts'), text: cartTs },
    { path: p('cart-item.component.ts'), text: itemTs },
    { path: p('cart.service.ts'), text: serviceTs },
  ];
  const disk = new Map([[p('cart.component.html').toLowerCase(), cartHtml]]);
  const html = await angularTemplateFiles(ts, async (f) => disk.get(path.resolve(f).toLowerCase()));
  check(html.length === 1 && /cart\.component\.html$/.test(html[0].path), 'templateUrl: se carga cart.component.html');

  const g = analyze([...ts, ...html]);
  check(!g.warnings.length, `sin advertencias (${g.warnings.join('; ')})`);
  const tpl = g.nodes.find((n) => n.label === 'CartComponent · template');
  check(!!tpl && /\.html$/.test(tpl.file) && tpl.line === 0, 'la plantilla externa es un bloque de su .html');
  expectEdge(g, 'CartComponent · template', 'CartComponent.isEmpty', 'call');
  expectEdge(g, 'CartComponent · template', 'CartComponent.checkout', 'call');
  expectEdge(g, 'CartComponent · template', 'CartComponent.remove', 'call');
  expectEdge(g, 'CartComponent · template', 'CartComponent.get total', 'call');
  expectNoEdge(g, 'CartComponent · template', 'CartComponent.unusedInTemplate', 'call');
  expectEdge(g, 'CartComponent · template', 'CartItemComponent · template', 'call');
  expectEdge(g, 'CartComponent · template', 'HighlightDirective', 'uses');
  expectEdge(g, 'CartComponent · template', 'MoneyPipe.transform', 'call');
  // en línea
  const inline = g.nodes.find((n) => n.label === 'CartItemComponent · template');
  check(!!inline && /cart-item\.component\.ts$/.test(inline.file) && inline.line === 4, `la plantilla en línea apunta a su línea del .ts (${inline?.line})`);
  expectEdge(g, 'CartItemComponent · template', 'CartItemComponent.label', 'call');
  expectEdge(g, 'CartItemComponent · template', 'CartItemComponent.onRemove', 'call');
  // el TypeScript sigue igual: la inyección por constructor se resuelve
  expectEdge(g, 'CartComponent.checkout', 'CartService.clear', 'call');

  // sin el .html (no se pudo leer): no hay bloque, ni errores
  const solo = analyze(ts);
  check(!solo.nodes.some((n) => n.label === 'CartComponent · template') && !solo.warnings.length, 'sin el .html, el componente se analiza sin plantilla');
}
