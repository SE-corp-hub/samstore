-- 2026-12-25 stock voice: saving after a spoken "Yes, move", and the "by voice" mark on a move.
-- Add-only: nothing is removed. Saving starts in practice (asks and listens, saves nothing) until the owner turns it on.
ALTER TABLE "StoreSettings" ADD COLUMN "voiceStockSave" TEXT NOT NULL DEFAULT 'practice';
ALTER TABLE "StockTransfer" ADD COLUMN "byVoice" BOOLEAN NOT NULL DEFAULT false;
