import { z } from "zod";

const KEY = "kaptan-checkout-draft";
const MAX_AGE = 2 * 60 * 60 * 1000;
const text = z.string().max(1000);
export const CheckoutDraftSchema = z.object({
  owner: z.string(),
  savedAt: z.number(),
  fulfillment: z.enum(["delivery", "pickup"]).default("delivery"),
  form: z.object({
    customer_name: text,
    customer_email: text,
    customer_phone: text,
    line1: text,
    line2: text,
    city: text,
    state: text,
    postal_code: text,
    country: z.literal("DE"),
    payment_method: z.enum(["card", "paypal", "cod", "bank_transfer"]),
    notes: text,
  }),
  billing: z.object({
    customerType: z.enum(["private", "business", "public_authority"]),
    legalName: text,
    vatId: text,
    buyerReference: text,
    purchaseOrder: text,
    deliveryChannel: z.enum(["email", "portal"]),
    portalInstructions: text,
    sameAsShipping: z.boolean(),
    line1: text,
    line2: text,
    city: text,
    postalCode: text,
    emailConsent: z.boolean(),
  }),
});
export type CheckoutDraft = z.infer<typeof CheckoutDraftSchema>;
export function clearCheckoutDraft() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* Storage may be disabled. */
  }
}
export function readCheckoutDraft(owner: string): CheckoutDraft | null {
  try {
    const result = CheckoutDraftSchema.safeParse(JSON.parse(sessionStorage.getItem(KEY) ?? "null"));
    if (
      !result.success ||
      result.data.owner !== owner ||
      Date.now() - result.data.savedAt > MAX_AGE ||
      result.data.savedAt > Date.now()
    ) {
      clearCheckoutDraft();
      return null;
    }
    return result.data;
  } catch {
    clearCheckoutDraft();
    return null;
  }
}
export function saveCheckoutDraft(draft: CheckoutDraft) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(CheckoutDraftSchema.parse(draft)));
  } catch {
    /* Checkout still works without storage. */
  }
}
