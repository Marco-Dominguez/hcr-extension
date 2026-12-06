from django import template

register = template.Library()


@register.filter
def money(value):
    return "%.2f" % value


@register.simple_tag
def cart_badge(count):
    return str(count)
