-- CreateTable
CREATE TABLE "BookingProduct" (
    "bookingId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,

    CONSTRAINT "BookingProduct_pkey" PRIMARY KEY ("bookingId","position")
);

-- CreateIndex
CREATE INDEX "BookingProduct_productId_idx" ON "BookingProduct"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "BookingProduct_bookingId_productId_key" ON "BookingProduct"("bookingId", "productId");

-- AddForeignKey
ALTER TABLE "BookingProduct" ADD CONSTRAINT "BookingProduct_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingProduct" ADD CONSTRAINT "BookingProduct_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
