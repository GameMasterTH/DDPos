BEGIN;

-- CreateTable
CREATE TABLE "LineEvent" (
    "eventId" TEXT NOT NULL,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "orderId" TEXT,

    CONSTRAINT "LineEvent_pkey" PRIMARY KEY ("eventId")
);

-- CreateTable
CREATE TABLE "LineRoute" (
    "orderId" TEXT NOT NULL,
    "encryptedId" TEXT NOT NULL,

    CONSTRAINT "LineRoute_pkey" PRIMARY KEY ("orderId")
);

-- CreateTable
CREATE TABLE "LineNotice" (
    "orderId" TEXT NOT NULL,
    "retryKey" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "firstAttemptAt" TIMESTAMPTZ(3),
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',

    CONSTRAINT "LineNotice_pkey" PRIMARY KEY ("orderId")
);

-- CreateIndex
CREATE UNIQUE INDEX "LineEvent_orderId_key" ON "LineEvent"("orderId");

-- CreateIndex
CREATE INDEX "LineEvent_status_receivedAt_idx" ON "LineEvent"("status", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LineNotice_retryKey_key" ON "LineNotice"("retryKey");

-- CreateIndex
CREATE INDEX "LineNotice_status_nextAttemptAt_idx" ON "LineNotice"("status", "nextAttemptAt");

-- AddForeignKey
ALTER TABLE "LineEvent" ADD CONSTRAINT "LineEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineRoute" ADD CONSTRAINT "LineRoute_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LineNotice" ADD CONSTRAINT "LineNotice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "User" ADD CONSTRAINT "line_simulation_noninteractive"
CHECK (id <> 'line-simulation-system' OR
  (NOT active AND role = 'CASHIER' AND "passwordHash" = 'DISABLED' AND username = 'line-simulation-system'));

ALTER TABLE "LineEvent" ADD CONSTRAINT "line_event_state" CHECK (
  ("eventId" ~ '^SIM-[A-Za-z0-9_-]{1,64}$') AND
  ((status='PENDING' AND payload IS NOT NULL AND "orderId" IS NULL) OR
   (status='DRAFTED' AND payload IS NULL AND "orderId" IS NOT NULL) OR
   (status='REJECTED' AND payload IS NULL AND "orderId" IS NULL))
);
ALTER TABLE "LineNotice" ADD CONSTRAINT "line_notice_state" CHECK (
  status IN ('PENDING','SENDING','ACCEPTED','FAILED') AND
  ((attempts=0 AND "firstAttemptAt" IS NULL) OR (attempts>0 AND "firstAttemptAt" IS NOT NULL))
);
COMMIT;
