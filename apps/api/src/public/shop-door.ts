// The web shop's door (2026-12-23). The shop is open only while its public link is switched on. The link was asked
// for only when the shop page opened, so a page left open, or anyone who knew an item's id, could still fill a cart
// and order after the owner switched the shop off. Orders from SE Corp Hub do not come through here.

import { HttpException, HttpStatus } from "@nestjs/common";
import { prisma } from "../persistence/prisma-repositories.js";

export const SHOP_CLOSED = "Our web shop is closed. Message our Facebook Page to order.";

async function refuseIfClosed(storeId: string | null | undefined): Promise<void> {
  if (!storeId) return; // unknown item, or a cart with nothing in it: the shop's own checks answer
  const link = await prisma.publicStoreLink.findUnique({ where: { storeId }, select: { status: true } });
  if (link?.status !== "ACTIVE") throw new HttpException({ type: "conflict", message: SHOP_CLOSED }, HttpStatus.CONFLICT);
}

export async function shopOpenForProduct(productId: string): Promise<void> {
  await refuseIfClosed((await prisma.product.findUnique({ where: { id: productId }, select: { storeId: true } }))?.storeId);
}

export async function shopOpenForCart(cartToken: string): Promise<void> {
  await refuseIfClosed((await prisma.cart.findUnique({ where: { token: cartToken }, select: { storeId: true } }))?.storeId);
}
