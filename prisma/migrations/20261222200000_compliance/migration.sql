-- What was sold is copied onto the bill line, so editing a product cannot change old invoices or returns.
ALTER TABLE "SaleItem" ADD COLUMN "productName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "hsn" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "packSize" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "schedule" "Schedule" NOT NULL DEFAULT 'NONE';
UPDATE "SaleItem" si SET "productName" = p."name", "hsn" = p."hsn", "packSize" = p."packSize", "schedule" = p."schedule"
  FROM "Batch" b JOIN "Product" p ON p."id" = b."productId" WHERE b."id" = si."batchId";

ALTER TABLE "Sale" ADD COLUMN "customerGstin" TEXT NOT NULL DEFAULT '', ADD COLUMN "placeOfSupply" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Doctor" ADD COLUMN "address" TEXT NOT NULL DEFAULT '';

ALTER TABLE "H1Entry" ADD COLUMN "doctorAddress" TEXT NOT NULL DEFAULT '', ADD COLUMN "saleItemId" TEXT;
UPDATE "H1Entry" h SET "saleItemId" = si."id"
  FROM "SaleItem" si JOIN "Batch" b ON b."id" = si."batchId"
  WHERE si."saleId" = h."saleId" AND b."batchNo" = h."batchNo" AND si."productName" = h."productName" AND si."qty" = h."qty";
ALTER TABLE "H1Entry" ADD CONSTRAINT "H1Entry_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "SaleItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
