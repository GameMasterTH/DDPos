"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock, Save, Store } from "lucide-react";
import { inputStyle, labelStyle, panelStyle, primaryButton } from "@/components/ui/styles";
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
      try {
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
      } catch {
        setFeedback({ type: "error", text: "Could not save store settings. Please try again." });
      }
    });
  };

  return (
    <section aria-labelledby="store-settings-heading" className={panelStyle}>
      <header className="flex items-start gap-3 border-b border-border-warm px-4 py-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-surface-warm text-primary">
          <Store size={17} aria-hidden />
        </span>
        <div>
          <h2 id="store-settings-heading" className="font-semibold">Store &amp; Receipt Settings</h2>
          <p className="mt-0.5 text-sm text-muted">Changes apply to future receipts.</p>
        </div>
      </header>

      <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelStyle}>
            Store Name
            <input
              type="text"
              autoComplete="organization"
              required
              value={storeName}
              onChange={(e) => setStoreName(e.target.value)}
              disabled={isPending}
              className={inputStyle}
            />
          </label>

          <label className={labelStyle}>
            ชื่อสาขา
            <input
              type="text"
              maxLength={120}
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              disabled={isPending}
              className={inputStyle}
            />
          </label>

          <label className={labelStyle}>
            Contact
            <input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              disabled={isPending}
              placeholder="Phone or website"
              className={inputStyle}
            />
          </label>
        </div>

        <label className={labelStyle}>
          Address
          <input
            type="text"
            autoComplete="street-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={isPending}
            placeholder="Store address"
            className={inputStyle}
          />
        </label>

        <label className={labelStyle}>
          Receipt Footer
          <input
            type="text"
            value={receiptFooter}
            onChange={(e) => setReceiptFooter(e.target.value)}
            disabled={isPending}
            placeholder="Thank you for shopping at Marvelle Cake"
            className={inputStyle}
          />
        </label>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelStyle}>
            Timezone (IANA)
            <input
              type="text"
              required
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              disabled={isPending}
              className={inputStyle}
            />
          </label>

          <div>
            <label className={labelStyle}>
              Currency
              <input
                type="text"
                required
                maxLength={3}
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                disabled={isPending || currencyLocked}
                aria-describedby={currencyLocked ? "currency-lock-note" : undefined}
                className={inputStyle}
              />
            </label>
            {currencyLocked && (
              <p id="currency-lock-note" className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-warning">
                <Lock size={13} aria-hidden /> Locked after first sale
              </p>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border-warm bg-canvas px-3 py-2.5 text-xs text-muted">
          <p className="font-semibold text-ink">Tax Settings</p>
          <p className="mt-0.5">Unavailable until tax-invoice requirements are confirmed.</p>
        </div>

        {feedback && (
          <p role={feedback.type === "error" ? "alert" : "status"}
            className={`rounded-lg px-3 py-2.5 text-sm ${
              feedback.type === "error" ? "bg-danger-bg text-danger" : "bg-success-bg text-success"
            }`}>
            {feedback.text}
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isPending}
            className={`${primaryButton} min-h-11 w-full sm:w-auto`}>
            <Save size={16} aria-hidden />
            {isPending ? "Saving..." : "Save Store Settings"}
          </button>
        </div>
      </form>
    </section>
  );
}
