import { redirect } from "next/navigation";
import { getSession } from "@/lib/server/auth";
import { defaultLandingPathForRole } from "@/lib/server/authorization";

export default async function Home() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  redirect(defaultLandingPathForRole(session.user.role));
}
