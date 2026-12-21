-- 2026-12-21 voice ordering: the owner's own command words ("kapital" = cost). Add-only: nothing is removed or changed.
ALTER TABLE "StoreSettings" ADD COLUMN "voiceCommands" JSONB NOT NULL DEFAULT '[]';
