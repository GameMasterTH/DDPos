import ShiftsClient from "@/components/shifts/ShiftsClient";
import { requireAuth } from "@/lib/server/auth";
import { db } from "@/lib/server/db";
import { listShifts } from "@/modules/shifts/service";

export default async function ShiftsPage() {
  const session = await requireAuth();
  const data = await listShifts(db, session.user, { page: 1, pageSize: 20 });

  return (
    <ShiftsClient
      activeShift={data.activeShift}
      shifts={data.items}
      totalCount={data.totalCount}
      userRole={session.user.role}
    />
  );
}
