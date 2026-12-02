-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "depositPercent" INTEGER,
ADD COLUMN     "paymentPolicy" TEXT;

-- CreateTable
CREATE TABLE "PaymentAccount" (
    "id" TEXT NOT NULL,
    "mpUserId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnectedAt" TIMESTAMP(3),
    "businessId" TEXT NOT NULL,

    CONSTRAINT "PaymentAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentConnectAttempt" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "verifier" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "memberId" TEXT NOT NULL,

    CONSTRAINT "PaymentConnectAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAccount_mpUserId_key" ON "PaymentAccount"("mpUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAccount_businessId_key" ON "PaymentAccount"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentConnectAttempt_stateHash_key" ON "PaymentConnectAttempt"("stateHash");

-- CreateIndex
CREATE INDEX "PaymentConnectAttempt_memberId_idx" ON "PaymentConnectAttempt"("memberId");

-- AddForeignKey
ALTER TABLE "PaymentAccount" ADD CONSTRAINT "PaymentAccount_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentConnectAttempt" ADD CONSTRAINT "PaymentConnectAttempt_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
