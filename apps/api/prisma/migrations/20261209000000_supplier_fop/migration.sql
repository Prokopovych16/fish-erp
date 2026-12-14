-- Постачальники: прив'язка накладних і виплат до ФОПа + реквізити платіжки (як у оплат клієнтів).
-- Лише нові необов'язкові колонки — наявні дані не змінюються.
ALTER TABLE "SupplierInvoice" ADD COLUMN "fopId" TEXT;
ALTER TABLE "SupplierInvoice" ADD CONSTRAINT "SupplierInvoice_fopId_fkey"
  FOREIGN KEY ("fopId") REFERENCES "Fop"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "SupplierInvoice_fopId_idx" ON "SupplierInvoice"("fopId");

ALTER TABLE "SupplierPayment" ADD COLUMN "fopId" TEXT;
ALTER TABLE "SupplierPayment" ADD COLUMN "docNumber" TEXT;
ALTER TABLE "SupplierPayment" ADD COLUMN "invoiceRef" TEXT;
ALTER TABLE "SupplierPayment" ADD CONSTRAINT "SupplierPayment_fopId_fkey"
  FOREIGN KEY ("fopId") REFERENCES "Fop"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "SupplierPayment_fopId_idx" ON "SupplierPayment"("fopId");
