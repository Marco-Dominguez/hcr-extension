const items = [];

function initCart() {
  items.length = 0;
  renderTotal();
}

function addToCart(qty) {
  items.push(Number(qty));
  renderTotal();
}

function cartTotal() {
  return items.reduce((a, b) => a + b, 0);
}

function renderTotal() {
  document.getElementById('total').textContent = String(cartTotal());
}

function applyCoupon(code) {
  if (code === 'DESC10') renderTotal();
}

function couponBox() {
  return { code: '' };
}

function unusedHelper() {}
