CREATE TABLE "PushDevice" (
    "id" UUID NOT NULL PRIMARY KEY,
    "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "endpoint" VARCHAR(2048) NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "team" TEXT NOT NULL CHECK ("team" IN ('IND', 'AUS', 'ALL')),
    "lastSeq" BIGINT NOT NULL CHECK ("lastSeq" >= 0),
    "pending" BIGINT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "dueAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease" UUID
);
CREATE UNIQUE INDEX "PushDevice_endpoint_key" ON "PushDevice"("endpoint");
CREATE INDEX "PushDevice_userId_idx" ON "PushDevice"("userId");
CREATE INDEX "PushDevice_dueAt_idx" ON "PushDevice"("dueAt");
CREATE INDEX "Ball_recent_wickets" ON "Ball" ("matchId","createdAt" DESC) WHERE "wicketKind" IS NOT NULL;
