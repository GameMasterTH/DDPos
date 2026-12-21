import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { navigation, type Feature } from "./navigation";

const storeOperations = ["shifts", "transactions", "products"] as const;
const storeManagement = ["dashboard", "reports", "promotions", "settings"] as const;

const descriptions: Record<Feature, string> = {
  pos: "ขายสินค้าและชำระเงิน",
  receiving: "สต็อกสินค้า เอกสารรับเข้า และผู้จำหน่าย",
  shifts: "เปิดกะ ปิดกะ และบันทึกเงินสด",
  transactions: "ค้นหารายการขายและใบเสร็จ",
  products: "จัดการรายการสินค้าและหมวดหมู่",
  dashboard: "ดูยอดขายวันนี้และสถานะสต็อก",
  reports: "ดูรายงานตามช่วงเวลาและส่งออก CSV",
  promotions: "สร้างและจัดการโปรโมชัน",
  settings: "ข้อมูลร้าน ใบเสร็จ และบัญชีพนักงาน",
};

function PrimaryAction({ feature }: { feature: Feature }) {
  const { href, label, icon: Icon } = navigation[feature];
  const isPos = feature === "pos";

  return (
    <Link
      href={href}
      className={`flex min-h-28 items-center justify-between gap-3 rounded-2xl border px-4 py-4 shadow-sm transition-colors sm:min-h-36 sm:px-6 ${
        isPos
          ? "border-primary bg-primary text-white hover:bg-primary-hover"
          : "border-border-warm bg-surface text-ink hover:border-primary/40 hover:bg-canvas"
      }`}>
      <div className="min-w-0">
        <span className="flex items-center gap-2 text-lg font-bold sm:text-2xl">
          {label}
          <ArrowUpRight size={16} aria-hidden="true" className="shrink-0 opacity-70" />
        </span>
        <span className={`mt-1 block text-sm ${isPos ? "text-white/90" : "text-muted"}`}>
          {descriptions[feature]}
        </span>
      </div>
      <span className={`flex size-14 shrink-0 items-center justify-center rounded-2xl sm:size-[72px] ${isPos ? "bg-white/15 text-white" : "bg-surface-warm text-primary"}`}>
        <Icon aria-hidden="true" strokeWidth={1.6} className="size-7 sm:size-9" />
      </span>
    </Link>
  );
}

function FeatureGrid({ title, features, columns }: {
  title: string;
  features: readonly Feature[];
  columns: string;
}) {
  if (features.length === 0) return null;

  return (
    <section>
      <h2 className="mb-2.5 text-base font-bold text-ink sm:text-lg">{title}</h2>
      <ul className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${columns}`}>
        {features.map((feature) => {
          const { href, label, icon: Icon } = navigation[feature];
          return (
            <li key={feature} className="min-w-0">
              <Link href={href} className="group flex h-full flex-col items-start gap-2.5 rounded-2xl border border-border-warm bg-surface p-3 shadow-sm transition-colors hover:border-primary/40 hover:bg-canvas sm:p-4">
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-warm text-primary">
                    <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-muted transition-colors group-hover:text-primary" />
                </div>
                <div>
                  <span className="block text-sm font-semibold text-ink sm:text-base">{label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">{descriptions[feature]}</span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default function MainMenu({ features }: { features: readonly Feature[] }) {
  const primary: readonly Feature[] = features.includes("receiving") ? ["pos", "receiving"] : ["pos", "shifts"];

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 sm:gap-6 sm:px-6 sm:py-8">
      <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">เมนูหลัก</h1>
      <section aria-label="เมนูใช้งานหลัก" className="grid gap-2.5 sm:grid-cols-2 sm:gap-3">
        {primary.filter((feature) => features.includes(feature)).map((feature) => (
          <PrimaryAction key={feature} feature={feature} />
        ))}
      </section>
      <FeatureGrid
        title="งานหน้าร้าน"
        features={storeOperations.filter((feature) => features.includes(feature) && !primary.includes(feature))}
        columns="sm:grid-cols-3"
      />
      <FeatureGrid
        title="บริหารร้าน"
        features={storeManagement.filter((feature) => features.includes(feature))}
        columns="lg:grid-cols-4"
      />
    </div>
  );
}
