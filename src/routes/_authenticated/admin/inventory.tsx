import { createFileRoute } from "@tanstack/react-router";
import { InventoryWorkspace } from "@/components/warehouse/InventoryWorkspace";
export const Route = createFileRoute("/_authenticated/admin/inventory")({
  component: InventoryWorkspace,
});
