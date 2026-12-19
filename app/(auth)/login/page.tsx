import { redirect } from "next/navigation";
import LoginForm from "@/components/auth/LoginForm";
import { getSession } from "@/lib/server/auth";
import { defaultLandingPathForRole } from "@/lib/server/authorization";

export default async function LoginPage() {
  const session = await getSession();
  if (session) {
    redirect(defaultLandingPathForRole(session.user.role));
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-100 p-6">
      <div className="w-full max-w-md bg-white rounded-xl shadow-md p-8">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-blue-600">Marvelle POS</h1>
          <p className="text-gray-500 mt-2">
            Sign in with your cashier or manager account
          </p>
        </div>

        <LoginForm />
      </div>
    </div>
  );
}
