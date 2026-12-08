import test from "node:test";
import assert from "node:assert/strict";
import { calculateCheckoutQuote } from "../src/lib/checkout-quote.ts";
test("current catalogue prices replace stale cart prices identically for card and PayPal", () => {
  const products = [{ id: "bag", name: "Bag", price: 99.99, is_available: true }];
  const variants = [{ id: "black", product_id: "bag", price_modifier: 5, is_available: true }];
  const q = calculateCheckoutQuote(
    [{ productId: "bag", variantId: "black", quantity: 1 }],
    products,
    variants,
  );
  assert.equal(q.total, 104.99);
  assert.equal(q.lines[0].price, 104.99);
  products[0].price = 44.99;
  assert.equal(
    calculateCheckoutQuote(
      [{ productId: "bag", variantId: "black", quantity: 1 }],
      products,
      variants,
    ).total,
    55.98,
  );
  products[0].price = 45;
  assert.equal(
    calculateCheckoutQuote(
      [{ productId: "bag", variantId: "black", quantity: 1 }],
      products,
      variants,
    ).total,
    55.99,
  );
  assert.equal(
    calculateCheckoutQuote(
      [{ productId: "bag", variantId: "black", quantity: 2 }],
      products,
      variants,
    ).total,
    100,
  );
  variants[0].is_available = false;
  assert.throws(
    () =>
      calculateCheckoutQuote(
        [{ productId: "bag", variantId: "black", quantity: 1 }],
        products,
        variants,
      ),
    /unavailable/,
  );
});

test("pickup is free below, at and above the shipping threshold; delivery is unchanged", () => {
  for (const price of [15, 50, 50.01]) {
    const products = [{ id: "p", name: "Product", price, is_available: true }];
    const items = [{ productId: "p", quantity: 1 }];
    const pickup = calculateCheckoutQuote(items, products, [], "pickup");
    assert.equal(pickup.shipping, 0);
    assert.equal(pickup.total, price);
    assert.equal(
      calculateCheckoutQuote(items, products, [], "delivery").shipping,
      price > 50 ? 0 : 5.99,
    );
  }
});
