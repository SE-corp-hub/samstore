// Stock voice test list (rules v1.1): typed sentences as stock staff say them, with the right answer for each. Run it in
// Settings > Voice ordering > Test list > Stock screens. Add a sentence here when a real one was read wrong.

import type { StockCatalog } from "../voice-stock.js";
import type { StockForm, StockInput, StockLine } from "../voice-stock-answer.js";
import type { ExpectedStock, ExpectedStockAction, StockScenario } from "../voice-stock-grade.js";
import { TEST_CATALOG } from "./catalog.js";

/** The selling test's rice list without prices, plus the people and the orders a stock screen knows. */
export const STOCK_TEST_CATALOG: StockCatalog = {
  stores: TEST_CATALOG.stores.map(({ id, name }) => ({ id, name })),
  products: (TEST_CATALOG.products as unknown as StockCatalog["products"]).map(({ id, name, rice, size, also_called }) => ({ id, name, rice, size, also_called: [...also_called] })),
  porters: [{ id: "K1", name: "Boy" }, { id: "K2", name: "Tonyo" }, { id: "K3", name: "Junior" }, { id: "K4", name: "Mang Berto" }],
  suppliers: ["Mang Tino", "ABC Trading", "Golden Grains"],
  open_orders: [
    { id: "O1", number: "PO-000012", supplier: "ABC Trading", lines: [{ product_id: "ALS-25", left: 20 }, { product_id: "MAN-25", left: 10 }] },
    { id: "O2", number: "PO-000015", supplier: "Golden Grains", lines: [{ product_id: "PLA-25", left: 30 }] },
  ],
};

const DINO = ["RIZDIN-25", "SAMDIN-25", "SAMDIN-5", "CRYDIN-25", "CRYDIN-5"];
const MANGO = ["MAN-25", "MAN-5"];

type More = { lines?: StockLine[]; focus?: string; store?: string; previous?: string };
/** The letters each group's sentences are numbered with. */
const CODE: Record<string, string> = { "Stock in": "SI", Count: "CT", "Start a count": "SC", Reasons: "RE", Move: "MV", Resack: "RS", "Write-off": "WO", "Any screen": "AS", Numbers: "NU", Commands: "CO", Slips: "SL" };
const list: StockScenario[] = [];
const seq = new Map<string, number>();
function say(group: string, form: StockForm, transcript: string, expected: ExpectedStock, more: More = {}): void {
  const code = CODE[group]!;
  const n = (seq.get(group) ?? 0) + 1;
  seq.set(group, n);
  const input: StockInput = { form, store: more.store ?? "S3", lines: more.lines ?? [], focus_product_id: more.focus ?? null, previous: more.previous ?? "", transcript };
  list.push({ id: `${code}${n}`, group, input, expected });
}
const act = (op: string, product: string | string[] | null, qty?: number | null, x: Partial<ExpectedStockAction> = {}): ExpectedStockAction =>
  ({ op, ...(Array.isArray(product) ? { options: product } : { product_id: product }), ...(qty !== undefined ? { qty } : {}), ...x });

// ── Stock in ──
const IN = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}, more: More = {}) => say("Stock in", "stockin", t, { intent: "stock_in", actions, ...x }, more);
const si = (p: string | string[] | null, q?: number | null) => act("stock_in", p, q);
IN("dumating dalawampung sako Alsa", [si("ALS-25", 20)]);
IN("sampung sako Alsa at limang Planters", [si("ALS-25", 10), si("PLA-25", 5)]);
IN("dumating ang kinse na Planters galing kay Mang Tino", [si("PLA-25", 15)], { supplier: "Mang Tino" });
IN("stock in fifty sacks Princess Blue from ABC Trading", [si("PRIBLU-25", 50)], { supplier: "ABC Trading" });
IN("may dumating na sampung five kilo Mango", [si("MAN-5", 10)]);
IN("Mango sako dalawampu, Mango five kilo trenta", [si("MAN-25", 20), si("MAN-5", 30)]);
IN("tinanggap ko singkuwentang Alsa", [si("ALS-25", 50)]);
IN("dumating labinlimang Alsa", [si("ALS-25", 15)]);
IN("dumating limampung Alsa", [si("ALS-25", 50)]);
IN("dumating Dinorado sampu", [si(DINO, 10)]);
IN("dumating ang Mango, walo", [si(MANGO, 8)]);
IN("Riz Dinorado lima, Samrice Dinorado sako tatlo", [si("RIZDIN-25", 5), si("SAMDIN-25", 3)]);
IN("sampung Alsa, puhunan 1100", [si("ALS-25", 10), act("set_cost", "ALS-25", undefined, { price: 1100 })]);
IN("cost ng Planters 1,150", [act("set_cost", "PLA-25", undefined, { price: 1150 })], {}, { lines: [{ product_id: "PLA-25", qty: 5 }], focus: "PLA-25" });
IN("sampu, ay hindi, dose na Alsa", [si("ALS-25", 12)]);
IN("tig-lima ng Alsa at Planters", [si("ALS-25", 5), si("PLA-25", 5)]);
IN("dalawampung Alsa tapos lima pang Alsa", [si("ALS-25", 25)]);
IN("supplier ABC Trading", [], { supplier: "ABC Trading" });
IN("galing kay Aling Rosa", [], { supplier: "Aling Rosa" });
IN("ito yung order sa ABC Trading, kumpleto", [], { order_id: "O1" });
IN("yung PO 15 dumating na lahat", [], { order_id: "O2" });
IN("order ng Golden Grains, bente lang ang dumating na Planters", [si("PLA-25", 20)], { order_id: "O2" });
IN("yung order ng ABC, kulang ng dalawa ang Alsa", [si("ALS-25", 18)], { order_id: "O1" });
IN("tanggalin ang Mango", [act("remove", "MAN-25")], {}, { lines: [{ product_id: "ALS-25", qty: 20 }, { product_id: "MAN-25", qty: 10 }] });
IN("gawing dose", [si("ALS-25", 12)], {}, { lines: [{ product_id: "ALS-25", qty: 10 }], focus: "ALS-25", previous: "sampung Alsa → Alsa 25kg × 10" });
IN("burahin lahat", [act("clear", null)], {}, { lines: [{ product_id: "ALS-25", qty: 10 }] });
IN("ibalik mo", [act("undo", null)], {}, { lines: [{ product_id: "ALS-25", qty: 10 }], previous: "sampung Alsa → Alsa 25kg × 10" });
IN("dalawampung kilo ng Dog Rice", [si("DOGRIC-KG", 20)]);
IN("dumating isang daang sako Deliciozo", [si("DEL-25", 100)]);
IN("three sacks of Brown Rice and two Red Rice sack", [si("BRORIC-25", 3), si("REDRIC-25", 2)]);
IN("from Golden Grains, sampung Planters at walong SungSong", [si("PLA-25", 10), si("SUN-25", 8)], { supplier: "Golden Grains" });
IN("walang dumating na Mango", [act("remove", "MAN-25")], {}, { lines: [{ product_id: "ALS-25", qty: 20 }, { product_id: "MAN-25", qty: 10 }], previous: "yung order sa ABC → order PO-000012" });
IN("dumating anim na kaban ng Perfect Blue", [si("PERBLU-25", 6)]);
IN("dumating Coke sampu", [si(null, 10)]);

// ── Count ──
const CT = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}, more: More = {}) => say("Count", "count", t, { intent: "count", actions, ...x }, more);
const ct = (p: string | string[] | null, q?: number | null) => act("count", p, q);
const plus = (p: string | string[] | null, q: number) => act("count_add", p, q);
CT("bilang Planters labindalawa", [ct("PLA-25", 12)]);
CT("Alsa walo", [ct("ALS-25", 8)]);
CT("Alsa walo, Planters lima, Deliciozo dose", [ct("ALS-25", 8), ct("PLA-25", 5), ct("DEL-25", 12)]);
CT("walong Alsa, limang Planters", [ct("ALS-25", 8), ct("PLA-25", 5)]);
CT("Mango five kilo siyam", [ct("MAN-5", 9)]);
CT("Mango sako siyam", [ct("MAN-25", 9)]);
CT("Mango siyam", [ct(MANGO, 9)]);
CT("dagdag tatlo sa Alsa", [plus("ALS-25", 3)], {}, { lines: [{ product_id: "ALS-25", qty: 8 }], focus: "ALS-25" });
CT("may dalawa pa", [plus("ALS-25", 2)], {}, { lines: [{ product_id: "ALS-25", qty: 8 }], focus: "ALS-25" });
CT("bawas isa", [plus("PLA-25", -1)], {}, { lines: [{ product_id: "PLA-25", qty: 6 }], focus: "PLA-25" });
CT("dose pala", [ct("ALS-25", 12)], {}, { lines: [{ product_id: "ALS-25", qty: 8 }], focus: "ALS-25", previous: "Alsa walo → Alsa 25kg 8" });
CT("wala nang Alsa", [ct("ALS-25", 0)]);
CT("ubos na ang Princess Blue", [ct("PRIBLU-25", 0)]);
CT("Planters zero", [ct("PLA-25", 0)]);
CT("Alsa sampu plus tatlo", [ct("ALS-25", 13)]);
CT("Alsa bente singko", [ct("ALS-25", 25)]);
CT("Perfect Blue kinse, Princess Blue singkuwenta", [ct("PERBLU-25", 15), ct("PRIBLU-25", 50)]);
CT("Sinandomeng kilo dalawampu't isa't kalahati", [ct("SAMSIN-KG", 21.5)]);
CT("Red Rice per kilo, pito't kalahating kilo", [ct("REDRIC-KG", 7.5)]);
CT("Alsa sais, hindi, siyete", [ct("ALS-25", 7)]);
CT("sako muna", [], { size_first: "sack" });
CT("five kilo muna tayo", [], { size_first: "pack" });
CT("puro sako: Alsa sampu, Mango lima", [ct("ALS-25", 10), ct("MAN-25", 5)]);
CT("Alsa", [ct("ALS-25", null)]);
CT("tanggalin ang bilang ng Alsa", [act("remove", "ALS-25")], {}, { lines: [{ product_id: "ALS-25", qty: 8 }] });
CT("undo", [act("undo", null)], {}, { lines: [{ product_id: "ALS-25", qty: 8 }] });
CT("Dinorado lima", [ct(DINO, 5)]);
CT("Buco Pandan five kilo onse, Buco Pandan sako dos", [ct("BUCPAN-5", 11), ct("BUCPAN-25", 2)]);
CT("Mikami trese", [ct("MIKYEL-25", 13)]);
CT("SungSong katorse, Sweet Pandan disisais", [ct("SUN-25", 14), ct("SWEPAN-25", 16)]);
CT("twelve Alsa and eight Planters", [ct("ALS-25", 12), ct("PLA-25", 8)]);
CT("White Aroma dinorado anim", [ct("WHIARODIN-25", 6)]);
CT("Japonica dalawa", [ct("MASJAP-25", 2)]);
CT("bawasan ng dalawa ang Alsa", [plus("ALS-25", -2)], {}, { lines: [{ product_id: "ALS-25", qty: 8 }] });
CT("isang dosenang Planters", [ct("PLA-25", 12)]);
CT("Masterchief isa", [ct("MASARO-25", 1)]);

// ── Start a count ──
const SC = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}) => say("Start a count", "counthome", t, { intent: "count", actions, ...x });
SC("bilangin lahat", [], { count_start: "all" });
SC("simulan ang full count", [], { count_start: "all" });
SC("magbilang tayo ng lahat ng bigas dito", [], { count_start: "all" });
SC("bilangin ang mga Dinorado", [], { count_start: "kind", count_kind: "dinorado" });
SC("lahat ng Jasmine bilangin", [], { count_start: "kind", count_kind: "jasmine" });
SC("yung hindi pa nabibilang ng tatlumpung araw", [], { count_start: "stale", count_days: 30 });
SC("yung matagal nang hindi nabilang", [], { count_start: "stale", count_days: 14 });
SC("yung hindi nabilang ng isang linggo", [], { count_start: "stale", count_days: 7 });
SC("ano ang dapat bilangin ngayon", [], { count_start: "suggested" });
SC("suggested list", [], { count_start: "suggested" });
SC("bilangin ang limang pinakamabenta", [], { count_start: "best_sellers" });
SC("best sellers count", [], { count_start: "best_sellers" });
SC("bilangin ang Alsa, Planters at Deliciozo", [ct("ALS-25", null), ct("PLA-25", null), ct("DEL-25", null)], { count_start: "pick" });
SC("Alsa walo", [ct("ALS-25", 8)]);
SC("bilang Alsa dose, Planters lima", [ct("ALS-25", 12), ct("PLA-25", 5)]);
SC("start counting everything", [], { count_start: "all" });
SC("bilangin ang Mango sako at Deliciozo", [ct("MAN-25", null), ct("DEL-25", null)], { count_start: "pick" });
SC("bilangin ang Alsa", [ct("ALS-25", null)]);

// ── Reasons (check the count) ──
const WHY = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}, more: More = {}) => say("Reasons", "countcheck", t, { intent: "count", actions, ...x }, { lines: [{ product_id: "ALS-25", qty: 8 }, { product_id: "PLA-25", qty: 5 }], ...more });
const sr = (p: string | null, why: string) => act("set_reason", p, undefined, { why });
WHY("Alsa, nabenta pero hindi na-punch", [sr("ALS-25", "UNRINGED")]);
WHY("yung Planters nabasa", [sr("PLA-25", "WET")]);
WHY("Alsa natapon, Planters pinamigay", [sr("ALS-25", "SPILLED"), sr("PLA-25", "GIVEN")]);
WHY("binukbok yung Alsa", [sr("ALS-25", "WEEVILS")]);
WHY("binuksan yung isang sako ng Alsa", [sr("ALS-25", "OPENED_SACK")]);
WHY("nailipat sa ibang tindahan yung Planters", [sr("PLA-25", "MOVED_OUT")]);
WHY("may dumating na Alsa na hindi na-stock in", [sr("ALS-25", "STOCKIN_MISSING")]);
WHY("mali ang bilang dati ng Planters", [sr("PLA-25", "MISCOUNT")]);
WHY("hindi ko alam kung bakit kulang ang Alsa", [sr("ALS-25", "UNKNOWN")]);
WHY("sa timbangan yung Alsa", [sr("ALS-25", "SCALE")]);
WHY("may isinauli na Alsa hindi naitala", [sr("ALS-25", "RETURN_MISSING")]);
WHY("lahat ng kulang nabenta na walang resibo", [act("reason_all_short", null, undefined, { why: "UNRINGED" })]);
WHY("Alsa, dose pala", [ct("ALS-25", 12)]);

// ── Move ──
const MV = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}, more: More = {}) => say("Move", "move", t, { intent: "move", actions, ...x }, { store: "WH", ...more });
const mv = (p: string | string[] | null, q: number | null, to: string | null, from?: string) => act("move", p, q, { to_store_id: to, ...(from ? { store_id: from } : {}) });
MV("ilipat limang sako Alsa sa Lipa", [mv("ALS-25", 5, "S3")]);
MV("ilipat lima Alsa at tatlong Planters sa Lipa", [mv("ALS-25", 5, "S3"), mv("PLA-25", 3, "S3")]);
MV("sampung Planters papuntang Bogs and Lucy", [mv("PLA-25", 10, "S1")]);
MV("mula Bodega, sampung Planters papuntang Bogs", [mv("PLA-25", 10, "S1", "WH")]);
MV("padala ng kinse Alsa sa Bahay Tindahan", [mv("ALS-25", 15, "S2")]);
MV("padala ng singkuwentang Alsa sa Bahay Tindahan", [mv("ALS-25", 50, "S2")]);
MV("send eight Mango five kilo to Lipa", [mv("MAN-5", 8, "S3")]);
MV("limang Alsa sa Lipa, tatlong Alsa sa Bogs", [mv("ALS-25", 5, "S3"), mv("ALS-25", 3, "S1")]);
MV("ilipat ang Alsa, sampu", [mv("ALS-25", 10, null)]);
MV("dose pala", [mv("ALS-25", 12, null)], {}, { lines: [{ product_id: "ALS-25", qty: 10 }], focus: "ALS-25", previous: "sampung Alsa sa Lipa → Alsa 25kg × 10" });
MV("ilipat Dinorado lima sa Lipa", [mv(DINO, 5, "S3")]);
MV("tig-sampung Alsa, Planters at Deliciozo sa Lipa", [mv("ALS-25", 10, "S3"), mv("PLA-25", 10, "S3"), mv("DEL-25", 10, "S3")]);
MV("dalhin sa bahaytindahan ang anim na Princess Blue", [mv("PRIBLU-25", 6, "S2")]);
MV("galing Lipa, dalawang Alsa dito", [mv("ALS-25", 2, "WH", "S3")]);
MV("wag na yung Planters", [act("remove", "PLA-25")], {}, { lines: [{ product_id: "ALS-25", qty: 5 }, { product_id: "PLA-25", qty: 3 }] });

// ── Resack ──
const RS = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}, more: More = {}) => say("Resack", "resack", t, { intent: "resack", actions, ...x }, more);
const rin = (p: string | string[] | null, q: number | null) => act("resack_in", p, q);
const rout = (p: string | string[] | null, q: number | null) => act("resack_out", p, q);
RS("resack isang sako Mango, lumabas limang five kilo", [rin("MAN-25", 1), rout("MAN-5", 5)]);
RS("dalawang sako Samrice Sinandomeng naging siyam na five kilo at limang kilo na tingi, si Boy", [rin("SAMSIN-25", 2), rout("SAMSIN-5", 9), rout("SAMSIN-KG", 5)], { porter_id: "K1" });
RS("isang sako Buco Pandan, labas ay lima na five kilo", [rin("BUCPAN-25", 1), rout("BUCPAN-5", 5)]);
RS("buksan ang isang sako ng Red Rice gawing kilo, bente singkong kilo", [rin("REDRIC-25", 1), rout("REDRIC-KG", 25)]);
RS("si Tonyo ang kargador", [], { porter_id: "K2" });
RS("gawa ni Junior", [], { porter_id: "K3" });
RS("Mang Berto ang nag-resack", [], { porter_id: "K4" });
RS("lumabas apat na five kilo at apat na kilo", [rout("MAN-5", 4), rout("MAN-KG", 4)], {}, { lines: [{ product_id: "MAN-25", qty: 1, part: "in" }], focus: "MAN-25" });
RS("dagdag na isang sako Mango sa loob", [rin("MAN-25", 1)]);
RS("resack tatlong sako Samrice Dinorado, labing-apat na five kilo", [rin("SAMDIN-25", 3), rout("SAMDIN-5", 14)]);
RS("hinalo ang isang Alsa at isang Planters, lumabas dalawang Mango sako", [rin("ALS-25", 1), rin("PLA-25", 1), rout("MAN-25", 2)]);
RS("resack two sacks Crystal Dinorado into ten five kilo", [rin("CRYDIN-25", 2), rout("CRYDIN-5", 10)]);
RS("alisin yung five kilo", [act("remove", "MAN-5")], {}, { lines: [{ product_id: "MAN-25", qty: 1, part: "in" }, { product_id: "MAN-5", qty: 5, part: "out" }] });

// ── Write-off ──
const WO = (t: string, actions: ExpectedStockAction[], x: Partial<ExpectedStock> = {}, more: More = {}) => say("Write-off", "writeoff", t, { intent: "write_off", actions, ...x }, more);
const wo = (p: string | string[] | null, q: number | null, why: string) => act("write_off", p, q, { why });
WO("isang sako Planters, nabasa", [wo("PLA-25", 1, "BASA")]);
WO("dalawang Alsa binukbok", [wo("ALS-25", 2, "BUKBOK")]);
WO("natapon ang tatlong kilo ng Mango", [wo("MAN-KG", 3, "TAPON")]);
WO("sample, kalahating kilo ng Red Rice", [wo("REDRIC-KG", 0.5, "SAMPLE")]);
WO("binigay sa simbahan ang isang sako Alsa", [wo("ALS-25", 1, "BIGAY")]);
WO("isang Mango five kilo kinain ng daga", [wo("MAN-5", 1, "IBA")], { note: true });
WO("write off isang Deliciozo", [wo("DEL-25", 1, "none")]);
WO("nabasa kasi", [wo("PLA-25", null, "BASA")], {}, { lines: [{ product_id: "PLA-25", qty: 1 }], focus: "PLA-25" });
WO("dalawa pala", [wo("PLA-25", 2, "none")], {}, { lines: [{ product_id: "PLA-25", qty: 1 }], focus: "PLA-25" });
WO("isang sako Brown Rice may uod", [wo("BRORIC-25", 1, "BUKBOK")]);
WO("nabutas yung sako, dalawang kilong Dog Rice ang natapon", [wo("DOGRIC-KG", 2, "TAPON")]);
WO("pantikim, isang kilo ng Mango", [wo("MAN-KG", 1, "SAMPLE")]);
WO("limang sako Alsa may bukbok", [wo("ALS-25", 5, "BUKBOK")]);
WO("one sack Perfect Blue got wet", [wo("PERBLU-25", 1, "BASA")]);

// ── Questions, other screens, not by voice ──
const Q = (form: StockForm, t: string, expected: ExpectedStock, more: More = {}) => say("Any screen", form, t, expected, more);
const ask = (p: string | string[] | null, store?: string) => act("ask_stock", p, undefined, store ? { store_id: store } : {});
Q("home", "ilan pa ang Alsa?", { intent: "question", actions: [ask("ALS-25")] });
Q("home", "may Alsa pa ba sa Bodega?", { intent: "question", actions: [ask("ALS-25", "WH")] });
Q("home", "saan may Princess Blue?", { intent: "question", actions: [ask("PRIBLU-25", "ALL")] });
Q("home", "ano ang paubos?", { intent: "question", actions: [act("ask_low", null)] });
Q("move", "ilan ang Planters dito?", { intent: "question", actions: [ask("PLA-25")] });
Q("resack", "how many Brown Rice left", { intent: "question", actions: [ask("BRORIC-25")] });
Q("home", "ilan pa ang Mango?", { intent: "question", actions: [ask(MANGO)] });
Q("count", "ilipat limang Alsa sa Bogs", { intent: "move", actions: [mv("ALS-25", 5, "S1")] });
Q("stockin", "bilangin ang Alsa, walo", { intent: "count", actions: [ct("ALS-25", 8)] });
Q("stockin", "i-save mo na", { intent: "command", actions: [], command: "save" });
Q("move", "ipadala mo na", { intent: "command", actions: [], command: "save" });
Q("countcheck", "i-submit na ang bilang", { intent: "command", actions: [], command: "save" });
Q("writeoff", "pirmahan mo na", { intent: "not_allowed", actions: [], not_allowed: true });
Q("stockin", "sampung Alsa tapos i-receive mo na", { intent: "stock_in", actions: [si("ALS-25", 10)], command: "save" });
Q("stockin", "wag na", { intent: "cancel", actions: [] });
Q("count", "cancel", { intent: "cancel", actions: [] });
Q("count", "teka lang po ha", { intent: "unclear", actions: [] });
Q("move", "sige", { intent: "unclear", actions: [] });
Q("stockin", "mainit ngayon ano", { intent: "unclear", actions: [] });

// ── Commands: going around, asking, printing, saved records ──
const CO = (form: StockForm, t: string, command: string, x: Partial<ExpectedStock> = {}, more: More = {}) => say("Commands", form, t, { intent: "command", actions: [], command, ...x }, more);
CO("home", "buksan ang Resack", "open", { target: "resack" });
CO("home", "go to Count", "open", { target: "count" });
CO("move", "balik sa Home", "open", { target: "home" });
CO("stockin", "punta sa Inventory", "open", { target: "inventory" });
CO("home", "open Write-off", "open", { target: "writeoff" });
CO("home", "palitan ang PIN ko", "open", { target: "pin" });
CO("home", "ano ang kailangan kong gawin?", "todo");
CO("home", "ano ang hindi pa tapos?", "todo");
CO("move", "may hindi pa ba na-upload?", "uploads");
CO("resack", "ano ang pwede kong sabihin?", "help");
CO("stockin", "ulitin mo", "again");
CO("home", "ipakita ang ubos na", "filter", { target: "out" });
CO("home", "yung paubos lang", "filter", { target: "low" });
CO("home", "5 kilo lang", "filter", { target: "pack" });
CO("home", "show all rice", "filter", { target: "all" });
CO("home", "unahin ang pinakakonti", "sort", { target: "fewest" });
CO("stockin", "i-print ulit ang huling resibo", "print_last");
CO("move", "i-print ulit ang huling lipat", "print_last");
CO("move", "mga nilipat kahapon", "past", { target: "yesterday" });
CO("move", "show moves this week", "past", { target: "week" });
CO("count", "ano pa ang hindi nabilang?", "uncounted");
CO("count", "save for now", "save_later");
CO("count", "check the count", "check_count");
CO("count", "print the count sheet", "print_sheet");
CO("counthome", "ano ang kulang sa huling bilang?", "last_report");
CO("countcheck", "oo, may binuksang sako", "opened_sack");
CO("count", "cancel the count", "cancel_saved", { target: "count" });
CO("home", "cancel yung unang count", "cancel_saved", { target: "count", nth: 1 });
CO("resack", "cancel yung resack", "cancel_saved", { target: "resack" });
CO("resack", "tapusin ang resack ni Junior", "finish", { target: "resack", porter_id: "K3" });
CO("resack", "tama ba ang timbang?", "weight");
CO("writeoff", "kunan ng litrato", "photo");
CO("home", "test print", "test_print");
CO("count", "tapos na", "done");
CO("count", "hands-free tayo", "hands_free");
Q("home", "ano ang nangyari sa Planters?", { intent: "question", actions: [act("history", "PLA-25")] });
Q("home", "dumating dalawampung sako Alsa", { intent: "stock_in", actions: [si("ALS-25", 20)] });
Q("home", "ilipat limang Alsa sa Bogs", { intent: "move", actions: [mv("ALS-25", 5, "S1")] });
Q("home", "i-adjust ang Alsa sa sampu", { intent: "not_allowed", actions: [], not_allowed: true });
Q("home", "palitan ang presyo ng Alsa 1200", { intent: "not_allowed", actions: [], not_allowed: true });
Q("move", "i-undo yung lipat kahapon", { intent: "not_allowed", actions: [], not_allowed: true });
Q("stockin", "dumating na ang truck, i-receive ang truck", { intent: "not_allowed", actions: [], not_allowed: true });
Q("counthome", "isara ang tindahan", { intent: "not_allowed", actions: [], not_allowed: true });

// ── Slips while counting without stopping ──
const SL = (form: StockForm, t: string, actions: ExpectedStockAction[], focus = "ALS-25") => say("Slips", form, t, { intent: form === "count" ? "count" : "stock_in", actions }, { focus, lines: [{ product_id: focus, qty: 8 }] });
SL("count", "mali, siyam", [ct("ALS-25", 9)]);
SL("count", "ay mali, siyam pala", [ct("ALS-25", 9)]);
SL("count", "siyam pala", [ct("ALS-25", 9)]);
SL("count", "gawing kinse", [ct("ALS-25", 15)]);
SL("count", "dagdag dalawa", [act("count_add", "ALS-25", 2)]);
SL("count", "bawas isa", [act("count_add", "ALS-25", -1)]);
SL("stockin", "mali, singkuwenta", [si("ALS-25", 50)]);
SL("stockin", "kinse pala", [si("PLA-25", 15)], "PLA-25");
SL("count", "Planters lima", [ct("PLA-25", 5)]);
SL("count", "Planters anim, Deliciozo dose", [ct("PLA-25", 6), ct("DEL-25", 12)]);

// ── Numbers: every way a count is said, on each form (15 and 50 sound alike) ──
const NUMBERS: [string, number][] = [
  ["isa", 1], ["dalawa", 2], ["tatlo", 3], ["apat", 4], ["lima", 5], ["anim", 6], ["pito", 7], ["walo", 8], ["siyam", 9], ["sampu", 10],
  ["labing-isa", 11], ["labindalawa", 12], ["labintatlo", 13], ["labing-apat", 14], ["labinlima", 15], ["kinse", 15], ["fifteen", 15],
  ["labing-anim", 16], ["disisyete", 17], ["disiotso", 18], ["labinsiyam", 19], ["dalawampu", 20], ["bente", 20], ["bente uno", 21], ["dalawampu't tatlo", 23],
  ["trenta", 30], ["thirty", 30], ["trese", 13], ["thirteen", 13], ["trenta'y singko", 35], ["kuwarenta", 40], ["fourteen", 14], ["forty", 40],
  ["singkuwenta", 50], ["limampu", 50], ["fifty", 50], ["animnapu", 60], ["sixteen", 16], ["sixty", 60], ["pitumpu't lima", 75], ["otsenta", 80], ["siyamnapu", 90],
  ["isang daan", 100], ["isang daan at dalawampu", 120],
];
const RICE: [string, string][] = [["Alsa", "ALS-25"], ["Planters", "PLA-25"], ["Deliciozo", "DEL-25"], ["Princess Blue", "PRIBLU-25"], ["Brown Rice", "BRORIC-25"]];
NUMBERS.forEach(([word, n], i) => {
  const [rice, id] = RICE[i % RICE.length]!;
  if (i % 3 === 0) say("Numbers", "count", `${rice} ${word}`, { intent: "count", actions: [ct(id, n)] });
  else if (i % 3 === 1) say("Numbers", "stockin", `dumating ang ${rice}, ${word}`, { intent: "stock_in", actions: [si(id, n)] });
  else say("Numbers", "move", `ilipat sa Lipa ang ${rice}, ${word}`, { intent: "move", actions: [mv(id, n, "S3")] }, { store: "WH" });
});

export const STOCK_SCENARIOS: StockScenario[] = list;
