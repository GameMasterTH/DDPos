import PosClient from "@/components/pos/PosClient";
import { requireAuth } from "@/lib/server/auth";

export default async function PosPage() {
  await requireAuth();

  return <PosClient />;
}
