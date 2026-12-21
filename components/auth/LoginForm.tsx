"use client";

import { useActionState } from "react";
import { loginAction, type LoginActionState } from "@/modules/users/actions";

export default function LoginForm() {
  const [state, formAction, pending] = useActionState<
    LoginActionState,
    FormData
  >(loginAction, undefined);

  return (
    <form action={formAction} className="space-y-5">
      <div>
        <label
          htmlFor="username"
          className="mb-1.5 block text-sm font-medium text-[#30241F]">
          Username
        </label>
        <input
          id="username"
          name="username"
          type="text"
          autoComplete="username"
          required
          disabled={pending}
          className="min-h-[44px] w-full rounded-[12px] border border-[#E5DFD9] bg-[#F8F6F3] px-4 py-3 text-[#30241F] placeholder:text-[#71665F] focus:border-[#793E25] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#793E25]/25 disabled:opacity-60"
          placeholder="กรอกชื่อผู้ใช้งาน"
        />
      </div>

      <div>
        <label
          htmlFor="password"
          className="mb-1.5 block text-sm font-medium text-[#30241F]">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          disabled={pending}
          className="min-h-[44px] w-full rounded-[12px] border border-[#E5DFD9] bg-[#F8F6F3] px-4 py-3 text-[#30241F] placeholder:text-[#71665F] focus:border-[#793E25] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#793E25]/25 disabled:opacity-60"
          placeholder="กรอกรหัสผ่าน"
        />
      </div>

      {state?.error && (
        <div
          role="alert"
          className="rounded-[12px] border border-[#A32F35]/25 bg-[#FBE8E8] px-4 py-3 text-sm font-medium text-[#A32F35]">
          {state.error}
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="min-h-[48px] w-full cursor-pointer rounded-[12px] bg-[#793E25] py-3 font-semibold text-white transition-colors hover:bg-[#65321E] disabled:cursor-not-allowed disabled:opacity-60">
        {pending ? "Signing in..." : "Sign In"}
      </button>
    </form>
  );
}
