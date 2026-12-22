-- 2026-12-23 The web shop and the Sales agent sign-in are closed: SE Corp Hub takes those orders now
-- (Sam Store gap plan, gaps 26 and 29). No table or column changes. Nothing is deleted: the owner opens either
-- one again in Settings, Online shop and agents.

-- The web shop: its link is switched off, like "Switch the old link off" in Settings.
UPDATE "PublicStoreLink" SET "status" = 'REVOKED', "revokedAt" = now() WHERE "status" = 'ACTIVE';

-- The Sales agent sign-in: the role is refused in both sets of rights it has (auth/role-permissions.ts).
INSERT INTO "RolePermission" ("id", "storeId", "role", "key", "allowed", "updatedAt")
SELECT gen_random_uuid()::text, s."id", 'SALES_AGENT', k."key", false, now()
  FROM "Store" s CROSS JOIN (VALUES ('VIEW'), ('VIEW_OR_STOCK')) AS k("key")
ON CONFLICT ("storeId", "role", "key") DO UPDATE SET "allowed" = false, "updatedAt" = now();
