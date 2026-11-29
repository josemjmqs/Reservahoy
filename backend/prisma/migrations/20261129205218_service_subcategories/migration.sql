-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "subcategories" TEXT[] DEFAULT ARRAY[]::TEXT[];
