-- 2026-12-22 One price list at the counter (Sam Store gap plan, step 3). Add-only: nothing is removed or changed.

-- SE Corp Hub's prices for the Page that sells from a location. No row = this store's own prices only.
CREATE TABLE "HubPriceList" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "wholesaleFrom" INTEGER,
    "discountFrom" INTEGER,
    "items" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HubPriceList_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "HubPriceList_storeId_warehouseId_key" ON "HubPriceList"("storeId", "warehouseId");
ALTER TABLE "HubPriceList" ADD CONSTRAINT "HubPriceList_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HubPriceList" ADD CONSTRAINT "HubPriceList_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HubPriceList" ENABLE ROW LEVEL SECURITY;

-- "Reseller" or "Suki", as SE Corp Hub knows the customer. NULL = neither.
ALTER TABLE "StoreCustomer" ADD COLUMN "hubTag" TEXT;
