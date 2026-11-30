-- 2026-11-30 Products: hide a rice at chosen stores, and Delete with "Bring back".
-- Add-only: no rows = every rice shows at every store, exactly as before.

-- 1. A rice hidden at one store (no row = it shows there).
CREATE TABLE "ProductHiddenAt" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "hiddenById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductHiddenAt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProductHiddenAt_storeId_productId_warehouseId_key"
  ON "ProductHiddenAt"("storeId", "productId", "warehouseId");
CREATE INDEX "ProductHiddenAt_storeId_warehouseId_idx" ON "ProductHiddenAt"("storeId", "warehouseId");

ALTER TABLE "ProductHiddenAt" ADD CONSTRAINT "ProductHiddenAt_storeId_fkey"
  FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductHiddenAt" ADD CONSTRAINT "ProductHiddenAt_storeId_productId_fkey"
  FOREIGN KEY ("storeId", "productId") REFERENCES "Product"("storeId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProductHiddenAt" ADD CONSTRAINT "ProductHiddenAt_warehouseId_fkey"
  FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same lock-down as every other public table.
ALTER TABLE "ProductHiddenAt" ENABLE ROW LEVEL SECURITY;

-- 2. Deleted rice (Products → Delete): gone from every screen, past sales keep it.
ALTER TABLE "Product" ADD COLUMN "deletedAt" TIMESTAMP(3), ADD COLUMN "deletedById" TEXT;
