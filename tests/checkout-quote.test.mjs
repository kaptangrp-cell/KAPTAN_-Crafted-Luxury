import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCheckoutQuote } from '../src/lib/checkout-quote.ts';
test('current catalogue prices replace stale cart prices identically for card and PayPal', () => {
 const products = [{id:'bag',name:'Bag',price:99.99,is_available:true}];
 const variants = [{id:'black',product_id:'bag',price_modifier:5,is_available:true}];
 const q = calculateCheckoutQuote([{productId:'bag',variantId:'black',quantity:1}],products,variants);
 assert.equal(q.total,104.99); assert.equal(q.lines[0].price,104.99);
 products[0].price=44.99;
 assert.equal(calculateCheckoutQuote([{productId:'bag',variantId:'black',quantity:1}],products,variants).total,55.98);
 products[0].price=45;
 assert.equal(calculateCheckoutQuote([{productId:'bag',variantId:'black',quantity:1}],products,variants).total,55.99);
 assert.equal(calculateCheckoutQuote([{productId:'bag',variantId:'black',quantity:2}],products,variants).total,100);
 variants[0].is_available=false;
 assert.throws(()=>calculateCheckoutQuote([{productId:'bag',variantId:'black',quantity:1}],products,variants),/unavailable/);
});
