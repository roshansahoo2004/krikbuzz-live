-- Keep overflow on the immutable delivery until a worker has capacity.
ALTER TABLE "Ball" ADD COLUMN "deferred" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "Ball_deferred_idx" ON "Ball" ("matchId", "seq") WHERE "deferred";
