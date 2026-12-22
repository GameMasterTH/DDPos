ALTER TABLE "StoreSettings" ADD COLUMN "branchName" TEXT NOT NULL DEFAULT '';

CREATE TABLE "NotificationRead" (
    "userId" TEXT NOT NULL,
    "auditId" TEXT NOT NULL,
    "readAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NotificationRead_pkey" PRIMARY KEY ("userId", "auditId"),
    CONSTRAINT "NotificationRead_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "NotificationRead_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "AuditLog"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "NotificationRead_auditId_idx" ON "NotificationRead"("auditId");
