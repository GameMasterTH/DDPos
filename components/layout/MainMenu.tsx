import Image from "next/image";
import Link from "next/link";
import { navigation, type Feature } from "./navigation";

const storeOperations = ["shifts", "transactions", "products"] as const;
const storeManagement = ["dashboard", "reports", "promotions", "settings"] as const;

function MenuIllustration({ feature, primary = false }: { feature: Feature; primary?: boolean }) {
  return (
    <Image
      src={`/menu/${feature}.webp`}
      alt=""
      width={192}
      height={192}
      loading={primary ? "eager" : "lazy"}
      unoptimized
      className="size-14 shrink-0 object-contain sm:size-20"
    />
  );
}

function PrimaryAction({ feature }: { feature: Feature }) {
  const { href, label } = navigation[feature];

  return (
    <Link
      href={href}
      className="flex min-h-20 items-center justify-between gap-3 rounded-xl border border-border-warm bg-surface px-4 py-2.5 text-lg font-bold text-ink shadow-sm transition-colors hover:border-primary/40 hover:bg-surface-warm/40 active:bg-surface-warm sm:min-h-28 sm:px-7 sm:text-[22px]">
      <span>{label}</span>
      <MenuIllustration feature={feature} primary />
    </Link>
  );
}

function FeatureGrid({ title, features, columns }: {
  title: string;
  features: readonly Feature[];
  columns: 2 | 3;
}) {
  if (features.length === 0) return null;

  const layout = features.length === 1
    ? "max-w-44 grid-cols-1"
    : columns === 3 ? "grid-cols-3" : "max-w-[44rem] grid-cols-2";

  return (
    <section aria-label={title}>
      <ul className={`mx-auto grid w-full gap-x-1 gap-y-2 sm:gap-y-4 ${layout}`}>
        {features.map((feature) => {
          const { href, label } = navigation[feature];
          return (
            <li key={feature} className="min-w-0">
              <Link href={href} className="mx-auto flex h-full max-w-44 flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-center text-sm font-semibold text-ink transition-colors hover:bg-surface-warm/60 hover:text-primary active:bg-surface-warm sm:gap-2 sm:px-3 sm:py-3 sm:text-base">
                <MenuIllustration feature={feature} />
                <span>{label}</span>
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
        columns={3}
      />
      <FeatureGrid
        title="บริหารร้าน"
        features={storeManagement.filter((feature) => features.includes(feature))}
        columns={2}
      />
    </div>
  );
}
