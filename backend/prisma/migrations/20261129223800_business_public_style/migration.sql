-- CreateEnum
CREATE TYPE "PublicStyle" AS ENUM ('CLASSIC', 'SHOWCASE');

-- AlterTable
ALTER TABLE "Business" ADD COLUMN     "publicStyle" "PublicStyle" NOT NULL DEFAULT 'CLASSIC';
