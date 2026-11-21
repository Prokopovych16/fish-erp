-- Оплати клієнтів: прив'язка до ФОПа (на чий рахунок надійшли кошти) + номер платіжного документа
ALTER TABLE "ClientPayment" ADD COLUMN "fopId" TEXT;
ALTER TABLE "ClientPayment" ADD COLUMN "docNumber" TEXT;

ALTER TABLE "ClientPayment" ADD CONSTRAINT "ClientPayment_fopId_fkey"
  FOREIGN KEY ("fopId") REFERENCES "Fop"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "ClientPayment_fopId_idx" ON "ClientPayment"("fopId");
