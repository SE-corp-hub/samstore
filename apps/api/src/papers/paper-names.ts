// Photo of paper: which rice, store or person a written name is. Pure.
//
// The reader may suggest a rice, but a name turns green only when it IS the app's own name or a saved "Also called"
// name. Two rice that fit, or a size that is not written, are always the person's choice: nothing here guesses.

export interface PaperProduct {
  id: string;
  name: string;
  /** The rice without its size ("Alsa"). */
  rice: string;
  /** Kilos in one sack or pack; null when it has none. */
  kg: number | null;
  /** Kilo rice: counted in kilos, not in packs. */
  loose: boolean;
  alsoCalled: string[];
  /** The usual cost of one pack (centavos), 0 when the app has none yet. */
  costMinor: number;
  /** This store's selling price of one pack (centavos). */
  priceMinor: number;
}

/** "Jsmn  Dnd. (Red)" → "jsmn dnd red". */
export const norm = (t: string): string => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");

const SIZE = /\b(\d+(?:[.,]\d+)?)\s*(?:kgs?|kilos?|kls?|k)\b\.?/i;
/** The kilos written in a name or a size box ("25 kgs" → 25), or null. */
export function kilosIn(t: string): number | null {
  const m = SIZE.exec(t) ?? /^\s*(\d+(?:[.,]\d+)?)\s*$/.exec(t);
  const kg = m ? Number(m[1]!.replace(",", ".")) : NaN;
  return Number.isFinite(kg) && kg > 0 && kg <= 100 ? kg : null;
}
/** A name without its size, ready to compare. */
export const bare = (t: string): string => norm(t.replace(new RegExp(SIZE.source, "gi"), " "));

/** Ditto marks: the row is the same rice as the row above. */
export const isDitto = (t: string): boolean => /^(?:["”“〃'`,.\s-]+|-?\s*(?:do|ditto|same|same as above|pareho|ganun din)\s*-?\.?)$/i.test(t.trim());

export interface NameMatch {
  how: "name" | "also" | "none";
  /** Every rice with this name, all sizes. */
  hits: PaperProduct[];
}

export function matchRice(text: string, products: readonly PaperProduct[]): NameMatch {
  const found = matchName(bare(text), products);
  // "Perfect Blue 25": the size written without kg. The size itself is taken from the reader's size box only.
  const short = bare(text).replace(/ (?:5|10|25|50)$/, "");
  return found.hits.length || short === bare(text) ? found : matchName(short, products);
}
function matchName(want: string, products: readonly PaperProduct[]): NameMatch {
  if (!want) return { how: "none", hits: [] };
  const own = products.filter((p) => bare(p.name) === want || bare(p.rice) === want);
  if (own.length) return { how: "name", hits: own };
  const also = products.filter((p) => p.alsoCalled.some((w) => bare(w) === want));
  return also.length ? { how: "also", hits: also } : { how: "none", hits: [] };
}

/** How alike two written names are, 0 to 1 (pairs of letters they share). Used to line the two readers up, never to choose a rice. */
export function alike(a: string, b: string): number {
  const x = norm(a).replace(/ /g, ""), y = norm(b).replace(/ /g, "");
  if (!x && !y) return 0.4;
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const pairs = new Map<string, number>();
  for (let i = 0; i < x.length - 1; i++) pairs.set(x.slice(i, i + 2), (pairs.get(x.slice(i, i + 2)) ?? 0) + 1);
  let same = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const k = y.slice(i, i + 2), left = pairs.get(k) ?? 0;
    if (left > 0) { same++; pairs.set(k, left - 1); }
  }
  return (2 * same) / (x.length + y.length - 2);
}

/** Rice to offer when the name is not known: what the reader thought first, then the closest names. */
export function riceChoices(text: string, suggested: readonly string[], products: readonly PaperProduct[], max = 6): string[] {
  const known = new Set(products.map((p) => p.id));
  const near = products
    .map((p) => ({ id: p.id, score: Math.max(alike(bare(text), bare(p.name)), alike(bare(text), bare(p.rice)), ...p.alsoCalled.map((w) => alike(bare(text), bare(w)))) }))
    .filter((x) => x.score >= 0.45).sort((a, b) => b.score - a.score).map((x) => x.id);
  return [...new Set([...suggested.filter((id) => known.has(id)), ...near])].slice(0, max);
}

export interface PaperPerson { id: string; name: string; alsoCalled: string[]; credit?: boolean }
const noTown = (t: string) => norm(t).replace(/\s*\b(?:bauan|lipa)\b\s*$/, "").trim();

/** A supplier or a customer by the written name: sure only when the name is the same, else a short list to choose from. */
export function matchPerson(written: string, people: readonly PaperPerson[]): { id: string | null; options: string[] } {
  const want = noTown(written);
  if (!want) return { id: null, options: [] };
  const same = people.filter((p) => noTown(p.name) === want || p.alsoCalled.some((w) => noTown(w) === want));
  if (same.length === 1) return { id: same[0]!.id, options: [] };
  if (same.length > 1) return { id: null, options: same.map((p) => p.id) };
  const near = people.map((p) => ({ id: p.id, score: Math.max(alike(want, noTown(p.name)), ...p.alsoCalled.map((w) => alike(want, noTown(w)))) })).filter((x) => x.score >= 0.5).sort((a, b) => b.score - a.score);
  return { id: null, options: near.slice(0, 5).map((x) => x.id) };
}

/**
 * The 17 other ways these rice names were written in the store's own Excel (stock in and notebook), offered to the
 * owner as "Also called" names for a Yes. Only the ones whose rice is in the app are offered.
 */
export const WRITTEN_NAMES: readonly { word: string; product: string }[] = [
  { word: "Super Alsa", product: "Alsa 25kg" },
  { word: "Thai Eliphant Alsa", product: "Alsa 25kg" },
  { word: "Japonica", product: "master Japonica 25kg" },
  { word: "Maharlika", product: "3r Maharlika 25kg" },
  { word: "Hasmin Blue 3RR", product: "3r Maharlika 25kg" },
  { word: "Jasmine New", product: "Jasmine Red 25kg" },
  { word: "Jasmine Red Putol", product: "Jasmine Red 25kg" },
  { word: "Dog Rice Putol", product: "Dog Rice 25kg" },
  { word: "Mango Rice", product: "Mango 25kg" },
  { word: "Pak Mango", product: "Mango 5kg" },
  { word: "Mikami", product: "Mikami yellow 25kg" },
  { word: "Mikami Putol", product: "Mikami yellow 25kg" },
  { word: "Blue", product: "Perfect Blue 25kg" },
  { word: "Perfect Blue Putol", product: "Perfect Blue 25kg" },
  { word: "Crys Dinorado", product: "Crystal Dinorado 5kg" },
  { word: "Sam Dinorado", product: "Samrice Dinorado 5kg" },
  { word: "Sam Sinandmng", product: "Samrice Sinandomeng 5kg" },
];
