import MainMenu from "@/components/layout/MainMenu";
import { requireAuth } from "@/lib/server/auth";
import { getAvailableFeatures } from "@/lib/server/navigation";

export default async function HomePage() {
  const { user } = await requireAuth();

  return <MainMenu features={getAvailableFeatures(user)} />;
}
