/* Caso en línea: Twig (Symfony) y Jinja con Flask; detección del motor */
import { analyze } from '../../analyzer';
import { templateEngineOf } from '../../analyzer/serverTemplates';
import { check, expectEdge } from '../expect';

export const title = 'Plantillas de servidor: Twig + Symfony, Jinja + Flask y detección del motor';

export function run() {
  const sym = analyze([
    {
      path: 'src/Controller/CartController.php',
      text: `<?php
namespace App\\Controller;

class CartController extends AbstractController
{
    #[Route('/cart', name: 'cart_show')]
    public function show(): Response
    {
        return $this->render('cart/show.html.twig', []);
    }

    #[Route('/cart/pay', name: 'cart_pay')]
    public function pay(): Response
    {
        return $this->redirectToRoute('cart_show');
    }
}
`,
    },
    {
      path: 'src/Twig/AppExtension.php',
      text: `<?php
class AppExtension extends AbstractExtension
{
    public function getFilters(): array { return [new TwigFilter('price', [$this, 'formatPrice'])]; }
    public function formatPrice($v) { return $v; }
}
`,
    },
    {
      path: 'templates/cart/show.html.twig',
      text: `{% extends 'base.html.twig' %}
{% import 'macros.html.twig' as ui %}
{% block body %}
  {{ total|price }}
  {{ ui.button('Pagar') }}
  <a href="{{ path('cart_pay') }}">Pagar</a>
{% endblock %}
`,
    },
    { path: 'templates/base.html.twig', text: '<html>{% block body %}{% endblock %}</html>\n' },
    { path: 'templates/macros.html.twig', text: '{% macro button(label) %}<button>{{ label }}</button>{% endmacro %}\n' },
  ]);
  check(!sym.warnings.length, `Twig: sin advertencias (${sym.warnings.join('; ')})`);
  expectEdge(sym, 'CartController.show', '▶ show.html.twig', 'call');
  expectEdge(sym, '▶ show.html.twig', '▶ base.html.twig', 'call');
  expectEdge(sym, '▶ show.html.twig', 'AppExtension.formatPrice', 'call');
  expectEdge(sym, '▶ show.html.twig', 'macro button', 'call');
  expectEdge(sym, '▶ show.html.twig', 'CartController.pay', 'call');

  const flask = analyze([
    {
      path: 'app.py',
      text: `from flask import Flask, render_template
app = Flask(__name__)

@app.template_filter('money')
def money_filter(v):
    return v

@app.route('/')
def index():
    return render_template('index.jinja')

@app.route('/pay')
def pay():
    return 'ok'
`,
    },
    { path: 'templates/index.jinja', text: `<p>{{ 3|money }}</p>\n<a href="{{ url_for('pay') }}">Pagar</a>\n` },
  ]);
  expectEdge(flask, 'index', '▶ index.jinja', 'call');
  expectEdge(flask, '▶ index.jinja', 'money_filter', 'call');
  expectEdge(flask, '▶ index.jinja', 'pay', 'call');

  check(templateEngineOf('a/page.html', '<p onclick="x()">hola</p>') === undefined, 'un .html sin {% %} sigue siendo una página');
  check(templateEngineOf('a/page.html', '{% extends "base.html" %}') === 'jinja', 'un .html con {% extends %} es Django / Jinja');
  check(templateEngineOf('v/x.blade.php', '') === 'blade' && templateEngineOf('Pages/X.razor', '') === 'razor', 'Blade y Razor por extensión');
}
