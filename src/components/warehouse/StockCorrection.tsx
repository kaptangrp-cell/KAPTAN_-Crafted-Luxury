import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { manageWarehouse } from "@/lib/warehouse.functions";
import { WarehouseAdminSchema, type UnitLabel, type WarehouseDashboard } from "@/lib/warehouse";

export function StockCorrection({
  products,
  onCreated,
  onSetup,
}: {
  products: NonNullable<WarehouseDashboard["products"]>;
  onCreated: (labels: UnitLabel[], reason: string) => void;
  onSetup?: () => void;
}) {
  const { i18n } = useTranslation();
  const tr = (en: string, de: string) => (i18n.language.startsWith("de") ? de : en);
  const create = useServerFn(manageWarehouse);
  const [variant, setVariant] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [location, setLocation] = useState("Main");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const pending = useRef<{ body: string; operation: string } | null>(null);
  return (
    <form
      className="space-y-4 rounded-xl border border-gold/30 p-5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setError("");
        try {
          const data = { variantId: variant, quantity, location };
          const body = JSON.stringify(data);
          if (pending.current?.body !== body)
            pending.current = { body, operation: crypto.randomUUID() };
          const request = WarehouseAdminSchema.parse({
            action: "labels",
            data,
            operation: pending.current.operation,
          });
          const labels = await create({ data: request });
          if (!Array.isArray(labels))
            throw new Error(
              tr(
                "Labels could not be loaded. Please retry.",
                "Etiketten konnten nicht geladen werden. Bitte erneut versuchen.",
              ),
            );
          onCreated(labels, reason.trim());
          pending.current = null;
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        } finally {
          lock.current = false;
          setBusy(false);
        }
      }}
    >
      <h3 className="font-serif text-xl">
        {tr("Add missed stock without an invoice", "Fehlenden Bestand ohne Rechnung erfassen")}
      </h3>
      <p className="text-sm text-muted-foreground">
        {tr(
          "Use this for goods already on your shelf that were not recorded. No invoice or purchase is created. Print one label per item, then confirm receipt to increase stock.",
          "Für bereits vorhandene, bisher nicht erfasste Ware. Es wird keine Rechnung und kein Einkauf angelegt. Drucken Sie je Artikel ein Etikett und bestätigen Sie anschließend den Eingang, um den Bestand zu erhöhen.",
        )}
      </p>
      <fieldset disabled={busy} className="space-y-4">
        <label className="block">
          {tr("Product / option", "Produkt / Variante")}
          <select
            required
            value={variant}
            onChange={(e) => setVariant(e.target.value)}
            className="warehouse-input"
          >
            <option value="">{tr("Select a product", "Produkt auswählen")}</option>
            {products.map((p) => (
              <optgroup key={p.id} label={p.name}>
                {p.managed && p.variants.length ? (
                  p.variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {p.name} · {v.name}
                    </option>
                  ))
                ) : (
                  <option disabled>
                    {tr("Set up item tracking first", "Zuerst Einzelartikelverfolgung einrichten")}
                  </option>
                )}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label>
            {tr("Quantity", "Menge")}
            <input
              className="warehouse-input"
              type="number"
              min={1}
              max={200}
              required
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
            />
          </label>
          <label>
            {tr("Shelf / location", "Regal / Lagerort")}
            <input
              className="warehouse-input"
              required
              maxLength={80}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </label>
        </div>
        <label className="block">
          {tr("Reason for correction", "Grund der Korrektur")}
          <input
            className="warehouse-input"
            required
            minLength={3}
            maxLength={250}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <button className="warehouse-button" disabled={!variant || !reason.trim()}>
          {tr("Create labels — no invoice needed", "Etiketten erstellen — ohne Rechnung")}
        </button>
        {onSetup && (
          <button type="button" className="ml-4 text-gold underline" onClick={onSetup}>
            {tr("Set up a missing product option", "Fehlende Produktvariante einrichten")}
          </button>
        )}
      </fieldset>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}
