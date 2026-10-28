-- Additive: session revocation counter for refresh-token rotation.
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
