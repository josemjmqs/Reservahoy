-- Cobro de pedidos (docs/plan-cobro-pedidos.md, 4a-1): un pago puede ser de
-- una reserva o de un pedido de productos, y un pedido puede quedar por pagar

-- AlterEnum
ALTER TYPE "OrderStatus" ADD VALUE 'PENDING';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "productOrderId" TEXT,
ALTER COLUMN "bookingId" DROP NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Payment_productOrderId_key" ON "Payment"("productOrderId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_productOrderId_fkey" FOREIGN KEY ("productOrderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Exactamente uno de los dos: un pago es de una reserva o de un pedido. Prisma
-- no lo expresa en el esquema
ALTER TABLE "Payment" ADD CONSTRAINT "payment_one_owner" CHECK (("bookingId" IS NULL) <> ("productOrderId" IS NULL));
