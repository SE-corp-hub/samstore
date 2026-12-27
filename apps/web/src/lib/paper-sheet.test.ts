// The printed count and order sheets, and the code in their corner.
import test from "node:test";
import assert from "node:assert/strict";
import { markText, parseMark } from "./paper-mark";
import { ROWS_A_PAGE, sheetHtml, sheetPages, sheetRows, type SheetRice } from "./paper-sheet";

const rice = (name: string, kg: number | null, loose = false): SheetRice => ({ name, kg, loose });
const LIPA = "clxstore0000lipa";

test("the code says which sheet, which store, which day and which page", () => {
  const m = { sheet: "COUNT", locationId: LIPA, date: "2026-12-26", page: 1, pages: 2 } as const;
  assert.equal(markText(m), `SAMRICE1|C|${LIPA}|20261226|1/2`);
  assert.deepEqual(parseMark(markText(m)), m);
  for (const other of ["", "https://example.com", `SAMRICE1|X|${LIPA}|20261226|1/2`, `SAMRICE1|C|${LIPA}|20261226|3/2`, `SAMRICE1|C|<b>|20261226|1/1`]) assert.equal(parseMark(other), null, other);
});

test("sacks first, then packs, then rice per kilo; an order sheet has no rice per kilo", () => {
  const list = [rice("Mikami", null, true), rice("Alsa", 5), rice("Perfect Blue", 25), rice("Alsa", 25)];
  assert.deepEqual(sheetRows("COUNT", list).map((r) => `${r.name} ${r.size}`), ["Alsa 25 kg", "Perfect Blue 25 kg", "Alsa 5 kg", "Mikami kg"]);
  assert.equal(sheetRows("ORDER", list).length, 3);
});

test("a long list goes on to a second page, and every page has its own code", () => {
  const list = Array.from({ length: ROWS_A_PAGE + 4 }, (_, i) => rice(`Rice ${String(i).padStart(2, "0")}`, 25));
  const pages = sheetPages({ sheet: "COUNT", locationId: LIPA, date: "2026-12-26", rice: list });
  assert.deepEqual(pages.map((p) => p.rows.filter(Boolean).length), [ROWS_A_PAGE, 4]);
  assert.equal(pages[1]!.rows.length, 7, "three empty rows for rice that is not on the list");
  assert.deepEqual(pages.map((p) => { const m = parseMark(p.mark)!; return `${m.page}/${m.pages}`; }), ["1/2", "2/2"]);
});

test("a name is printed as text, never as HTML", () => {
  const html = sheetHtml({ sheet: "ORDER", business: "A & B <Rice>", storeName: "Lipa", locationId: LIPA, date: "2026-12-26", rice: [rice('<img src=x onerror="1">', 25)] }, ["data:image/png;base64,AA=="]);
  assert.ok(html.includes("A &amp; B &lt;Rice&gt;"));
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("December 26, 2026"));
});
