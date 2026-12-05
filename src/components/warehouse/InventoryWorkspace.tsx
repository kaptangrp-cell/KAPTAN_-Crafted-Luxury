import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useTranslation } from "react-i18next";
import { readInventory, writeInventory } from "@/lib/simple-inventory.functions";
import {
  inventoryStatuses,
  parseInventoryCsv,
  type InventoryRequest,
  type InventoryUnit,
  type InventoryProduct,
} from "@/lib/simple-inventory";
import { useAuthStore } from "@/stores/authStore";
import { QrCamera } from "./QrCamera";
import { createInventoryDefaultVariant } from "@/lib/warehouse.functions";
import { FestivalBasket } from "./FestivalBasket";
import { OperationsDesk } from "./OperationsDesk";

export function InventoryWorkspace() {
  const { i18n } = useTranslation();
  const tr = (en: string, de: string) => (i18n.language.startsWith("de") ? de : en);
  const names: Record<string, string> = {
    in_stock: tr("In stock", "Auf Lager"),
    reserved: tr("Reserved", "Reserviert"),
    sold: tr("Sold", "Verkauft"),
    returned: tr("Returned / inspect", "Retoure / prüfen"),
    damaged: tr("Damaged", "Beschädigt"),
    lost: tr("Lost", "Verloren"),
    expected: tr("Awaiting receipt", "Eingang ausstehend"),
  };
  const user = useAuthStore((s) => s.user),
    read = useServerFn(readInventory),
    write = useServerFn(writeInventory),
    defaultVariant = useServerFn(createInventoryDefaultVariant),
    client = useQueryClient();
  const query = useQuery({
    queryKey: ["simple-inventory", user?.id],
    queryFn: () => read(),
    refetchInterval: 15000,
    retry: false,
  });
  const [tab, setTab] = useState("stock"),
    [view, setView] = useState("table"),
    [search, setSearch] = useState(""),
    [status, setStatus] = useState(""),
    [location, setLocation] = useState(""),
    [selected, setSelected] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [camera, setCamera] = useState(false);
  const [lines, setLines] = useState([{ variant: "", quantity: 1, location: "Warehouse" }]),
    [barcode, setBarcode] = useState(false),
    [reason, setReason] = useState(""),
    [pendingAction, setPendingAction] = useState<{
      status?: string;
      location?: string;
      ids: string[];
    } | null>(null);
  const [newLocation, setNewLocation] = useState("");
  const lock = useRef(false),
    pending = useRef<{ body: string; operation: string } | null>(null);
  const data = query.data;
  const can = (p: string) => !!data && (data.admin || data.permissions.includes(p));
  async function mutate(request: InventoryRequest) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const body = JSON.stringify(request);
    if (pending.current?.body !== body) pending.current = { body, operation: crypto.randomUUID() };
    try {
      await write({ data: { operation: pending.current.operation, request } });
      pending.current = null;
      await client.invalidateQueries({ queryKey: ["simple-inventory"] });
      setSelected([]);
      setNotice(
        tr(
          "Saved. Stock and movement history updated.",
          "Gespeichert. Bestand und Verlauf aktualisiert.",
        ),
      );
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function download(bytes: BlobPart, name: string, type: string) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function pdf(units: InventoryUnit[]) {
    if (!units.length) return;
    setBusy(true);
    setError("");
    try {
      const { buildInventoryLabelPdf, loadInventoryLabelLogo } =
        await import("@/lib/inventory-label-pdf");
      const bytes = await buildInventoryLabelPdf(units, await loadInventoryLabelLogo());
      download(new Uint8Array(bytes), "KAPTAN-labels-4x6.pdf", "application/pdf");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (query.isPending)
    return <p role="status">{tr("Loading inventory…", "Bestand wird geladen…")}</p>;
  if (!data)
    return (
      <div role="alert" className="p-6 text-red-300">
        {query.error?.message}
        <button className="warehouse-button ml-3" onClick={() => query.refetch()}>
          {tr("Retry", "Erneut versuchen")}
        </button>
      </div>
    );
  const filtered = data.units.filter(
    (u) =>
      (!status || u.status === status) &&
      (!location || u.location === location) &&
      [u.name, u.variant, u.unit_number, u.sku]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const chosen = data.units.filter((u) => selected.includes(u.id));
  const activeLocations = data.locations.filter((l) => l.active);
  const labelUnits = (chosen.length ? chosen : filtered).filter((u) => u.barcode_enabled);
  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const statusPermission = (s: string) =>
    s === "sold" ? "sell" : s === "returned" ? "return" : "inspect";
  const canSetStatus = (status: string, units: InventoryUnit[]) =>
    can(statusPermission(status)) ||
    (status === "in_stock" &&
      units.length > 0 &&
      units.every((u) => u.state === "expected") &&
      can("receive"));
  const historyStatus = (state: string | null) => {
    if (!state) return "—";
    const aliases: Record<string, string> = {
      available: "in_stock",
      packed: "reserved",
      dispatched: "sold",
      quarantine: "returned",
    };
    return names[aliases[state] ?? state] ?? state;
  };
  function csvTemplate() {
    const esc = (x: string) => '"' + x.replaceAll('"', '""') + '"';
    download(
      "variant_id,quantity,location,product,variant\n" +
        data!.products
          .flatMap((p) =>
            p.variants.map((v) => [v.id, "1", "Warehouse", esc(p.name), esc(v.name)].join(",")),
          )
          .join("\n"),
      "KAPTAN-stock-template.csv",
      "text/csv",
    );
  }
  return (
    <main className="warehouse-workspace mx-auto max-w-7xl space-y-5 p-3 text-white md:p-6">
      <header>
        <p className="text-xs tracking-widest text-gold">KAPTAN</p>
        <h1 className="font-serif text-3xl">{tr("Inventory", "Bestandsverwaltung")}</h1>
        <p className="mt-2 text-sm text-white/60">
          {tr(
            "Add stock. Move items. Print labels. One shared stock balance.",
            "Bestand erfassen. Artikel bewegen. Etiketten drucken. Ein gemeinsamer Bestand.",
          )}
        </p>
      </header>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [tr("Available", "Verfügbar"), data.products.reduce((n, p) => n + (p.stock ?? 0), 0)],
          ...["reserved", "sold", "damaged", "lost", "returned"].map((s) => [
            names[s],
            data.units.filter((u) => u.status === s).length,
          ]),
          [
            tr("Total units", "Einheiten gesamt"),
            data.units.length +
              data.products.filter((p) => !p.managed).reduce((n, p) => n + (p.stock ?? 0), 0),
          ],
          [
            tr("Low stock ≤ 5", "Niedriger Bestand ≤ 5"),
            data.products.filter((p) => (p.stock ?? 0) <= 5).length,
          ],
        ].map(([label, count]) => (
          <div key={label} className="rounded-xl border border-gold/20 bg-white/5 p-4">
            <p className="text-sm text-white/60">{label}</p>
            <strong className="text-2xl text-gold">{count}</strong>
          </div>
        ))}
      </div>
      <details className="rounded-xl border border-gold/20 p-3">
        <summary className="cursor-pointer text-gold">
          {tr("Low-stock products", "Produkte mit niedrigem Bestand")}
        </summary>
        <ul className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
          {data.products
            .filter((p) => (p.stock ?? 0) <= 5)
            .map((p) => (
              <li key={p.id}>
                {p.name}: <strong>{p.stock ?? 0}</strong>
              </li>
            ))}
        </ul>
      </details>
      <nav className="flex flex-wrap gap-2">
        {[
          ["stock", tr("Stock", "Bestand")],
          ["add", tr("Add stock", "Bestand hinzufügen")],
          ["history", tr("History", "Verlauf")],
          ...(can("sell") ? [["sale", tr("In-person sale", "Verkauf vor Ort")]] : []),
          ...(data.admin
            ? [
                ["settings", tr("Locations & access", "Orte & Zugriff")],
                ["purchases", tr("Purchase records", "Einkaufsbelege")],
              ]
            : []),
        ].map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`warehouse-button ${tab === id ? "bg-gold text-black" : ""}`}
            style={
              tab === id
                ? undefined
                : { background: "transparent", color: "#c5a028", border: "1px solid #55461b" }
            }
            aria-pressed={tab === id}
          >
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="rounded border border-red-400 p-3 text-red-200">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-green-300">
          {notice}
        </p>
      )}
      {pendingAction && (
        <form
          className="rounded-xl border border-gold bg-black p-5 space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const request: InventoryRequest = pendingAction.status
              ? {
                  action: "status",
                  data: {
                    ids: pendingAction.ids,
                    status: pendingAction.status as "in_stock",
                    reason,
                  },
                }
              : {
                  action: "transfer",
                  data: { ids: pendingAction.ids, location: pendingAction.location!, reason },
                };
            if (await mutate(request)) {
              setPendingAction(null);
              setReason("");
            }
          }}
        >
          <h2 className="font-serif text-xl">
            {pendingAction.ids.length} {tr("units", "Einheiten")} →{" "}
            {pendingAction.status ? names[pendingAction.status] : pendingAction.location}
          </h2>
          <p>
            {tr(
              "Confirm the physical movement. For sales, confirm payment has been received. Returned goods must be inspected before restocking.",
              "Physische Änderung bestätigen. Bei Verkäufen muss die Zahlung eingegangen sein. Retouren vor Wiedereinlagerung prüfen.",
            )}
          </p>
          <input
            className="warehouse-input"
            required
            maxLength={300}
            aria-label={tr("Reason", "Grund")}
            placeholder={tr("Reason / reference", "Grund / Referenz")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button disabled={busy} className="warehouse-button">
            {tr("Confirm", "Bestätigen")}
          </button>
          <button type="button" className="ml-4" onClick={() => setPendingAction(null)}>
            {tr("Cancel", "Abbrechen")}
          </button>
        </form>
      )}
      {tab === "stock" && (
        <>
          <div className="flex flex-wrap gap-2">
            <input
              className="warehouse-input !w-auto flex-1"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr(
                "Search product, SKU or scan barcode",
                "Produkt, SKU oder Barcode suchen",
              )}
              aria-label={tr("Search inventory", "Bestand suchen")}
            />
            <button className="warehouse-button" onClick={() => setCamera(!camera)}>
              {tr("Scan", "Scannen")}
            </button>
            <select
              className="warehouse-input !w-auto"
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="">{tr("All statuses", "Alle Status")}</option>
              {inventoryStatuses.map((s) => (
                <option key={s} value={s}>
                  {names[s]}
                </option>
              ))}
            </select>
            <select
              className="warehouse-input !w-auto"
              aria-label={tr("Location filter", "Ort filtern")}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            >
              <option value="">{tr("All locations", "Alle Orte")}</option>
              {data.locations.map((l) => (
                <option key={l.name}>{l.name}</option>
              ))}
            </select>
            <button
              className="warehouse-button"
              onClick={() => setView(view === "table" ? "board" : "table")}
            >
              {view === "table" ? "Kanban" : tr("Table", "Tabelle")}
            </button>
          </div>
          {camera && (
            <QrCamera
              onScan={(code) => {
                setSearch(
                  code.startsWith("KPT:UNIT:1:")
                    ? (data.units.find((u) => u.id === code.slice(11))?.unit_number ?? code)
                    : code,
                );
                setCamera(false);
              }}
              onClose={() => setCamera(false)}
            />
          )}
          <details className="rounded-xl border border-gold/20 p-4">
            <summary className="cursor-pointer text-gold">
              {tr("All products & stock allocation", "Alle Produkte & Bestandszuordnung")} ·{" "}
              {data.products.length}
            </summary>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {data.products.map((p) => (
                <div key={p.id} className="rounded border border-white/10 p-3">
                  <b>{p.name}</b>
                  <p>
                    {p.stock ?? "∞"} {tr("available", "verfügbar")} · {p.sku}
                  </p>
                  {!p.managed ? (
                    <>
                      <p className="text-amber-200">
                        {tr(
                          "Existing stock: allocate to variants before unit management. Total remains unchanged.",
                          "Vorhandenen Bestand den Varianten zuordnen. Die Gesamtmenge bleibt unverändert.",
                        )}
                      </p>
                      {data.admin && <Allocation product={p} busy={busy} save={mutate} tr={tr} />}
                    </>
                  ) : (
                    <p className="text-sm text-white/60">
                      {p.variants.map((v) => `${v.name}: ${v.stock ?? 0}`).join(" · ")}
                      {!p.variants.length && data.admin && (
                        <button
                          className="text-gold underline"
                          onClick={async () => {
                            try {
                              await defaultVariant({ data: { productId: p.id } });
                              await query.refetch();
                            } catch (e) {
                              setError(String(e));
                            }
                          }}
                        >
                          {tr("Set up standard option", "Standardvariante einrichten")}
                        </button>
                      )}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </details>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-gold/20 p-3">
            <label>
              <input
                type="checkbox"
                checked={!!filtered.length && filtered.every((u) => selected.includes(u.id))}
                onChange={(e) =>
                  setSelected(e.target.checked ? filtered.slice(0, 1000).map((u) => u.id) : [])
                }
              />{" "}
              {tr("Select filtered", "Gefilterte auswählen")}
            </label>
            <span>
              {selected.length} {tr("selected", "ausgewählt")}
            </span>
            <select
              className="warehouse-input !w-auto"
              value=""
              disabled={!selected.length || busy}
              onChange={(e) => setPendingAction({ ids: selected, status: e.target.value })}
            >
              <option value="">{tr("Change status…", "Status ändern…")}</option>
              {inventoryStatuses
                .filter((s) => s !== "expected" && canSetStatus(s, chosen))
                .map((s) => (
                  <option key={s} value={s}>
                    {names[s]}
                  </option>
                ))}
            </select>
            {can("receive") && (
              <>
                <select
                  className="warehouse-input !w-auto"
                  value=""
                  disabled={!selected.length || busy}
                  onChange={(e) => setPendingAction({ ids: selected, location: e.target.value })}
                >
                  <option value="">{tr("Transfer to…", "Umlagern nach…")}</option>
                  {activeLocations.map((l) => (
                    <option key={l.name}>{l.name}</option>
                  ))}
                </select>
                <button
                  className="warehouse-button"
                  disabled={!selected.length || busy}
                  onClick={() => mutate({ action: "barcode", data: { ids: selected } })}
                >
                  {tr("Generate barcodes", "Barcodes erzeugen")}
                </button>
              </>
            )}
            <button
              className="warehouse-button"
              disabled={!labelUnits.length || busy}
              onClick={() => pdf(labelUnits)}
            >
              {tr("Download print PDF", "Druck-PDF herunterladen")} ({labelUnits.length})
            </button>
          </div>
          <p className="text-xs text-white/60">
            {tr(
              "PDF: one 4 × 6-inch label per page. Select units to print a subset; with no selection, all filtered barcodes are included.",
              "PDF: ein 4 × 6-Zoll-Etikett je Seite. Auswahl drucken; ohne Auswahl werden alle gefilterten Barcodes verwendet.",
            )}
          </p>
          {view === "table" ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    {[
                      "",
                      tr("Product / variant", "Produkt / Variante"),
                      tr("Unit", "Einheit"),
                      "Status",
                      tr("Location", "Ort"),
                      tr("Actions", "Aktionen"),
                    ].map((h, i) => (
                      <th className="p-3" key={i}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => (
                    <tr key={u.id} className="border-t border-white/10">
                      <td className="p-3">
                        <input
                          type="checkbox"
                          aria-label={u.unit_number}
                          checked={selected.includes(u.id)}
                          onChange={() => toggle(u.id)}
                        />
                      </td>
                      <td className="p-3">
                        <b>{u.name}</b>
                        <p className="text-white/60">{u.variant}</p>
                      </td>
                      <td className="p-3 font-mono text-xs">
                        {u.unit_number}
                        <p>{!u.barcode_enabled && tr("No barcode needed", "Ohne Barcode")}</p>
                      </td>
                      <td className="p-3">
                        <select
                          aria-label={`${u.unit_number} status`}
                          className="warehouse-input"
                          value={u.status}
                          disabled={busy}
                          onChange={(e) =>
                            setPendingAction({ ids: [u.id], status: e.target.value })
                          }
                        >
                          {inventoryStatuses.map((s) => (
                            <option
                              key={s}
                              value={s}
                              disabled={s === "expected" || !canSetStatus(s, [u])}
                            >
                              {names[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3">{u.location}</td>
                      <td className="p-3">
                        {u.barcode_enabled ? (
                          <button
                            className="text-gold underline"
                            disabled={busy}
                            onClick={() => pdf([u])}
                          >
                            PDF
                          </button>
                        ) : (
                          can("receive") && (
                            <button
                              className="text-gold underline"
                              disabled={busy}
                              onClick={() => mutate({ action: "barcode", data: { ids: [u.id] } })}
                            >
                              {tr("Barcode", "Barcode")}
                            </button>
                          )
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-7">
              {inventoryStatuses.map((s) => (
                <section
                  key={s}
                  className="min-h-40 rounded-xl border border-gold/20 bg-white/5 p-3"
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData("text/plain");
                    if (
                      data.units.some((u) => u.id === id) &&
                      s !== "expected" &&
                      canSetStatus(
                        s,
                        data.units.filter((u) => u.id === id),
                      )
                    )
                      setPendingAction({ ids: [id], status: s });
                  }}
                >
                  <h2 className="mb-3 text-gold">
                    {names[s]} ({filtered.filter((u) => u.status === s).length})
                  </h2>
                  {filtered
                    .filter((u) => u.status === s)
                    .map((u) => (
                      <div
                        key={u.id}
                        draggable={!busy}
                        onDragStart={(e) => e.dataTransfer.setData("text/plain", u.id)}
                        className="mb-2 rounded-lg border border-white/10 bg-black p-3 transition hover:border-gold"
                      >
                        <label>
                          <input
                            type="checkbox"
                            checked={selected.includes(u.id)}
                            onChange={() => toggle(u.id)}
                          />{" "}
                          {u.name}
                        </label>
                        <p className="text-xs text-white/60">
                          {u.variant} · {u.location}
                        </p>
                        <p className="break-all font-mono text-xs">{u.unit_number}</p>
                      </div>
                    ))}
                </section>
              ))}
            </div>
          )}
          {!filtered.length && (
            <p>
              {tr(
                "No matching units. Products without unit tracking appear under All products.",
                "Keine passenden Einheiten. Produkte ohne Einzelverfolgung stehen unter Alle Produkte.",
              )}
            </p>
          )}
        </>
      )}
      {tab === "add" && (
        <form
          className="space-y-4 rounded-xl border border-gold/20 p-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await mutate({ action: "add", data: { lines, barcode, reason } })) {
              setLines([{ variant: "", quantity: 1, location: "Warehouse" }]);
              setReason("");
              setTab("stock");
            }
          }}
        >
          <h2 className="font-serif text-2xl">
            {tr("Quick stock entry", "Schnelle Bestandserfassung")}
          </h2>
          <p>
            {tr(
              "Goods already received. Invoice and barcodes are optional. Existing stock must not be entered again.",
              "Bereits eingegangene Ware. Rechnung und Barcodes sind optional. Vorhandenen Bestand nicht erneut erfassen.",
            )}
          </p>
          <fieldset disabled={busy || !can("receive")} className="space-y-3">
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 md:grid-cols-[1fr_100px_180px_auto]">
                <select
                  aria-label={tr("Product / variant", "Produkt / Variante")}
                  className="warehouse-input"
                  required
                  value={l.variant}
                  onChange={(e) =>
                    setLines(lines.map((x, j) => (j === i ? { ...x, variant: e.target.value } : x)))
                  }
                >
                  <option value="">
                    {tr("Choose product / variant", "Produkt / Variante wählen")}
                  </option>
                  {data.products.map((p) => (
                    <optgroup key={p.id} label={p.name}>
                      {p.variants.map((v) => (
                        <option key={v.id} value={v.id} disabled={!p.managed}>
                          {p.name} · {v.name}
                          {!p.managed
                            ? tr(" — allocate stock first", " — zuerst Bestand zuordnen")
                            : ""}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <input
                  aria-label={tr("Quantity", "Menge")}
                  className="warehouse-input"
                  type="number"
                  min="1"
                  max="1000"
                  required
                  value={l.quantity}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) =>
                        j === i ? { ...x, quantity: Number(e.target.value) } : x,
                      ),
                    )
                  }
                />
                <select
                  aria-label={tr("Location", "Ort")}
                  className="warehouse-input"
                  value={l.location}
                  onChange={(e) =>
                    setLines(
                      lines.map((x, j) => (j === i ? { ...x, location: e.target.value } : x)),
                    )
                  }
                >
                  {activeLocations.map((x) => (
                    <option key={x.name}>{x.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={lines.length === 1}
                  onClick={() => setLines(lines.filter((_, j) => j !== i))}
                >
                  {tr("Remove", "Entfernen")}
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-gold underline"
              onClick={() =>
                setLines([...lines, { variant: "", quantity: 1, location: "Warehouse" }])
              }
            >
              {tr("+ Add another product", "+ Weiteres Produkt")}
            </button>
            <div className="flex flex-wrap gap-4">
              <button type="button" className="warehouse-button" onClick={csvTemplate}>
                {tr("CSV template", "CSV-Vorlage")}
              </button>
              <label className="warehouse-button">
                {tr("Import CSV for review", "CSV zur Prüfung importieren")}
                <input
                  type="file"
                  accept=".csv,text/csv"
                  className="sr-only"
                  onChange={async (e) => {
                    try {
                      const file = e.target.files?.[0];
                      if (file) {
                        if (file.size > 1000000) throw Error("CSV maximum 1 MB");
                        setLines(parseInventoryCsv(await file.text()));
                        setNotice(
                          tr(
                            "Review rows, then save. Nothing has been added yet.",
                            "Zeilen prüfen und speichern. Noch nichts hinzugefügt.",
                          ),
                        );
                      }
                    } catch (err) {
                      setError(String(err));
                    }
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <input
              aria-label={tr("Reason or delivery reference", "Grund oder Lieferreferenz")}
              className="warehouse-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={tr(
                "Reason or delivery reference (optional)",
                "Grund oder Lieferreferenz (optional)",
              )}
              maxLength={300}
            />
            <label className="block">
              <input
                type="checkbox"
                checked={barcode}
                onChange={(e) => setBarcode(e.target.checked)}
              />{" "}
              {tr("Generate barcodes now", "Barcodes jetzt erzeugen")}
            </label>
            <button className="warehouse-button">
              {tr("Add received stock", "Eingegangenen Bestand hinzufügen")} (
              {lines.reduce((n, l) => n + l.quantity, 0)})
            </button>
          </fieldset>
        </form>
      )}
      {tab === "history" && (
        <div className="space-y-2">
          <p className="text-white/60">
            {tr(
              "Latest 500 movements. Earlier history is preserved.",
              "Letzte 500 Bewegungen. Frühere Historie bleibt erhalten.",
            )}
          </p>
          {data.events.map((e) => (
            <article key={e.id} className="rounded border border-white/10 p-3">
              <b>
                {e.name} · {e.unit_number}
              </b>
              <p>
                {historyStatus(e.old_state)} → {historyStatus(e.new_state)} · {e.old_location} →{" "}
                {e.new_location}
              </p>
              <p>{e.reason}</p>
              <time className="text-xs text-white/50">
                {new Date(e.created_at).toLocaleString(i18n.language)}
              </time>
            </article>
          ))}
        </div>
      )}
      {tab === "sale" && <FestivalBasket />}
      {tab === "purchases" && data.admin && (
        <OperationsDesk admin canMove initialTab="purchase" hideNavigation />
      )}
      {tab === "settings" && data.admin && (
        <div className="grid gap-5 md:grid-cols-2">
          <section className="space-y-3">
            <h2>{tr("Stock locations", "Lagerorte")}</h2>
            {data.locations.map((l) => (
              <label key={l.name} className="block">
                <input
                  type="checkbox"
                  checked={l.active}
                  disabled={busy}
                  onChange={(e) =>
                    mutate({ action: "location", data: { name: l.name, active: e.target.checked } })
                  }
                />{" "}
                {l.name}
              </label>
            ))}
            <input
              className="warehouse-input"
              aria-label={tr("New location", "Neuer Ort")}
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
            />
            <button
              className="warehouse-button"
              disabled={!newLocation.trim() || busy}
              onClick={async () => {
                if (await mutate({ action: "location", data: { name: newLocation, active: true } }))
                  setNewLocation("");
              }}
            >
              {tr("Add location", "Ort hinzufügen")}
            </button>
          </section>
          <section className="space-y-3">
            <h2>{tr("Employee permissions", "Mitarbeiterrechte")}</h2>
            <p className="text-white/60">
              {tr(
                "Manage access using the existing staff settings.",
                "Zugriff in den bestehenden Mitarbeitereinstellungen verwalten.",
              )}
            </p>
            <a className="warehouse-button inline-block" href="/admin/staff">
              {tr("Manage employees", "Mitarbeiter verwalten")}
            </a>
          </section>
        </div>
      )}
    </main>
  );
}
function Allocation({
  product,
  busy,
  save,
  tr,
}: {
  product: InventoryProduct;
  busy: boolean;
  save: (r: InventoryRequest) => Promise<boolean>;
  tr: (a: string, b: string) => string;
}) {
  const [amounts, setAmounts] = useState<Record<string, number>>({});
  const variants = product.variants.length
    ? product.variants
    : [{ id: "", name: tr("One size", "Einheitsgröße"), stock: product.stock }];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save({
          action: "activate",
          data: {
            product: product.id,
            lines: variants.map((v) => ({
              variant: v.id || null,
              quantity: amounts[v.id] ?? v.stock ?? 0,
            })),
          },
        });
      }}
      className="mt-3 space-y-2"
    >
      {variants.map((v) => (
        <label key={v.id} className="flex items-center justify-between gap-2">
          {v.name}
          <input
            className="warehouse-input !w-24"
            type="number"
            min="0"
            max="10000"
            required
            value={amounts[v.id] ?? v.stock ?? 0}
            onChange={(e) => setAmounts({ ...amounts, [v.id]: Number(e.target.value) })}
          />
        </label>
      ))}
      <button disabled={busy} className="warehouse-button">
        {tr("Allocate existing stock", "Vorhandenen Bestand zuordnen")}
      </button>
    </form>
  );
}
