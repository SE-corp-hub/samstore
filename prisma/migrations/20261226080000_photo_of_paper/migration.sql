-- 2026-12-26 Photo of paper: a photo of a receipt, a count sheet, a slip or a notebook page fills a form, a person checks and signs.
-- Add-only: nothing is removed or changed. Every store starts with it off.
-- AlterTable
ALTER TABLE "StoreSettings" ADD COLUMN     "photoPair" TEXT,
ADD COLUMN     "photoPairAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Warehouse" ADD COLUMN     "photoPaper" TEXT NOT NULL DEFAULT 'off';

-- AlterTable
ALTER TABLE "StockIn" ADD COLUMN     "paperDate" TEXT,
ADD COLUMN     "paperKey" TEXT,
ADD COLUMN     "paperNo" TEXT,
ADD COLUMN     "undoneAt" TIMESTAMP(3),
ADD COLUMN     "undoneById" TEXT;

-- CreateTable
CREATE TABLE "PaperScan" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "status" TEXT NOT NULL DEFAULT 'READING',
    "photoHash" TEXT,
    "paperNo" TEXT,
    "paperDate" TEXT,
    "supplierId" TEXT,
    "partyName" TEXT,
    "read" JSONB,
    "check" JSONB,
    "kept" JSONB,
    "notes" JSONB NOT NULL DEFAULT '[]',
    "asks" JSONB NOT NULL DEFAULT '[]',
    "docs" JSONB NOT NULL DEFAULT '[]',
    "documentType" TEXT,
    "documentId" TEXT,
    "documentNo" TEXT,
    "different" BOOLEAN NOT NULL DEFAULT false,
    "wrongGreen" INTEGER NOT NULL DEFAULT 0,
    "practice" BOOLEAN NOT NULL DEFAULT false,
    "checkingById" TEXT,
    "checkingAt" TIMESTAMP(3),
    "savingAt" TIMESTAMP(3),
    "takenById" TEXT NOT NULL,
    "savedById" TEXT,
    "savedAt" TIMESTAMP(3),
    "undoneById" TEXT,
    "undoneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaperPhoto" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "paperId" TEXT,
    "testId" TEXT,
    "page" INTEGER NOT NULL DEFAULT 1,
    "hash" TEXT NOT NULL,
    "big" BYTEA,
    "small" BYTEA NOT NULL,
    "tiny" BYTEA,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaperPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaperTest" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "trap" TEXT,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "truth" JSONB,
    "photoSeconds" INTEGER,
    "typingSeconds" INTEGER,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperTest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaperScan_storeId_locationId_status_createdAt_idx" ON "PaperScan"("storeId", "locationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PaperScan_storeId_supplierId_paperNo_idx" ON "PaperScan"("storeId", "supplierId", "paperNo");

-- CreateIndex
CREATE UNIQUE INDEX "PaperScan_storeId_photoHash_key" ON "PaperScan"("storeId", "photoHash");

-- CreateIndex
CREATE INDEX "PaperPhoto_storeId_createdAt_idx" ON "PaperPhoto"("storeId", "createdAt");

-- CreateIndex
CREATE INDEX "PaperPhoto_paperId_page_idx" ON "PaperPhoto"("paperId", "page");

-- CreateIndex
CREATE INDEX "PaperPhoto_testId_idx" ON "PaperPhoto"("testId");

-- CreateIndex
CREATE UNIQUE INDEX "PaperTest_storeId_number_key" ON "PaperTest"("storeId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "StockIn_paperKey_key" ON "StockIn"("paperKey");

-- AddForeignKey
ALTER TABLE "PaperScan" ADD CONSTRAINT "PaperScan_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperScan" ADD CONSTRAINT "PaperScan_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperPhoto" ADD CONSTRAINT "PaperPhoto_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperPhoto" ADD CONSTRAINT "PaperPhoto_paperId_fkey" FOREIGN KEY ("paperId") REFERENCES "PaperScan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperPhoto" ADD CONSTRAINT "PaperPhoto_testId_fkey" FOREIGN KEY ("testId") REFERENCES "PaperTest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaperTest" ADD CONSTRAINT "PaperTest_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Only the app's own server reads these tables.
ALTER TABLE "PaperScan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaperPhoto" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PaperTest" ENABLE ROW LEVEL SECURITY;
