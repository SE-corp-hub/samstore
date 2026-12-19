-- 2026-12-19 voice ordering on POS, Pre-order, Products and Inventory (add-only: nothing is removed or changed).

-- Who may use Speak, practice mode, and which AI reads (Settings > Voice ordering).
ALTER TABLE "StoreSettings" ADD COLUMN "voiceWho" TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE "StoreSettings" ADD COLUMN "voicePractice" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreSettings" ADD COLUMN "voiceMode" TEXT NOT NULL DEFAULT 'learning';
ALTER TABLE "StoreSettings" ADD COLUMN "voiceSwitchedAt" TIMESTAMP(3);

-- Speak on or off per store (starts off).
ALTER TABLE "Warehouse" ADD COLUMN "voiceOn" BOOLEAN NOT NULL DEFAULT false;

-- Other names sellers say for a rice or a customer.
ALTER TABLE "Product" ADD COLUMN "alsoCalled" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "StoreCustomer" ADD COLUMN "nicknames" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Words learned from sellers' fixes, waiting for the owner's Yes or No.
CREATE TABLE "VoiceWord" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "word" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting',
    "count" INTEGER NOT NULL DEFAULT 1,
    "lastSaid" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedBy" TEXT,
    CONSTRAINT "VoiceWord_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "VoiceWord_storeId_kind_word_targetId_key" ON "VoiceWord"("storeId", "kind", "word", "targetId");
CREATE INDEX "VoiceWord_storeId_status_idx" ON "VoiceWord"("storeId", "status");
ALTER TABLE "VoiceWord" ADD CONSTRAINT "VoiceWord_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "VoiceWord" ENABLE ROW LEVEL SECURITY;
