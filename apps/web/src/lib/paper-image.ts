// Photo of paper (2026-12-26): the photo is checked and made smaller on the tablet, before anything is sent.
// A blurry photo costs nothing here; read by the server it would cost money and end in yellow lines.
// The checks (lookAt) work on plain grey pixels, so they are tested without a browser.

import { parseMark, type SheetMark } from "./paper-mark";

export type PhotoProblem = "small" | "dark" | "blurry" | "cut";
export type Side = "top" | "bottom" | "left" | "right";
export interface PhotoLook { problem: PhotoProblem | null; side: Side | null; sharp: number; light: number }

/** Below this the letters of a receipt are only a few pixels tall. */
export const MIN_SIDE = 900;
/** Sharpness is measured at this size, so the numbers mean the same for every camera. */
export const LOOK_SIDE = 1000;
const TOO_DARK = 85;
const TOO_BLURRY = 0.02;
const TILE = 40;

/**
 * Is this photo good enough to read? Grey pixels, 0 = black.
 *   dark:   even the light parts of the paper are dark.
 *   blurry: the sharpest parts of the photo have no hard edges. Only the sharpest parts count, because a good photo has
 *           plenty of plain paper and table in it, and it is measured against the photo's own light and dark.
 *   cut:    the paper reaches the side of the photo and there is writing right on that side.
 */
export function lookAt(px: ArrayLike<number>, w: number, h: number): PhotoLook {
  const hist = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) hist[px[i]!]!++;
  const at = (share: number) => { let left = w * h * share; for (let v = 0; v < 256; v++) { left -= hist[v]!; if (left <= 0) return v; } return 255; };
  const light = at(0.8), range = Math.max(30, at(0.98) - at(0.01));
  const edge = (x: number, y: number) => { const i = y * w + x; return 4 * px[i]! - px[i - 1]! - px[i + 1]! - px[i - w]! - px[i + w]!; };

  const tiles: number[] = [];
  for (let ty = 1; ty + TILE < h; ty += TILE) for (let tx = 1; tx + TILE < w; tx += TILE) {
    let sum = 0, sq = 0;
    for (let y = ty; y < ty + TILE; y++) for (let x = tx; x < tx + TILE; x++) { const e = edge(x, y); sum += e; sq += e * e; }
    const n = TILE * TILE;
    tiles.push(sq / n - (sum / n) ** 2);
  }
  tiles.sort((a, b) => b - a);
  const top = tiles.slice(0, Math.max(3, Math.round(tiles.length * 0.05)));
  const sharp = top.length ? top.reduce((s, v) => s + v, 0) / top.length / (range * range) : 0;

  const look = (problem: PhotoProblem | null, side: Side | null = null): PhotoLook => ({ problem, side, sharp, light });
  if (light < TOO_DARK) return look("dark");
  if (sharp < TOO_BLURRY) return look("blurry");

  // Writing on the very side of the photo, on paper: the paper goes on outside it.
  const paper = light * 0.72, ink = light * 0.55;
  const strip = Math.max(4, Math.round(Math.min(w, h) * 0.008));
  const side = (name: Side): boolean => {
    const long = name === "top" || name === "bottom" ? w : h;
    let bright = 0, marks = 0, inMark = false;
    for (let a = 2; a < long - 2; a++) {
      let min = 255, sum = 0;
      for (let d = 1; d <= strip; d++) {
        const x = name === "left" ? d : name === "right" ? w - 1 - d : a, y = name === "top" ? d : name === "bottom" ? h - 1 - d : a;
        const v = px[y * w + x]!;
        sum += v; if (v < min) min = v;
      }
      const mark = min < ink && sum / strip > ink; // a thin dark stroke on something light, not the dark table
      if (mark || sum / strip > paper) bright++;
      if (mark && !inMark) marks++;
      inMark = mark;
    }
    return bright / long > 0.5 && marks >= 4;
  };
  for (const s of ["right", "left", "bottom", "top"] as const) if (side(s)) return look("cut", s);
  return look(null);
}

export const PROBLEM_WORDS: Record<PhotoProblem, { title: string; help: string }> = {
  small: { title: "This picture is too small to read.", help: "Take a photo of the paper itself, not of a screen or a small copy." },
  dark: { title: "Too dark. Take it again.", help: "Bring the paper to a brighter place, or turn on the light. Keep your shadow off it." },
  blurry: { title: "Too blurry. Take it again.", help: "Hold the tablet still, wait for the picture to become sharp, then tap." },
  cut: { title: "Part of the paper is outside the photo.", help: "Move back a little so all four sides of the paper are in the photo." },
};

// ───────────────────────── in the browser ─────────────────────────

export interface ReadyPhoto {
  /** About 2,000 px, for the readers. */
  image: string;
  /** Grey, 1,200 px: the copy that is kept 6 months. */
  small: string;
  /** Grey, 144 px: the little picture in the list of papers. */
  tiny: string;
  /** Of the file as the camera made it: the same picture chosen twice is the same paper. */
  hash: string | undefined;
  look: PhotoLook;
  /** One of our printed sheets: its store, kind, date and page. */
  mark: SheetMark | null;
}

const MAX_IMAGE = 2_600_000, MAX_SMALL = 380_000, MAX_TINY = 11_000; // bytes; the server takes a little more
const weight = (dataUrl: string) => (dataUrl.length - dataUrl.indexOf(",") - 1) * 0.75;

function open(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, no) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => no(new Error("This picture could not be opened. Take the photo again."));
    i.src = src;
  });
}

/** Draws at most `side` px long. The browser turns the photo upright by itself. */
function drawn(img: CanvasImageSource & { width: number; height: number }, side: number): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * scale)); c.height = Math.max(1, Math.round(img.height * scale));
  const ctx = c.getContext("2d", { willReadFrequently: side <= 1200 });
  if (!ctx) throw new Error("This picture could not be opened. Take the photo again.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Turns the canvas grey and gives its grey values. */
function grey(c: HTMLCanvasElement): Uint8Array {
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, c.width, c.height), out = new Uint8Array(c.width * c.height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    const v = (d.data[p]! * 77 + d.data[p + 1]! * 150 + d.data[p + 2]! * 29) >> 8;
    out[i] = v; d.data[p] = d.data[p + 1] = d.data[p + 2] = v;
  }
  ctx.putImageData(d, 0, 0);
  return out;
}

function fit(c: HTMLCanvasElement, max: number, from: number): string {
  let q = from, cur = c;
  for (let i = 0; i < 8; i++) {
    const data = cur.toDataURL("image/jpeg", q);
    if (weight(data) <= max) return data;
    if (q > 0.55) q -= 0.12; else cur = drawn(cur, Math.round(Math.max(cur.width, cur.height) * 0.8));
  }
  throw new Error("This photo is too big. Take it again.");
}

async function hashOf(file: Blob): Promise<string | undefined> {
  try {
    const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch { return undefined; } // an old browser: the server works it out from the smaller photo
}

/** One of our printed sheets has a code in its corner. The tablet's own reader when it has one, else jsQR. */
async function markOf(c: HTMLCanvasElement): Promise<SheetMark | null> {
  try {
    const Detector = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (Detector) for (const hit of await new Detector({ formats: ["qr_code"] }).detect(c)) { const m = parseMark(hit.rawValue); if (m) return m; }
  } catch { /* no reader on this tablet: the next one */ }
  try {
    const { default: jsQR } = await import("jsqr");
    const d = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
    return parseMark(jsQR(d.data, d.width, d.height, { inversionAttempts: "dontInvert" })?.data ?? "");
  } catch { return null; }
}

export async function preparePhoto(file: Blob): Promise<ReadyPhoto> {
  const url = URL.createObjectURL(file);
  try {
    const img = await open(url);
    const big = drawn(img, 2000), look = drawn(big, LOOK_SIDE), small = drawn(big, 1200);
    const [hash, mark] = await Promise.all([hashOf(file), markOf(small)]);
    const seen = Math.max(img.width, img.height) < MIN_SIDE ? { problem: "small" as const, side: null, sharp: 0, light: 0 } : lookAt(grey(look), look.width, look.height);
    grey(small);
    return { image: fit(big, MAX_IMAGE, 0.86), small: fit(small, MAX_SMALL, 0.72), tiny: fit(drawn(small, 144), MAX_TINY, 0.7), hash, look: seen, mark };
  } finally { URL.revokeObjectURL(url); }
}

export interface Row { i: number; page: number; top: number; bottom: number }

/** One written row cut out of its page and made bigger: shown beside its number, and read once more when it is in doubt. */
export async function cutRow(page: string | HTMLImageElement, r: Pick<Row, "top" | "bottom">, wide = 1400): Promise<string> {
  const img = typeof page === "string" ? await open(page) : page;
  const pad = Math.max(1.5, (r.bottom - r.top) * 0.6); // the reader says where a row is only roughly
  const y0 = Math.max(0, ((r.top - pad) / 100) * img.naturalHeight), y1 = Math.min(img.naturalHeight, ((r.bottom + pad) / 100) * img.naturalHeight);
  const scale = Math.min(2, wide / img.naturalWidth);
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.max(24, Math.round((y1 - y0) * scale));
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("The photo could not be cut.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, y0, img.naturalWidth, y1 - y0, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.88);
}
export const openPage = open;
