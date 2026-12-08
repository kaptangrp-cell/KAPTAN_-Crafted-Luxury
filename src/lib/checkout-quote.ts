export type QuoteItem = { productId: string; variantId?: string | null; quantity: number };
export function calculateCheckoutQuote(
  items: QuoteItem[],
  products: { id: string; name: string; price: number; is_available: boolean | null }[],
  variants: {
    id: string;
    product_id: string;
    price_modifier: number | null;
    is_available: boolean | null;
  }[],
  fulfillment: "delivery" | "pickup" = "delivery",
) {
  const lines = items.map((item) => {
    const product = products.find((p) => p.id === item.productId);
    if (!product || product.is_available === false) throw Error("Product unavailable");
    const variant = item.variantId
      ? variants.find((v) => v.id === item.variantId && v.product_id === product.id)
      : null;
    if (item.variantId && (!variant || variant.is_available === false))
      throw Error("Product option unavailable");
    const cents = Math.round(
      (Number(product.price) + Number(variant?.price_modifier ?? 0) + Number.EPSILON) * 100,
    );
    if (!Number.isFinite(cents) || cents < 0) throw Error("Invalid product price");
    return {
      productId: item.productId,
      variantId: item.variantId ?? null,
      price: cents / 100,
      quantity: item.quantity,
    };
  });
  const subtotalCents = lines.reduce(
    (sum, line) => sum + Math.round(line.price * 100) * line.quantity,
    0,
  );
  const shippingCents = fulfillment === "pickup" || subtotalCents > 5000 ? 0 : 599;
  return {
    lines,
    subtotal: subtotalCents / 100,
    shipping: shippingCents / 100,
    total: (subtotalCents + shippingCents) / 100,
  };
}
