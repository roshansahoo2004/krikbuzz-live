-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('FAN', 'ADMIN');

-- CreateEnum
CREATE TYPE "Bucket" AS ENUM ('0-5', '6-10', '11+');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('PENDING', 'SETTLED', 'VOID');

-- CreateEnum
CREATE TYPE "WicketKind" AS ENUM ('BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED', 'HIT_WICKET');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'FAN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "teamA" TEXT NOT NULL,
    "teamB" TEXT NOT NULL,
    "lastSeq" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchCycle" (
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "MatchCycle_pkey" PRIMARY KEY ("matchId","cycle")
);

-- CreateTable
CREATE TABLE "Innings" (
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "number" INTEGER NOT NULL,
    "battingTeam" TEXT NOT NULL,
    "bowlingTeam" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "Innings_pkey" PRIMARY KEY ("matchId","cycle","number")
);

-- CreateTable
CREATE TABLE "Ball" (
    "matchId" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "delivery" INTEGER NOT NULL,
    "striker" TEXT NOT NULL,
    "nonStriker" TEXT NOT NULL,
    "bowler" TEXT NOT NULL,
    "batRuns" INTEGER NOT NULL,
    "wides" INTEGER NOT NULL DEFAULT 0,
    "noBalls" INTEGER NOT NULL DEFAULT 0,
    "byes" INTEGER NOT NULL DEFAULT 0,
    "legByes" INTEGER NOT NULL DEFAULT 0,
    "isLegal" BOOLEAN NOT NULL,
    "wicketKind" "WicketKind",
    "dismissedBatter" TEXT,
    "fielder" TEXT,
    "commentary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Ball_pkey" PRIMARY KEY ("matchId","seq")
);

-- CreateTable
CREATE TABLE "Prediction" (
    "userId" UUID NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "over" INTEGER NOT NULL,
    "bucket" "Bucket" NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING',
    "actualRuns" INTEGER,
    "points" INTEGER NOT NULL DEFAULT 0,
    "settledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Prediction_pkey" PRIMARY KEY ("userId","matchId","cycle","innings","over")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" BIGSERIAL NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "userId" UUID NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_cycle_innings_over_delivery_key" ON "Ball"("matchId", "cycle", "innings", "over", "delivery");

-- CreateIndex
CREATE INDEX "Prediction_matchId_cycle_innings_over_status_idx" ON "Prediction"("matchId", "cycle", "innings", "over", "status");

-- CreateIndex
CREATE INDEX "Prediction_matchId_cycle_status_userId_points_idx" ON "Prediction"("matchId", "cycle", "status", "userId", "points");

-- CreateIndex
CREATE INDEX "ChatMessage_matchId_cycle_id_idx" ON "ChatMessage"("matchId", "cycle", "id");

-- CreateIndex
CREATE INDEX "ChatMessage_userId_createdAt_idx" ON "ChatMessage"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "MatchCycle" ADD CONSTRAINT "MatchCycle_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_matchId_cycle_fkey" FOREIGN KEY ("matchId", "cycle") REFERENCES "MatchCycle"("matchId", "cycle") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_matchId_cycle_innings_fkey" FOREIGN KEY ("matchId", "cycle", "innings") REFERENCES "Innings"("matchId", "cycle", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_matchId_cycle_innings_fkey" FOREIGN KEY ("matchId", "cycle", "innings") REFERENCES "Innings"("matchId", "cycle", "number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_matchId_cycle_fkey" FOREIGN KEY ("matchId", "cycle") REFERENCES "MatchCycle"("matchId", "cycle") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Invariants beyond Prisma's schema language.
ALTER TABLE "User" ADD CHECK ("email" = lower(btrim("email")) AND length("email") > 0);
ALTER TABLE "Match" ADD CHECK ("lastSeq" BETWEEN 0 AND 9007199254740991);
ALTER TABLE "MatchCycle" ADD CHECK ("cycle" > 0);
CREATE UNIQUE INDEX "one_active_cycle" ON "MatchCycle" ("matchId") WHERE "endedAt" IS NULL;
ALTER TABLE "Innings" ADD CHECK ("number" > 0);
CREATE UNIQUE INDEX "one_active_innings" ON "Innings" ("matchId","cycle") WHERE "endedAt" IS NULL;
ALTER TABLE "Ball"
  ADD CHECK ("seq" BETWEEN 1 AND 9007199254740991 AND "over" > 0 AND "delivery" > 0),
  ADD CHECK ("batRuns" >= 0 AND "wides" >= 0 AND "noBalls" >= 0 AND "byes" >= 0 AND "legByes" >= 0),
  ADD CHECK ("isLegal" = ("wides" = 0 AND "noBalls" = 0)),
  ADD CHECK (num_nonnulls(nullif("batRuns",0),nullif("byes",0),nullif("legByes",0),nullif("wides",0)) <= 1),
  ADD CHECK ("wides" = 0 OR "noBalls" = 0),
  ADD CHECK (("wicketKind" IS NULL) = ("dismissedBatter" IS NULL));
ALTER TABLE "Prediction"
  ADD CHECK ("over" > 0),
  ADD CHECK (
    ("status" = 'PENDING' AND "settledAt" IS NULL AND "actualRuns" IS NULL AND "points" = 0) OR
    ("status" = 'VOID' AND "settledAt" IS NOT NULL AND "actualRuns" IS NULL AND "points" = 0) OR
    ("status" = 'SETTLED' AND "settledAt" IS NOT NULL AND "actualRuns" IS NOT NULL AND "actualRuns" >= 0 AND "points" IN (0,3,10))
  );
