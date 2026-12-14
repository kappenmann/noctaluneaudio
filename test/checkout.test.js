const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../checkout.js'), 'utf8');
function setup(blocked = false) {
  const opened = [], fallback = [], scripts = [];
  const links = ['noctatape', 'everything-bundle'].map(slug => ({
    dataset: { freemiusProduct: slug }, href: 'https://checkout.freemius.com/' + slug,
    setAttribute() {}, removeAttribute() {}, addEventListener(type, cb) { this.click = cb; }
  }));
  const window = {
    setTimeout, clearTimeout, location: { assign(url) { fallback.push(url); } }
  };
  const document = {
    querySelectorAll: () => links, createElement: () => ({}),
    head: { appendChild(script) {
      scripts.push(script.src);
      if (blocked) return script.onerror();
      window.FS = { Checkout: class { constructor(config) { this.config = config; } open(options) { opened.push({ config: this.config, options }); } } };
      script.onload();
    } }
  };
  vm.runInNewContext(source, { window, document, Map, Promise, Error });
  return { links, opened, fallback, scripts };
}
test('checkout loads on click and selects correct USD lifetime product for each button', async () => {
  const f = setup(); assert.equal(f.scripts.length, 0);
  for (const link of f.links) await link.click({ button: 0, preventDefault() {} });
  assert.equal(f.scripts.length, 1);
  assert.deepEqual(f.opened.map(x => x.options.product_id), [48349, 48352]);
  assert.deepEqual(f.opened.map(x => x.options.pricing_id), [134286, 134290]);
  assert.ok(f.opened.every(x => x.options.currency === 'usd' && x.options.billing_cycle === 'lifetime'));
});
test('blocked overlay falls back to hosted checkout; modified clicks remain native', async () => {
  const f = setup(true);
  await f.links[0].click({ button: 0, ctrlKey: true }); assert.equal(f.scripts.length, 0);
  await f.links[0].click({ button: 0, preventDefault() {} }); assert.equal(f.fallback[0], f.links[0].href);
});
test('all five HTML buttons use Freemius with no Lemon or EUR checkout content', () => {
  let buttons = 0;
  for (const file of ['shop/index.html', 'shop/noctatape/index.html', 'shop/everything-bundle/index.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.ok(!/lemonsqueezy|Lemon Squeezy|&euro;/.test(html));
    assert.ok(html.includes('/checkout.js')); assert.ok(html.includes('USD'));
    buttons += (html.match(/data-freemius-product=/g) || []).length;
  }
  assert.equal(buttons, 5);
});
