-- CreateEnum
CREATE TYPE "LoginChallengeCloseReason" AS ENUM ('confirmed', 'replaced', 'attempts_exhausted', 'user_inactive');

-- CreateTable
CREATE TABLE "LoginChallenge" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "method" "ConfirmationMethod" NOT NULL,
    "secretHash" CHAR(64) NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "closedAt" TIMESTAMP(3),
    "closeReason" "LoginChallengeCloseReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LoginChallenge_userId_idx" ON "LoginChallenge"("userId");

-- AddForeignKey
ALTER TABLE "LoginChallenge" ADD CONSTRAINT "LoginChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


CREATE UNIQUE INDEX "LoginChallenge_userId_open_key"
    ON "LoginChallenge"("userId")
    WHERE "closedAt" IS NULL;

ALTER TABLE "LoginChallenge" ADD CONSTRAINT "LoginChallenge_close_consistency_check"
    CHECK (("closedAt" IS NULL) = ("closeReason" IS NULL));
