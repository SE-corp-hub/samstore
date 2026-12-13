-- 2026-12-13 Inventory manager: a login that does stock work at one store only
-- (stock in, move stock, resack, counts, write-offs). No selling, no money, no settings.
-- Add-only: no row changes, every existing login keeps its role.
ALTER TYPE "StoreRole" ADD VALUE IF NOT EXISTS 'INVENTORY';
