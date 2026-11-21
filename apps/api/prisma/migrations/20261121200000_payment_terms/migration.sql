-- Відтермінування оплати для клієнта (к-ть днів) + відмітка оплати накладної
ALTER TABLE "Client" ADD COLUMN "paymentDelayDays" INTEGER;
ALTER TABLE "Order" ADD COLUMN "paidAt" TIMESTAMP(3);
