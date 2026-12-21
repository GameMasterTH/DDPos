import { redirect } from "next/navigation";
import BrandMark from "@/components/layout/BrandMark";
import LoginForm from "@/components/auth/LoginForm";
import { getSession } from "@/lib/server/auth";
import { defaultLandingPathForRole } from "@/lib/server/authorization";

export default async function LoginPage() {
  const session = await getSession();
  if (session) {
    redirect(defaultLandingPathForRole(session.user.role));
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-[#F8F6F3] bg-[url('/bg.png')] bg-cover bg-center bg-no-repeat p-4 sm:p-6">
      <div className="w-full max-w-md overflow-hidden rounded-[20px] border border-[#E5DFD9] bg-white shadow-[0_8px_30px_rgb(48_36_31/8%)]">
        <div className="bg-[#694B3F] px-8 py-7 text-center text-[#FFF8F2]">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-[16px] bg-white/15">
            <BrandMark size={38} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Marvelle POS
          </h1>
          <p className="mt-1.5 text-sm text-[#FFF8F2]/85">
            เข้าสู่ระบบด้วยบัญชีแคชเชียร์หรือผู้จัดการร้าน
          </p>
        </div>

        <div className="p-6 sm:p-8">
          <LoginForm />
        </div>
      </div>
    </div>
  );
}
