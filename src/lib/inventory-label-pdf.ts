import { labelNames, labelColours } from "./inventory-label-spec";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import JsBarcode from "jsbarcode";
import type { UnitLabel } from "./warehouse";

/** Fixed landscape 4 × 6-inch pages; each unit is a separate vector barcode page. */
export async function buildInventoryLabelPdf(labels: UnitLabel[], logoBytes?: Uint8Array) {
  if (!labels.length) throw Error("Select at least one label");
  const pdf = await PDFDocument.create();
  const serif = await pdf.embedFont(StandardFonts.TimesRoman),
    sans = await pdf.embedFont(StandardFonts.HelveticaBold),
    mono = await pdf.embedFont(StandardFonts.CourierBold);
  const logo = logoBytes ? await pdf.embedPng(logoBytes) : null;
  const fit = (text: string, font: typeof serif, max: number, size: number) => {
    while (font.widthOfTextAtSize(text, size) > max && size > 7) size -= 0.5;
    return size;
  };
  for (const label of labels) {
    if (!label.unit_number) throw Error("Missing unit number");
    const page = pdf.addPage([432, 288]);
    page.drawRectangle({
      x: 9,
      y: 9,
      width: 414,
      height: 270,
      borderColor: rgb(0, 0, 0),
      borderWidth: 0.8,
    });
    if (logo) {
      const dims = logo.scaleToFit(68, 68);
      page.drawImage(logo, { x: 20, y: 199, width: dims.width, height: dims.height });
    } else page.drawText("KAPTAN", { x: 20, y: 230, font: serif, size: 15 });
    const parts = label.unit_number.split("-");
    const title = parts[0] === "KP" ? labelNames[parts[1]] : undefined;
    const name = title?.[0] ?? label.name;
    const option =
      parts[0] === "KP"
        ? `${labelColours[parts[2]] ?? label.variant} · SIZE ${parts[3]}`
        : label.variant;
    page.drawText(name, {
      x: 100,
      y: 245,
      font: serif,
      size: fit(name, serif, 308, 21),
    });
    if (title)
      page.drawText(title[1], { x: 100, y: 228, font: sans, size: fit(title[1], sans, 308, 11) });
    page.drawText(option || "One size", {
      x: 100,
      y: 210,
      font: sans,
      size: fit(option || "One size", sans, 308, 10),
    });
    page.drawLine({ start: { x: 18, y: 193 }, end: { x: 414, y: 193 }, thickness: 1 });
    const barcode: { encodings?: { data: string }[] } = {};
    JsBarcode(barcode, label.unit_number, { format: "CODE128", displayValue: false });
    const bits = barcode.encodings?.map((e) => e.data).join("");
    if (!bits) throw Error("Barcode generation failed");
    const unit = 370 / (bits.length + 20);
    let x = 31 + 10 * unit;
    for (const bit of bits) {
      if (bit === "1")
        page.drawRectangle({ x, y: 78, width: unit + 0.005, height: 100, color: rgb(0, 0, 0) });
      x += unit;
    }
    const size = fit(label.unit_number, mono, 390, 19);
    page.drawText(label.unit_number, {
      x: (432 - mono.widthOfTextAtSize(label.unit_number, size)) / 2,
      y: 48,
      font: mono,
      size,
    });
    const footer = "KAPTAN · KAPTANGRP.COM";
    page.drawText(footer, {
      x: (432 - sans.widthOfTextAtSize(footer, 10)) / 2,
      y: 26,
      font: sans,
      size: 10,
    });
  }
  pdf.setTitle("KAPTAN inventory labels — 4 × 6 inches");
  return pdf.save();
}

/** Match the existing label specimen's black-on-white thermal-print logo. */
export async function loadInventoryLabelLogo(): Promise<Uint8Array> {
  const image = new Image();
  image.src = "/kaptan-logo.png";
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw Error("Label logo could not be prepared");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.filter = "grayscale(1) invert(1) contrast(10)";
  context.drawImage(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(Error("Label logo could not be prepared"))),
      "image/png",
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
