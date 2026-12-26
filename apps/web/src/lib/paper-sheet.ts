// Our own printed sheets (count sheet, order sheet): the app's rice names, one box for each digit, and a code in the
// corner with the store, the day and the page. They read best, because the app never has to guess a name, a store or a
// date from them. The HTML is built here without a browser, so its escaping and paging are tested.

import { markText, type SheetMark } from "./paper-mark";

export interface SheetRice { name: string; kg: number | null; loose: boolean }
export interface SheetAsk { sheet: SheetMark["sheet"]; business: string; storeName: string; locationId: string; date: string; rice: SheetRice[] }
export interface SheetRow { group: string; tone: "green" | "blue" | "brown"; name: string; size: string; loose: boolean }
export interface SheetPage { rows: (SheetRow | null)[]; mark: string }

/** Rows that fit one A4 page with a heading for each group. */
export const ROWS_A_PAGE = 30;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dayLong = (ymd: string) => new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString("en-PH", { timeZone: "Asia/Manila", month: "long", day: "numeric", year: "numeric" });

/** Sacks first, then packs, other sizes, then rice sold per kilo; by name inside each. An order takes sacks and packs only. */
export function sheetRows(sheet: SheetMark["sheet"], rice: readonly SheetRice[]): SheetRow[] {
  const at = (r: SheetRice): [number, Omit<SheetRow, "name">] => r.loose ? [3, { group: "RICE SOLD PER KILO", tone: "brown", size: "kg", loose: true }]
    : r.kg === 25 ? [0, { group: "25 kg SACKS", tone: "green", size: "25 kg", loose: false }] : r.kg === 5 ? [1, { group: "5 kg PACKS", tone: "blue", size: "5 kg", loose: false }]
      : [2, { group: "OTHER SIZES", tone: "brown", size: r.kg ? `${r.kg} kg` : "", loose: false }];
  return rice.filter((r) => sheet === "COUNT" || !r.loose).map((r) => ({ o: at(r), name: r.name })).sort((a, b) => a.o[0] - b.o[0] || a.name.localeCompare(b.name)).map(({ o, name }) => ({ ...o[1], name }));
}

/** The pages. The last one is filled with up to 3 empty rows for rice that is not on the list yet. */
export function sheetPages(a: Pick<SheetAsk, "sheet" | "locationId" | "date" | "rice">): SheetPage[] {
  const rows: (SheetRow | null)[] = sheetRows(a.sheet, a.rice), cut: (SheetRow | null)[][] = [];
  for (let i = 0; i < Math.max(1, rows.length); i += ROWS_A_PAGE) cut.push(rows.slice(i, i + ROWS_A_PAGE));
  const last = cut[cut.length - 1]!;
  for (let i = 0; i < 3 && last.length < ROWS_A_PAGE; i++) last.push(null);
  return cut.map((r, i) => ({ rows: r, mark: markText({ sheet: a.sheet, locationId: a.locationId, date: a.date, page: i + 1, pages: cut.length }) }));
}

/** `codes`: the code of each page as a picture (data URL), in order. */
export function sheetHtml(a: SheetAsk, codes: readonly string[]): string {
  const pages = sheetPages(a), count = a.sheet === "COUNT";
  const boxes = (r: SheetRow | null) => r?.loose ? `<span class="b"></span><span class="b"></span><span class="b"></span><i>.</i><span class="b"></span>` : `<span class="b"></span><span class="b"></span><span class="b"></span>`;
  const page = (p: SheetPage, i: number) => {
    let group: string | null = null;
    const body = p.rows.map((r) => {
      const head = r && r.group !== group ? `<tr class="g ${r.tone}"><td colspan="3">${esc(r.group)}</td></tr>` : "";
      if (r) group = r.group;
      return `${head}<tr><td class="r">${r ? esc(r.name) : ""}</td><td class="s">${r ? esc(r.size) : ""}</td><td class="q">${boxes(r)}</td></tr>`;
    }).join("");
    return `<section>
<header><div><h1>${esc(a.business)}</h1><h2>${count ? "INVENTORY COUNT SHEET" : "ORDER SHEET"}</h2><p class="p"><b>${esc(a.storeName)}</b>, ${esc(dayLong(a.date))}</p></div><div class="c">${codes[i] ? `<img src="${esc(codes[i]!)}" alt="">` : ""}<small>Page ${i + 1} of ${pages.length}</small></div></header>
<div class="f">${count ? `<span>Counted by <u></u></span><span>Time counted <u class="t"></u></span>` : `<span>Customer <u></u></span><span>Phone <u class="t"></u></span>`}</div>
<table><thead><tr><th>Rice</th><th class="s">Size</th><th class="q">${count ? "How many" : "Order"}</th></tr></thead><tbody>${body}</tbody></table>
<p class="n">${count ? "One digit in each box. None left: write 0. Not counted: leave it empty." : "One digit in each box. Leave the rice empty if it is not ordered."} Take the photo with all four sides and the code in it.</p>
</section>`;
  };
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(count ? "Count sheet" : "Order sheet")} ${esc(a.storeName)}</title><style>
@page { size: A4 portrait; margin: 9mm 12mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { font: 12.5px/1.2 Arial, sans-serif; color: #000; margin: 0; }
section { page-break-after: always; break-after: page; } section:last-child { page-break-after: auto; break-after: auto; }
header { display: flex; justify-content: space-between; align-items: flex-start; }
h1 { font-size: 18px; margin: 0; color: #1f6f3f; } h2 { font-size: 13px; margin: 1mm 0 0; } .p { margin: 1mm 0 0; font-size: 13px; }
.c { text-align: center; } .c img { display: block; width: 23mm; height: 23mm; } .c small { font-size: 10px; }
.f { display: flex; gap: 8mm; margin: 1mm 0 2.5mm; font-weight: bold; } .f u { display: inline-block; width: 62mm; height: 5mm; text-decoration: none; border-bottom: 1px solid #000; } .f u.t { width: 34mm; }
table { border-collapse: collapse; width: calc(100% - .5mm); } td, th { border: 1px solid #7d7468; padding: 0 2mm; height: 6.7mm; text-align: left; } th { background: #f1ede6; font-size: 11px; height: 5mm; }
.g td { color: #fff; font-weight: bold; height: 5.4mm; } .green td { background: #1f6f3f; } .blue td { background: #0b4f8a; } .brown td { background: #5d4630; }
.s { width: 20mm; text-align: center; } .q { width: 46mm; text-align: center; white-space: nowrap; } td.q { padding: 0; } .r { font-size: 13px; }
.b { display: inline-block; width: 8mm; height: 5.9mm; border: 1.3px solid #000; margin: 0 .8mm; vertical-align: middle; background: #fffbe9; } td.q i { font: bold 16px Arial; }
.n { margin: 2mm 0 0; font-size: 11px; }
</style></head><body>${pages.map(page).join("")}</body></html>`;
}

/** Print through a hidden frame ("Save as PDF" is in the print dialog). */
export async function printSheet(a: SheetAsk): Promise<void> {
  const { default: QRCode } = await import("qrcode");
  const codes = await Promise.all(sheetPages(a).map((p) => QRCode.toDataURL(p.mark, { errorCorrectionLevel: "M", margin: 2, width: 360 })));
  const frame = document.createElement("iframe");
  frame.title = "Sheet to print";
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc || !frame.contentWindow) { frame.remove(); throw new Error("This tablet could not open the print window."); }
  doc.open(); doc.write(sheetHtml(a, codes)); doc.close();
  await new Promise((ok) => setTimeout(ok, 250));
  frame.contentWindow.focus(); frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60_000);
}
