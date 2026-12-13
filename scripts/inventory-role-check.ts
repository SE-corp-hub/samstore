// The Inventory manager login (2026-12-13): try it against a RUNNING API and say what is wrong.
//
//   npx tsx scripts/inventory-role-check.ts --store test-bigasan [--place S3] [--api http://localhost:4100]
//
// TEST DATABASES ONLY: it adds a login named who-inventory-<place>@<store>.test and a test porter at the
// place, does one small stock job of each kind there (stock in +1, move 1 out, resack, count, write-off),
// and checks that:
//   1. every stock job works at its own store,
//   2. the same jobs at another store are refused,
//   3. selling, money, reports, settings and team are refused,
//   4. no answer it gets carries a peso amount (no field ending in "Minor").

import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { prisma } from "../apps/api/src/persistence/prisma-repositories.js";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] ?? d : d; };
const API = arg("--api", "http://localhost:4100");
const SLUG = arg("--store", "test-bigasan");
const PLACE = arg("--place", "S3");
const PASSWORD = process.env.WHO_CAN_PASSWORD ?? "WhoCan-test-2026";
// A tiny real PNG (1×1), enough for a signature on a test database.
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

type Res = { status: number; body: unknown };
const problems: string[] = [];
let checks = 0;

/** Every key path that ends in "Minor" (a peso amount). */
function moneyKeys(v: unknown, path = ""): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`));
  if (v && typeof v === "object") return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => (/Minor$/.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`)));
  return [];
}

async function main() {
  const store = await prisma.store.findUniqueOrThrow({ where: { slug: SLUG }, select: { id: true } });
  const storeId = store.id;
  const places = await prisma.warehouse.findMany({ where: { storeId, isActive: true }, orderBy: { code: "asc" }, select: { id: true, name: true, code: true } });
  const home = places.find((p) => p.code === PLACE) ?? places[0]!;
  const other = places.find((p) => p.id !== home.id)!;
  // A big sack to work with, and a smaller pack for the resack to make from it.
  const product = await prisma.product.findFirstOrThrow({ where: { storeId, isActive: true, stockBaseQuantity: { gt: 1 } }, orderBy: [{ stockBaseQuantity: "desc" }, { name: "asc" }], select: { id: true, name: true, stockBaseQuantity: true } });
  const pack = await prisma.product.findFirstOrThrow({ where: { storeId, isActive: true, id: { not: product.id }, stockBaseQuantity: { gt: 1, lte: product.stockBaseQuantity ?? 1 } }, orderBy: [{ stockBaseQuantity: "asc" }, { name: "asc" }], select: { id: true } });
  const hash = await bcrypt.hash(PASSWORD, 10);

  // The login and a porter at its store.
  const email = `who-inventory-${(home.code ?? "x").toLowerCase()}@${SLUG}.test`;
  const u = await prisma.user.upsert({ where: { email }, update: { passwordHash: hash, mustChangePassword: false, loginFailedCount: 0, loginLockedUntil: null, role: "INVENTORY" }, create: { email, name: `Who Inventory ${home.name}`, passwordHash: hash, role: "INVENTORY" } });
  await prisma.userStore.upsert({
    where: { userId_storeId: { userId: u.id, storeId } },
    update: { role: "INVENTORY", homeLocationId: home.id, isLocationHead: false, status: "ACTIVE" },
    create: { userId: u.id, storeId, role: "INVENTORY", homeLocationId: home.id, status: "ACTIVE" },
  });
  const porter = (await prisma.kargador.findFirst({ where: { storeId, name: "Test porter (inventory check)" } }))
    ?? (await prisma.kargador.create({ data: { storeId, name: "Test porter (inventory check)", homeLocationId: home.id } }));
  // Enough on the shelf to move, resack and write off.
  await prisma.stockLevel.upsert({
    where: { storeId_productId_warehouseId: { storeId, productId: product.id, warehouseId: home.id } },
    update: { quantityOnHand: { increment: 10 } },
    create: { storeId, productId: product.id, warehouseId: home.id, quantityOnHand: 10 },
  });

  const r = await fetch(`${API}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier: email, password: PASSWORD }) });
  const token = ((await r.json()) as { token?: string }).token;
  if (!token) throw new Error(`login ${email}: ${r.status}`);

  const call = async (method: string, path: string, body?: unknown): Promise<Res> => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "x-store-id": storeId, "Content-Type": "application/json", "Idempotency-Key": `inv-check-${randomUUID()}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const msg = (x: Res) => { const b = x.body as { message?: string; errors?: string[] } | null; return b?.errors?.join(", ") ?? b?.message ?? ""; };
  const noMoney = (what: string, x: Res) => {
    const keys = moneyKeys(x.body);
    checks++;
    if (keys.length) problems.push(`MONEY  ${what}: ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ` +${keys.length - 4}` : ""}`);
  };
  const works = async (what: string, method: string, path: string, body?: unknown) => {
    const x = await call(method, path, body);
    checks++;
    if (x.status >= 300) problems.push(`REFUSED ${what}: ${x.status} ${msg(x)}`);
    else noMoney(what, x);
    return x;
  };
  const refused = async (what: string, method: string, path: string, body?: unknown) => {
    const x = await call(method, path, body);
    checks++;
    if (x.status < 400 || x.status === 422 || x.status === 400) problems.push(`ALLOWED ${what}: ${x.status} ${msg(x)}`);
    return x;
  };
  const sig = [{ signerKind: "STAFF", imagePng: PNG }];

  // 1. Stock work at its own store.
  await works("who am I", "GET", "/admin/me/rice");
  await works("locked screens", "GET", "/admin/feature-lock");
  await works("stores list", "GET", "/admin/warehouses");
  await works("settings (read)", "GET", "/admin/settings");
  await works("products (read)", "GET", "/admin/products");
  await works("rice list for stock screens", "GET", `/admin/benta/catalog?locationId=${home.id}`);
  await works("inventory", "GET", `/admin/inventory?warehouseId=${home.id}`);
  await works("stock flow", "GET", `/admin/stock/movements?warehouseId=${home.id}`);
  await works("open supplier orders", "GET", `/admin/purchase-orders?status=open&locationId=${home.id}`);
  await works("stock in", "POST", "/admin/stock-in", { locationId: home.id, lines: [{ productId: product.id, quantity: 1, unitCostMinor: 1 }], signatures: sig });
  await works("stock in list", "GET", `/admin/stock-in?locationId=${home.id}`);
  await works("move out", "POST", "/admin/moves", { fromLocationId: home.id, toLocationId: other.id, productId: product.id, quantity: 1 });
  await works("moves list", "GET", `/admin/moves?locationId=${home.id}`);
  await works("porters list", "GET", "/admin/kargadors");
  await works("resack", "POST", "/admin/resacks", { locationId: home.id, inputProductId: product.id, inputQty: 1, outputs: [{ productId: pack.id, quantity: 1 }], kargadorId: porter.id, signatures: [{ signerKind: "KARGADOR", kargadorId: porter.id, imagePng: PNG }] });
  await works("resacks list", "GET", `/admin/resacks?locationId=${home.id}`);
  await works("quick count", "POST", "/admin/counts/quick", { locationId: home.id, productId: product.id, counted: 5, signatures: sig });
  const list = await works("start a list count", "POST", "/admin/counts", { locationId: home.id, productIds: [product.id] });
  const countId = (list.body as { id?: string } | null)?.id;
  if (countId) {
    await works("open the count", "GET", `/admin/counts/${countId}`);
    await works("cancel the count", "POST", `/admin/counts/${countId}/cancel`, {});
  }
  const quick5 = await works("quick count: 5 best sellers", "POST", "/admin/counts/closing", { locationId: home.id });
  const quickId = (quick5.body as { id?: string } | null)?.id;
  if (quickId) await works("cancel the quick count", "POST", `/admin/counts/${quickId}/cancel`, {});
  await works("counts list", "GET", `/admin/counts?locationId=${home.id}`);
  await works("balance", "GET", `/admin/counts/balance?locationId=${home.id}`);
  await works("write-off", "POST", "/admin/write-offs", { locationId: home.id, productId: product.id, quantity: 1, reason: "TAPON", signatures: sig });
  await works("write-offs list", "GET", `/admin/write-offs?locationId=${home.id}`);
  await works("to finish", "GET", "/admin/drafts");

  // 2. The same jobs at another store.
  await refused("inventory of another store", "GET", `/admin/inventory?warehouseId=${other.id}`);
  await refused("stock in at another store", "POST", "/admin/stock-in", { locationId: other.id, lines: [{ productId: product.id, quantity: 1 }], signatures: sig });
  await refused("move from another store", "POST", "/admin/moves", { fromLocationId: other.id, toLocationId: home.id, productId: product.id, quantity: 1 });
  await refused("count at another store", "POST", "/admin/counts/quick", { locationId: other.id, productId: product.id, counted: 5, signatures: sig });
  await refused("write-off at another store", "POST", "/admin/write-offs", { locationId: other.id, productId: product.id, quantity: 1, reason: "TAPON", signatures: sig });

  // 3. Everything that is not stock work.
  const not: [string, string, string, unknown?][] = [
    ["sell (POS)", "POST", "/admin/benta", { lines: [{ productId: product.id, quantity: 1 }], payment: { method: "cash" } }],
    ["new item with cost and price", "POST", "/admin/benta/manual-item", { name: "X", costMinor: 1, priceMinor: 2 }],
    ["truck arrived", "POST", "/admin/truck", {}],
    ["orders", "GET", "/admin/orders"],
    ["pre-orders", "GET", "/admin/pos/preorders"],
    ["customers", "GET", "/admin/customers"],
    ["credit", "GET", "/admin/utang"],
    ["expenses", "GET", "/admin/expenses"],
    ["cash drawer", "GET", "/admin/counter-settings"],
    ["open day / Z-read", "GET", `/admin/rice/day?locationId=${home.id}`],
    ["reports", "GET", "/admin/reports/profit"],
    ["store payable", "GET", "/admin/payable"],
    ["approvals", "GET", "/admin/approvals"],
    ["team", "GET", "/admin/team"],
    ["change settings", "PATCH", "/admin/settings", { creditTermDays: 30 }],
    ["add a product", "POST", "/admin/products", { name: "X", sku: "X", priceMinor: 1 }],
    ["fix a number by hand (Adjust)", "POST", "/admin/stock/adjust", { productId: product.id, warehouseId: home.id, delta: 1, reason: "x" }],
    ["undo a move", "POST", "/admin/moves/x/undo", {}],
    ["customer returns", "GET", "/admin/returns"],
    ["close the store", "POST", "/admin/counts", { locationId: home.id, note: "Close the store" }],
    ["supplier orders (make)", "POST", "/admin/purchase-orders", {}],
    ["export", "GET", "/admin/export"],
  ];
  for (const [what, method, path, body] of not) await refused(what, method, path, body);

  console.log(`${checks} checks, ${problems.length} problem${problems.length === 1 ? "" : "s"} (login ${email} at ${home.name})`);
  for (const p of problems) console.log(`  ${p}`);
  await prisma.$disconnect();
  process.exit(problems.length ? 1 : 0);
}

void main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(2); });
