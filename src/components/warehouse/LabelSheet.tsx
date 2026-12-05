import { labelNames as names, labelColours as colours } from "@/lib/inventory-label-spec";
import { useEffect, useRef, useState } from "react";
import JsBarcode from "jsbarcode";
import { useTranslation } from "react-i18next";
import type { UnitLabel } from "@/lib/warehouse";
import "./barcode-labels.css";

export function LabelSheet({ labels }: { labels: UnitLabel[] }) {
  const { t, i18n } = useTranslation();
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
    if (printing.current) return;
    printing.current = true;
    setError(false);
    try {
      const { buildInventoryLabelPdf, loadInventoryLabelLogo } =
        await import("@/lib/inventory-label-pdf");
      const bytes = await buildInventoryLabelPdf(
        labels.filter((label) => !labelId || label.id === labelId),
        await loadInventoryLabelLogo(),
      );
      const url = URL.createObjectURL(
        new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "KAPTAN-labels-4x6.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      setError(true);
    } finally {
      printing.current = false;
    }
  }
  if (!labels.length) return null;
  return (
    <section>
      <p className="mt-4 text-sm text-muted-foreground">
        {i18n.resolvedLanguage?.startsWith("de")
          ? "Druckfertiges PDF · 4 × 6 Zoll · Ein Etikett pro Sticker. Im Druckdialog 4 × 6 Zoll, Querformat und 100 % auswählen. Kopf-/Fußzeilen ausschalten."
          : "Print-ready PDF · 4 × 6 inches · One label per sticker. Choose 4 × 6 paper, landscape and 100% scale in the print dialog. Turn off headers/footers."}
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
      <div className="barcode-sheet">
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
