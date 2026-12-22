-- 2026-12-22 One reward for every suki (Sam Store gap plan, step 5). Add-only: nothing is removed or changed.

-- Off = customers earn no new points (the suki card is the reward). The points they have stay, and can still be used.
ALTER TABLE "StoreSettings" ADD COLUMN "loyaltyOn" BOOLEAN NOT NULL DEFAULT true;
