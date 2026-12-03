import test from "node:test";
import assert from "node:assert/strict";
import {
  readCheckoutDraft,
  saveCheckoutDraft,
  clearCheckoutDraft,
} from "../src/lib/checkout-draft.ts";
import { CheckoutPhoneSchema } from "../src/lib/checkout-phone.ts";
const values = new Map();
globalThis.sessionStorage = {
  getItem: (k) => values.get(k) ?? null,
  setItem: (k, v) => values.set(k, v),
  removeItem: (k) => values.delete(k),
};
const form = {
  customer_name: "Guest",
  customer_email: "guest@example.test",
  customer_phone: "",
  line1: "Teststr. 1",
  line2: "",
  city: "Berlin",
  state: "",
  postal_code: "10115",
  country: "DE",
  payment_method: "paypal",
  notes: "",
};
const billing = {
  customerType: "private",
  legalName: "",
  vatId: "",
  buyerReference: "",
  purchaseOrder: "",
  deliveryChannel: "email",
  portalInstructions: "",
  sameAsShipping: true,
  line1: "",
  line2: "",
  city: "",
  postalCode: "",
  emailConsent: true,
};
test("checkout recovery restores an incomplete guest draft but expires and isolates accounts", () => {
  saveCheckoutDraft({ owner: "guest", savedAt: Date.now(), form, billing });
  assert.deepEqual(readCheckoutDraft("guest").form, form);
  assert.equal(readCheckoutDraft("another-user"), null);
  assert.equal(readCheckoutDraft("guest"), null);
  saveCheckoutDraft({ owner: "guest", savedAt: Date.now() - 3 * 60 * 60 * 1000, form, billing });
  assert.equal(readCheckoutDraft("guest"), null);
  saveCheckoutDraft({ owner: "guest", savedAt: Date.now(), form, billing });
  clearCheckoutDraft();
  assert.equal(readCheckoutDraft("guest"), null);
  values.set("kaptan-checkout-draft", "invalid JSON");
  assert.equal(readCheckoutDraft("guest"), null);
});
test("optional checkout phone accepts empty input without allowing malformed short values", () => {
  assert.equal(CheckoutPhoneSchema.parse("  "), "");
  assert.equal(CheckoutPhoneSchema.parse("+49 123456789"), "+49 123456789");
  assert.equal(CheckoutPhoneSchema.safeParse("1").success, false);
});
