import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { inventoryWriteSchema, type InventoryData } from "./simple-inventory";
export const readInventory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await (context.supabase as SupabaseClient).rpc("inventory_simple_read");
    if (error) throw Error(error.message);
    return data as InventoryData;
  });
export const writeInventory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((x: unknown) => inventoryWriteSchema.parse(x))
  .handler(async ({ context, data }) => {
    const { error } = await (context.supabase as SupabaseClient).rpc("inventory_simple_write", {
      p_operation: data.operation,
      p_action: data.request.action,
      p_data: data.request.data,
    });
    if (error) throw Error(error.message);
    return { saved: true };
  });
