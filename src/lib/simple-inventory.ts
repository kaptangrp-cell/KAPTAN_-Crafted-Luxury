import { z } from "zod";
export const inventoryStatuses = [
  "in_stock",
  "reserved",
  "sold",
  "returned",
  "damaged",
  "lost",
  "expected",
] as const;
export type InventoryStatus = (typeof inventoryStatuses)[number];
export interface InventoryUnit {
  id: string;
  product_id: string;
  variant_id: string;
  unit_number: string;
  name: string;
  sku: string;
  variant: string;
  location: string;
  state: string;
  status: InventoryStatus;
  barcode_enabled: boolean;
  order_id: string | null;
  created_at: string;
}
export interface InventoryProduct {
  id: string;
  name: string;
  sku: string;
  stock: number | null;
  managed: boolean;
  variants: { id: string; name: string; stock: number | null; active: boolean }[];
}
export interface InventoryData {
  admin: boolean;
  permissions: string[];
  products: InventoryProduct[];
  units: InventoryUnit[];
  locations: { name: string; active: boolean }[];
  events: {
    id: number;
    unit_id: string;
    unit_number: string;
    name: string;
    old_state: string | null;
    new_state: string;
    reason: string;
    created_at: string;
    old_location: string;
    new_location: string;
  }[];
}
const ids = z.array(z.string().uuid()).min(1).max(1000);
const reason = z.string().trim().max(300);
export const inventoryWriteSchema = z.object({
  operation: z.string().uuid(),
  request: z.discriminatedUnion("action", [
    z.object({
      action: z.literal("add"),
      data: z.object({
        lines: z
          .array(
            z.object({
              variant: z.string().uuid(),
              quantity: z.number().int().min(1).max(1000),
              location: z.string().trim().min(1).max(80),
            }),
          )
          .min(1)
          .max(100),
        barcode: z.boolean(),
        reason,
      }),
    }),
    z.object({
      action: z.literal("activate"),
      data: z.object({
        product: z.string().uuid(),
        lines: z
          .array(
            z.object({
              variant: z.string().uuid().nullable(),
              quantity: z.number().int().min(0).max(10000),
            }),
          )
          .min(1)
          .max(100),
      }),
    }),
    z.object({ action: z.literal("barcode"), data: z.object({ ids }) }),
    z.object({
      action: z.literal("transfer"),
      data: z.object({ ids, location: z.string().trim().min(1).max(80), reason }),
    }),
    z.object({
      action: z.literal("status"),
      data: z.object({
        ids,
        status: z.enum(["in_stock", "reserved", "sold", "returned", "damaged", "lost"]),
        reason: reason.min(1),
      }),
    }),
    z.object({
      action: z.literal("location"),
      data: z.object({ name: z.string().trim().min(1).max(80), active: z.boolean() }),
    }),
  ]),
});
export type InventoryRequest = z.infer<typeof inventoryWriteSchema>["request"];
/** CSV uses stable variant IDs; names and SKUs are displayed in the downloadable template. */
export function parseInventoryCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(value.trim());
      value = "";
    } else if (c === "\n" && !quoted) {
      row.push(value.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = "";
    } else if (c !== "\r") value += c;
  }
  if (quoted) throw Error("Unclosed CSV quote");
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  const header = rows.shift()?.map((x) => x.replace(/^\uFEFF/, "").toLowerCase());
  if (!header || !["variant_id", "quantity", "location"].every((x) => header.includes(x)))
    throw Error("CSV needs variant_id,quantity,location columns");
  if (!rows.length || rows.length > 100) throw Error("CSV must contain 1–100 rows");
  return rows.map((r, index) => {
    const variant = r[header.indexOf("variant_id")],
      quantity = Number(r[header.indexOf("quantity")]),
      location = r[header.indexOf("location")];
    const result = z
      .object({
        variant: z.string().uuid(),
        quantity: z.number().int().min(1).max(1000),
        location: z.string().min(1).max(80),
      })
      .safeParse({ variant, quantity, location });
    if (!result.success) throw Error(`Invalid CSV row ${index + 2}`);
    return result.data;
  });
}
