ALTER TABLE "Innings" ADD COLUMN "summary" JSONB;
CREATE TABLE "AiJob" (
    "matchId" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "kind" TEXT NOT NULL CHECK ("kind" IN ('commentary','summary')),
    "dueAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
    "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending','done','failed')),
    CONSTRAINT "AiJob_pkey" PRIMARY KEY ("matchId","seq","kind"),
    CONSTRAINT "AiJob_matchId_seq_fkey" FOREIGN KEY ("matchId","seq") REFERENCES "Ball"("matchId","seq") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AiJob_status_kind_dueAt_idx" ON "AiJob"("status","kind","dueAt");
