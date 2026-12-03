import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { useTranslation } from "react-i18next";
import type { UnitLabel } from "@/lib/warehouse";
import "./barcode-labels.css";
import labelStyles from "./barcode-labels.css?inline";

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
  const printing = useRef(false);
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
  async function printLabels(labelId?: string) {
    const sheet = printSheet.current;
    if (!sheet || printing.current) return;
    printing.current = true;
    // Isolate printing from the admin layout and its global print rules.
    const frame = document.createElement("iframe");
    frame.title = "KAPTAN label print";
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;border:0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const printWindow = frame.contentWindow;
    if (!doc || !printWindow) {
      frame.remove();
      printing.current = false;
      return;
    }
    doc.open();
    doc.write("<!doctype html><html><head><title>KAPTAN labels</title></head><body></body></html>");
    doc.close();
    const base = doc.createElement("base");
    base.href = window.location.origin;
    doc.head.appendChild(base);
    const style = doc.createElement("style");
    style.textContent =
      labelStyles +
      `
      @page { size: 6in 4in; margin: 0; }
      html, body { margin: 0; padding: 0; background: white; }
      .sticker-page { width: 6in; height: 4in; padding: 3mm; box-sizing: border-box;
        break-inside: avoid; break-after: page; page-break-after: always; }
      .sticker-page:last-child { break-after: auto; page-break-after: auto; }
      .sticker-page .barcode-label { width: 100%; height: 100%; aspect-ratio: auto;
        box-sizing: border-box; padding: 4mm; border: .3mm solid black; border-radius: 2mm; }
      .sticker-page .barcode-label h3 { font-size: 22pt; }
      .sticker-page .barcode-label-heading { gap: 4mm; padding-bottom: 2mm; }
      .sticker-page .barcode-label-heading b, .sticker-page .barcode-label-heading p { font-size: 11pt; letter-spacing: .3mm; }
      .sticker-page .barcode-number { font-size: 20pt; letter-spacing: .5mm; }
      .sticker-page .barcode-label footer { font-size: 10pt; letter-spacing: .5mm; margin-top: 1mm; }
      .barcode-label { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    `;
    doc.head.appendChild(style);
    for (const card of sheet.querySelectorAll<HTMLElement>("[data-label-id]")) {
      if (labelId && card.dataset.labelId !== labelId) continue;
      const label = card.querySelector(".barcode-label");
      if (!label) continue;
      const page = doc.createElement("div");
      page.className = "sticker-page";
      page.appendChild(label.cloneNode(true));
      doc.body.appendChild(page);
    }
    try {
      await Promise.all(Array.from(doc.images).map((image) => image.decode()));
      await doc.fonts.ready;
      // Keep the document alive until the dialog closes (including non-blocking browsers).
      printWindow.addEventListener(
        "afterprint",
        () => {
          printing.current = false;
          setTimeout(() => frame.remove(), 0);
        },
        {
          once: true,
        },
      );
      printWindow.focus();
      printWindow.print();
    } catch {
      frame.remove();
      printing.current = false;
      setError(true);
    }
  }
  if (!labels.length) return null;
  return (
    <section>
      <p className="mt-4 text-sm text-muted-foreground">
        {i18n.resolvedLanguage?.startsWith("de")
          ? "4 × 6 Zoll · Ein Etikett pro Sticker. Im Druckdialog 4 × 6 Zoll, Querformat und 100 % auswählen. Kopf-/Fußzeilen ausschalten."
          : "4 × 6 inches · One label per sticker. Choose 4 × 6 paper, landscape and 100% scale in the print dialog. Turn off headers/footers."}
      </p>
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
