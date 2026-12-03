import { z } from "zod";
export const CheckoutPhoneSchema = z
  .string()
  .trim()
  .max(40)
  .refine((value) => !value || value.length >= 3, "Enter a valid phone number or leave it blank.");
export function shippingPhoneRequired() {
  return process.env.SHIPPING_PHONE_REQUIRED === "true";
}
