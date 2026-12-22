"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateStoreSettingsAction } from "@/modules/settings/actions";
import type { StoreSettingsDTO } from "@/modules/settings/service";

interface StoreSettingsPanelProps {
  initialSettings: StoreSettingsDTO;
}

export default function StoreSettingsPanel({
  initialSettings,
}: StoreSettingsPanelProps) {
  const router = useRouter();
  const [storeName, setStoreName] = useState(initialSettings.storeName);
  const [branchName, setBranchName] = useState(initialSettings.branchName);
  const [address, setAddress] = useState(initialSettings.address);
  const [contact, setContact] = useState(initialSettings.contact);
  const [receiptFooter, setReceiptFooter] = useState(
    initialSettings.receiptFooter,
  );
  const [timezone, setTimezone] = useState(initialSettings.timezone);
  const [currency, setCurrency] = useState(initialSettings.currency);
  const [currencyLocked, setCurrencyLocked] = useState(
    initialSettings.currencyLocked,
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    startTransition(async () => {
      const res = await updateStoreSettingsAction({
        storeName,
        branchName,
        address,
        contact,
        receiptFooter,
        timezone,
        currency,
      });

      if (!res.ok) {
        setFeedback({ type: "error", text: res.message });
        return;
      }

      setCurrency(res.data.currency);
      setCurrencyLocked(res.data.currencyLocked);
      setFeedback({
        type: "success",
        text: "Store settings saved and audited. New receipts will use the updated snapshot.",
      });
      router.refresh();
    });
  };

  return (
    <div className="bg-white rounded-xl shadow p-6">
      <div className="mb-6">
        <h2 className="text-2xl font-semibold">Store &amp; Receipt Settings</h2>
        <p className="text-gray-500 text-sm mt-1">
          Changes apply to future receipts only; historical receipts remain
          immutable via stored snapshots.
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mb-5 rounded-lg px-4 py-3 text-sm border ${
            feedback.type === "success"
              ? "bg-green-50 border-green-200 text-green-800"
              : "bg-red-50 border-red-200 text-red-700"
          }`}>
          {feedback.text}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">Store Name</label>
            <input
              type="text"
              required
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              disabled={isPending}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label htmlFor="branch-name" className="block text-sm font-medium mb-1">ชื่อสาขา</label>
            <input
              id="branch-name"
              type="text"
              maxLength={120}
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              disabled={isPending}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Contact</label>
            <input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              disabled={isPending}
              placeholder="Phone or website"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">Address</label>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={isPending}
            placeholder="Store address"
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1">
            Receipt Footer
          </label>
          <input
            type="text"
            value={receiptFooter}
            onChange={(e) => setReceiptFooter(e.target.value)}
            disabled={isPending}
            placeholder="Thank you for shopping at Marvelle Cake"
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium mb-1">
              Timezone (IANA)
            </label>
            <input
              type="text"
              required
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              disabled={isPending}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">
              Currency{" "}
              {currencyLocked && (
                <span className="text-xs text-amber-700 font-normal">
                  (Locked after first sale)
                </span>
              )}
            </label>
            <input
              type="text"
              required
              maxLength={3}
              value={currency}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              disabled={isPending || currencyLocked}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:bg-gray-100"
            />
          </div>
        </div>

        <div className="rounded-lg bg-gray-50 border border-gray-200 px-4 py-3 text-xs text-gray-600">
          <strong>Tax Settings:</strong> Intentionally disabled in MVP until
          jurisdiction and legal tax-invoice requirements are confirmed.
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={isPending}
            className="bg-[#793E25] hover:bg-[#65321E] disabled:bg-[#793E25]/50 text-white rounded-lg px-5 py-2.5 text-sm font-medium cursor-pointer">
            {isPending ? "Saving..." : "Save Store Settings"}
          </button>
        </div>
      </form>
    </div>
  );
}
