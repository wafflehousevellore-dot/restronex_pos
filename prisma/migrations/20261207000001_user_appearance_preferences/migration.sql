-- Phase 62: User-level appearance preferences (Light / Dark / System, accent, density, text scale)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "appearancePreferencesJson" TEXT;
