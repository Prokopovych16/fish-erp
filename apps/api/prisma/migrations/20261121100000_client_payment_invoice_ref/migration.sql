-- Оплати клієнтів: необов'язкове посилання на накладну(і), за яку оплата (вільний текст, напр. "46, 93")
ALTER TABLE "ClientPayment" ADD COLUMN "invoiceRef" TEXT;
