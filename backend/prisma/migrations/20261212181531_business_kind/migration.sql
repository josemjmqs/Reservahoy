-- CreateEnum
CREATE TYPE "BusinessKind" AS ENUM ('HAIR', 'BEAUTY', 'DENTAL', 'MECHANIC', 'COURTS', 'OTHER');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "kind" "BusinessKind" NOT NULL DEFAULT 'OTHER';
