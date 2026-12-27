// The code in the corner of our own printed sheets (count sheet, order sheet): which sheet, which store, which day and
// which page. The app then never has to guess them from the photo.

export interface SheetMark { sheet: "COUNT" | "ORDER"; locationId: string; date: string; page: number; pages: number }

const HEAD = "SAMRICE1";

export const markText = (m: SheetMark): string => [HEAD, m.sheet === "COUNT" ? "C" : "O", m.locationId, m.date.replace(/-/g, ""), `${m.page}/${m.pages}`].join("|");

export function parseMark(text: string): SheetMark | null {
  const m = /^SAMRICE1\|([CO])\|([A-Za-z0-9_-]{8,60})\|(\d{4})(\d{2})(\d{2})\|(\d{1,2})\/(\d{1,2})$/.exec(text.trim());
  if (!m) return null;
  const page = Number(m[6]), pages = Number(m[7]);
  if (page < 1 || page > pages) return null;
  return { sheet: m[1] === "C" ? "COUNT" : "ORDER", locationId: m[2]!, date: `${m[3]}-${m[4]}-${m[5]}`, page, pages };
}
