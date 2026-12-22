// The web shop's door (2026-12-23): switched off means no cart and no order, not only no page. Real Prisma.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { HttpException } from "@nestjs/common";
import { prisma } from "../persistence/prisma-repositories.js";
import { PublicStoreService } from "./public-store.service.js";
import { SHOP_CLOSED, shopOpenForCart, shopOpenForProduct } from "./shop-door.js";

const run = `door${Date.now()}${Math.floor(Math.random() * 1000)}`;
const stores: string[] = [];

async function shop(tag: string, status: "ACTIVE" | "REVOKED") {
  const s = await prisma.store.create({ data: {
    slug: `${run}-${tag}`, name: `Door ${tag}`,
    publicLink: { create: { slug: `${run}-${tag}`, token: `lnk_${run}_${tag}`, status } },
    products: { create: { sku: `${run}-${tag}`, name: "Dinorado 25kg", priceMinor: 138_000 } },
    carts: { create: { token: `cart_${run}_${tag}` } },
  }, include: { products: true, carts: true } });
  stores.push(s.id);
  return { id: s.id, slug: s.slug, product: s.products[0]!.id, cart: s.carts[0]!.token };
}
const closed = (e: unknown) => e instanceof HttpException && e.getStatus() === 409 && (e.getResponse() as { message: string }).message === SHOP_CLOSED;

after(async () => {
  for (const table of ["cart", "publicStoreLink", "product", "warehouse"] as const) await (prisma[table] as typeof prisma.cart).deleteMany({ where: { storeId: { in: stores } } });
  await prisma.store.deleteMany({ where: { id: { in: stores } } });
  await prisma.$disconnect();
});

test("a closed shop takes no cart and no order; another business's shop stays as it is", async () => {
  const off = await shop("off", "REVOKED");
  const on = await shop("on", "ACTIVE");
  await assert.rejects(shopOpenForProduct(off.product), closed);
  await assert.rejects(shopOpenForCart(off.cart), closed);
  await shopOpenForProduct(on.product);
  await shopOpenForCart(on.cart);
  await shopOpenForCart("no-such-cart"); // the checkout itself answers "Cart not found"
});

test("the closed page names only this business's selling stores that have a Facebook Page", async () => {
  const s = await shop("pages", "REVOKED");
  const other = await shop("pages-other", "REVOKED");
  const page = (name: string) => `https://www.facebook.com/${run}${name}`;
  await prisma.warehouse.createMany({ data: [
    { storeId: s.id, name: "Lipa", code: "S3", type: "STORE", facebookPageUrl: page("lipa") },
    { storeId: s.id, name: "Samrice", code: "S1", type: "STORE", isDefault: true, facebookPageUrl: page("samrice") },
    { storeId: s.id, name: "No page", code: "S2", type: "STORE" },
    { storeId: s.id, name: "Old store", code: "S4", type: "STORE", isActive: false, facebookPageUrl: page("old") },
    { storeId: other.id, name: "Someone else", code: "S1", type: "STORE", facebookPageUrl: page("else") },
  ] });
  const svc = new PublicStoreService();
  assert.deepEqual(await svc.orderPages(s.slug.toUpperCase()), [{ name: "Samrice", url: page("samrice") }, { name: "Lipa", url: page("lipa") }]);
  assert.deepEqual(await svc.orderPages(`${run}-nobody`), []);
});
