import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { useTranslation } from "react-i18next";
import type { UnitLabel } from "@/lib/warehouse";
import "./barcode-labels.css";

const names: Record<string, [string, string]> = {
  BSL: ["Kugel-Salzlampe", "Ball Salt Lamp"],
  CYL: ["Zylinder-Salzlampe", "Cylinder Salt Lamp"],
  CUB: ["Würfel-Salzlampe", "Cube Salt Lamp"],
  PCL: ["Penny Cube Salzlampe", "Penny Cube Lamp"],
  FBL: ["Schalenlampe", "Fire Bowl Lamp"],
  CSL: ["Kamel-Motiv Lampe", "Camel Scenery Lamp"],
  HCH: ["Kerzenhalter Herz", "Heart Candle Holder"],
  SCH: ["Kerzenhalter Stern", "Star Candle Holder"],
  CLB: ["Klassischer Ledergürtel", "Classic Leather Belt"],
  LLB: ["Leder-Laptoptasche", "Leather Laptop Bag"],
};
const colours: Record<string, string> = {
  PK: "PINK / ROSA",
  BK: "BLACK / SCHWARZ",
  BR: "BROWN / BRAUN",
  GR: "GREEN / GRÜN",
  BL: "BLUE / BLAU",
  WH: "WHITE / WEISS",
  BE: "BEIGE",
  RD: "RED / ROT",
  GY: "GREY / GRAU",
};
export function LabelSheet({ labels }: { labels: UnitLabel[] }) {
  const { t, i18n } = useTranslation();
  const printSheet = useRef<HTMLDivElement>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const [error, setError] = useState(false);
  const [paper, setPaper] = useState("4x6in");
  const paperSizes = [
    { id: "4x6in", name: "4 × 6 in (102 × 152 mm)", width: 101.6, height: 152.4 },
    { id: "3x5in", name: "3 × 5 in (76 × 127 mm)", width: 76.2, height: 127 },
    { id: "6x4cm", name: "6 × 4 cm (60 × 40 mm)", width: 60, height: 40 },
    { id: "5x3cm", name: "5 × 3 cm (50 × 30 mm)", width: 50, height: 30 },
  ];
  useEffect(() => {
    setError(false);
    try {
      const result: Record<string, string> = {};
      for (const label of labels) {
        if (!label.unit_number) throw new Error("Missing unit number");
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        JsBarcode(svg, label.unit_number, {
          format: "CODE128",
          width: 2,
          height: 100,
          displayValue: false,
          margin: 20,
          background: "#ffffff",
          lineColor: "#000000",
        });
        result[label.id] =
          `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
      }
      setImages(result);
    } catch {
      setImages({});
      setError(true);
    }
  }, [labels]);
  function printLabels(labelId?: string) {
    const sheet = printSheet.current;
    if (!sheet) return;
    const size = paperSizes.find((option) => option.id === paper)!;
    const pageStyle = document.createElement("style");
    pageStyle.textContent = `@page kaptanLabel { size: ${size.width}mm ${size.height}mm; margin: 0; }`;
    document.head.appendChild(pageStyle);
    sheet.style.setProperty("--label-width", `${size.width}mm`);
    sheet.style.setProperty("--label-height", `${size.height}mm`);
    sheet.style.setProperty("--label-scale", String(Math.min(size.width / 76, size.height / 51)));
    sheet.id = "warehouse-labels";
    const visibleCards = Array.from(sheet.querySelectorAll<HTMLElement>("[data-label-id]")).filter(
      (card) => !labelId || card.dataset.labelId === labelId,
    );
    if (visibleCards.length) visibleCards[visibleCards.length - 1].dataset.printLast = "true";
    if (labelId) {
      sheet.dataset.single = "true";
      for (const card of sheet.querySelectorAll<HTMLElement>("[data-label-id]")) {
        card.dataset.printHidden = String(card.dataset.labelId !== labelId);
      }
    }
    try {
      window.print();
    } finally {
      pageStyle.remove();
      sheet.removeAttribute("id");
      for (const card of sheet.querySelectorAll<HTMLElement>("[data-print-last]"))
        delete card.dataset.printLast;
      delete sheet.dataset.single;
      for (const card of sheet.querySelectorAll<HTMLElement>("[data-print-hidden]")) {
        delete card.dataset.printHidden;
      }
    }
  }
  if (!labels.length) return null;
  return (
    <section>
      <p className="mt-4 text-sm text-muted-foreground">
        {i18n.resolvedLanguage?.startsWith("de")
          ? "Ein Etikett pro Seite. Papierformat im Druckdialog passend auswählen, Skalierung 100 %, Ränder und Kopf-/Fußzeilen ausschalten. Nachdrucke behalten dieselbe Artikelnummer."
          : "One label per page. Match the paper size in the print dialog, use 100% scale, and turn off margins and headers/footers. Reprints keep the same unit number."}
      </p>
      <label className="mt-4 block text-sm text-gold">
        {i18n.resolvedLanguage?.startsWith("de") ? "Etikettenformat" : "Sticker size"}
        <select
          value={paper}
          onChange={(event) => setPaper(event.target.value)}
          className="mt-2 block rounded border border-gold/40 bg-black p-3 text-white"
        >
          {paperSizes.map((size) => (
            <option key={size.id} value={size.id}>
              {size.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={Object.keys(images).length !== labels.length}
        onClick={() => printLabels()}
        className="warehouse-button my-4"
      >
        {t("warehouse.print", { count: labels.length })}
      </button>
      {error && <p role="alert">{t("warehouse.labelError")}</p>}
      <div ref={printSheet} className="barcode-sheet">
        {labels.map((l) => {
          const parts = l.unit_number?.split("-") ?? [];
          const title = parts[0] === "KP" ? names[parts[1]] : undefined;
          const option =
            parts[0] === "KP" ? `${colours[parts[2]] ?? l.variant} · SIZE ${parts[3]}` : l.variant;
          return (
            <div key={l.id} data-label-id={l.id} className="barcode-label-card">
              <button
                type="button"
                className="warehouse-button mb-3 w-full barcode-print-one"
                disabled={!images[l.id]}
                aria-label={`${i18n.resolvedLanguage?.startsWith("de") ? "Etikett drucken" : "Print label"} ${l.unit_number}`}
                onClick={() => printLabels(l.id)}
              >
                {i18n.resolvedLanguage?.startsWith("de")
                  ? "Dieses Etikett drucken"
                  : "Print this label"}
                <span className="ml-2 font-mono text-xs">{l.unit_number}</span>
              </button>
              <article className="warehouse-label barcode-label">
                <header className="barcode-label-heading">
                  <img src="/kaptan-logo.png" alt="KAPTAN" className="barcode-brand" />
                  <div>
                    <h3>{title?.[0] ?? l.name}</h3>
                    {title && <b>{title[1]}</b>}
                    <p>{option}</p>
                  </div>
                </header>
                {images[l.id] && (
                  <img
                    src={images[l.id]}
                    alt={`Barcode ${l.unit_number}`}
                    className="barcode-bars"
                  />
                )}
                <strong className="barcode-number">{l.unit_number}</strong>
                <footer>KAPTAN · KAPTANGRP.COM</footer>
              </article>
            </div>
          );
        })}
      </div>
    </section>
  );
}
