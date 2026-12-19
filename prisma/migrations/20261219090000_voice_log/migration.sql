-- 2026-12-19 Voice ordering, Phase 0 (the voice test in Settings > Voice ordering).
-- Add-only: one new table, nothing else changes. Keeps what was HEARD and READ for each voice step, never the
-- recording. Rows older than 30 days are removed by the app.

CREATE TABLE "VoiceLog" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "locationId" TEXT,
    "userId" TEXT NOT NULL,
    "screen" TEXT NOT NULL,
    "seconds" DOUBLE PRECISION,
    "mic" TEXT,
    "typed" TEXT,
    "heard" JSONB NOT NULL,
    "read" JSONB NOT NULL,
    "check" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VoiceLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VoiceLog_storeId_createdAt_idx" ON "VoiceLog"("storeId", "createdAt");

ALTER TABLE "VoiceLog" ADD CONSTRAINT "VoiceLog_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Same lock-down as every other public table.
ALTER TABLE "VoiceLog" ENABLE ROW LEVEL SECURITY;
