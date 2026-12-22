ALTER TABLE "Sale" ADD COLUMN "requestId" TEXT;
CREATE UNIQUE INDEX "Sale_requestId_key" ON "Sale"("requestId");
