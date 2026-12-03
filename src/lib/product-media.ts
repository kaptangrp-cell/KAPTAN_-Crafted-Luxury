// Presentation metadata lives in the existing specifications JSON; no schema migration required.
export interface MediaDetail {
  url: string;
  color: string;
  view: string;
  alt: string;
}
export function mediaDetails(specifications: unknown): MediaDetail[] {
  if (!specifications || typeof specifications !== "object") return [];
  const value = (specifications as Record<string, unknown>)._media;
  if (!Array.isArray(value)) return [];
  return value.filter(
    (v): v is MediaDetail =>
      !!v &&
      typeof v === "object" &&
      ["url", "color", "view", "alt"].every((k) => typeof v[k] === "string"),
  );
}
export function galleryForColor<T extends { url: string; sort_order?: number | null }>(
  images: T[],
  specifications: unknown,
  color: string,
) {
  const details = mediaDetails(specifications);
  const sorted = [...images].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  if (!color) return sorted;
  const matching = sorted.filter((image) =>
    details.some(
      (d) => d.url === image.url && d.color.trim().toLowerCase() === color.trim().toLowerCase(),
    ),
  );
  // Untagged video may showcase another colour: keep it in the general gallery only.
  const shared = sorted.filter(
    (image) =>
      !details.find((d) => d.url === image.url)?.color &&
      !/\.(mp4|webm|mov)(?:[?#]|$)/i.test(image.url),
  );
  // Never present a different colour as the selected colour's photograph.
  return [...matching, ...shared];
}
export function colorHex(color: string) {
  const palette: Record<string, string> = {
    black: "#202020",
    schwarz: "#202020",
    "jet black": "#0a0a0a",
    "black jet": "#0a0a0a",
    tiefschwarz: "#0a0a0a",
    lemon: "#f4e64b",
    "lemon yellow": "#f4e64b",
    zitronengelb: "#f4e64b",
    brown: "#75452e",
    braun: "#75452e",
    tan: "#bb8957",
    // Leather shades matched to the catalogue product photography.
    cognac: "#c58b3e",
    plum: "#701d46",
    pflaume: "#701d46",
    coffee: "#65432e",
    kaffee: "#65432e",
    taupe: "#a69a8d",
    beige: "#d9c7a8",
    white: "#f4f1e9",
    weiß: "#f4f1e9",
    blue: "#253578",
    blau: "#253578",
    navy: "#26334c",
    red: "#973e3e",
    rot: "#973e3e",
    burgundy: "#602c38",
    green: "#596851",
    grün: "#596851",
    grey: "#868686",
    gray: "#868686",
    grau: "#868686",
    cream: "#eee4d1",
    pink: "#c695a0",
    "pink natural": "#e5b49e",
    gold: "#bd9c53",
  };
  return palette[color.trim().toLowerCase().replace(/\s+/g, " ")] ?? "transparent";
}
