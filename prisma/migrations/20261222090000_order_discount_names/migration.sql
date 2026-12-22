-- 2026-12-22 Every discount has a name (Sam Store gap plan, step 2). Add-only: nothing is removed or changed, and
-- orders from before keep their one "Discount" amount.

-- The named parts of discountMinor: [{ kind, name, amountMinor }], adding up to it.
ALTER TABLE "Order" ADD COLUMN "discountParts" JSONB;
-- A hub order that was changed here and whose prices or discounts should now be different, waiting for the owner or a
-- manager (integrations/hub-promo-check.ts). NULL = nothing to decide.
ALTER TABLE "Order" ADD COLUMN "promoCheck" JSONB;
-- A line given free (₱0) with the order, and why. NULL = a line the customer pays for.
ALTER TABLE "OrderItem" ADD COLUMN "giftNote" TEXT;
