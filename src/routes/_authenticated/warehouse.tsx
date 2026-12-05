import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { InventoryWorkspace } from "@/components/warehouse/InventoryWorkspace";
import { WarehouseFulfilment } from "@/components/warehouse/WarehouseFulfilment";
export const Route = createFileRoute("/_authenticated/warehouse")({ component: Warehouse });
function Warehouse() {
  const [fulfil, setFulfil] = useState(false);
  const { i18n } = useTranslation();
  const de = i18n.language.startsWith("de");
  return (
    <>
      <div className="mx-auto max-w-7xl px-6 pt-5">
        <button className="warehouse-button" onClick={() => setFulfil(!fulfil)}>
          {fulfil
            ? de
              ? "Zurück zum Bestand"
              : "Back to inventory"
            : de
              ? "Onlinebestellungen packen & versenden"
              : "Pack & dispatch online orders"}
        </button>
      </div>
      {fulfil ? <WarehouseFulfilment /> : <InventoryWorkspace />}
    </>
  );
}
