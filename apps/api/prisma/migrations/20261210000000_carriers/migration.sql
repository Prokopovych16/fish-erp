-- Довідник перевізників + перевізник у заявці (лише додавання, дані не змінюються)
CREATE TABLE "Carrier" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "edrpou" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Carrier_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Carrier_isActive_idx" ON "Carrier"("isActive");

ALTER TABLE "Order" ADD COLUMN "carrierId" TEXT;
CREATE INDEX "Order_carrierId_idx" ON "Order"("carrierId");
ALTER TABLE "Order" ADD CONSTRAINT "Order_carrierId_fkey" FOREIGN KEY ("carrierId") REFERENCES "Carrier"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Переносимо поточного перевізника з налаштувань у довідник як перевізника за замовчуванням
INSERT INTO "Carrier" ("id", "name", "edrpou", "isDefault")
SELECT md5(random()::text || clock_timestamp()::text)::uuid::text,
       n."value",
       NULLIF((SELECT e."value" FROM "SystemSettings" e WHERE e."key" = 'carrierEdrpou'), ''),
       true
FROM "SystemSettings" n
WHERE n."key" = 'carrierName' AND btrim(n."value") <> '';
