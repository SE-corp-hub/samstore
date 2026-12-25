-- 2026-12-25 stock voice (Stock in, Count, Move, Resack, Write-off): its own switches, apart from the selling screens.
-- Add-only: nothing is removed. The new switches start as the old shared ones were, so nothing turns on or off today.
ALTER TABLE "StoreSettings" ADD COLUMN "voiceStockWho" TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE "StoreSettings" ADD COLUMN "voiceStockPractice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "voiceStockMode" TEXT NOT NULL DEFAULT 'learning';
ALTER TABLE "StoreSettings" ADD COLUMN "voiceStockSwitchedAt" TIMESTAMP(3);
ALTER TABLE "Warehouse" ADD COLUMN "voiceStockOn" BOOLEAN NOT NULL DEFAULT false;

UPDATE "StoreSettings" SET "voiceStockWho" = "voiceWho", "voiceStockPractice" = "voicePractice";
UPDATE "Warehouse" SET "voiceStockOn" = "voiceOn";
