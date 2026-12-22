-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN "client" TEXT NOT NULL DEFAULT 'web';
