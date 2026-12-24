import Image from "next/image";
import Link from "next/link";
import { navigation, type Feature } from "./navigation";
import styles from "./MainMenu.module.css";

const storeOperations = ["shifts", "transactions", "orders", "products", "ingredients", "recipes", "production"] as const;
const storeManagement = ["dashboard", "reports", "promotions", "settings"] as const;
const primaryDescriptions: Partial<Record<Feature, string>> = {
  pos: "ขายสินค้าหน้าร้าน",
  receiving: "จัดการรับสินค้าและสต็อก",
  shifts: "เปิดกะ ปิดกะ และตรวจยอด",
};

function MenuIllustration({ feature, primary = false }: { feature: Feature; primary?: boolean }) {
  if (feature === "ingredients" || feature === "recipes" || feature === "production" || feature === "orders") {
    const Icon = navigation[feature].icon;
    return <Icon aria-hidden className={`${styles.featureIcon} text-primary`} strokeWidth={1.5} />;
  }
  return (
    <Image
      src={`/menu/${feature}.webp`}
      alt=""
      width={192}
      height={192}
      loading={primary ? "eager" : "lazy"}
      unoptimized
      className={`shrink-0 object-contain ${primary ? styles.primaryIcon : styles.featureIcon}`}
    />
  );
}

function PrimaryAction({ feature }: { feature: Feature }) {
  const { href, label } = navigation[feature];

  return (
    <Link
      href={href}
      className={`${styles.primary} ${feature === "receiving" ? styles.receiving : ""} flex items-center justify-between gap-2 border border-border-warm font-bold text-ink sm:gap-4`}>
      <span className="min-w-0 leading-tight">
        <span className="block">{label}</span>
        <span className={`${styles.subtitle} mt-1 block font-medium text-muted`}>{primaryDescriptions[feature]}</span>
      </span>
      <MenuIllustration feature={feature} primary />
    </Link>
  );
}

function FeatureGrid({ features }: { features: readonly Feature[] }) {
  if (features.length === 0) return null;

  const mobileRemainder = features.length % 3;
  const mobileStart = ["", "max-lg:col-start-3", "max-lg:col-start-2"][mobileRemainder];
  const desktopGrid = features.length > 10 ? "lg:grid-cols-12" : features.length > 8 ? "lg:grid-cols-10" : "lg:grid-cols-8";

  return (
    <section aria-label="เมนูรอง">
      <ul className={`${styles.featureGrid} mx-auto grid w-full grid-cols-6 ${desktopGrid}`}>
        {features.map((feature, index) => {
          const { href, label } = navigation[feature];
          return (
            <li key={feature} className={`col-span-2 min-w-0 ${index === features.length - mobileRemainder ? mobileStart : ""} ${features.length === 1 ? "lg:col-start-4" : features.length === 2 && index === 0 ? "lg:col-start-3" : ""}`}>
              <Link href={href} className={`${styles.feature} flex h-full min-h-11 flex-col items-center justify-center gap-1 border border-border-warm bg-surface px-1 py-1.5 text-center font-bold leading-tight text-ink sm:px-3`}>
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
  const secondary = [...storeOperations, ...storeManagement].filter((feature) =>
    features.includes(feature) && !primary.includes(feature),
  );

  return (
    <div className={`${styles.hub} mx-auto flex min-h-full w-full max-w-[100rem] flex-col px-4 sm:px-6 lg:px-8`}>
      <div className={`${styles.content} flex flex-col lg:my-auto`}>
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl lg:sr-only">เมนูหลัก</h1>
        <section aria-label="เมนูใช้งานหลัก" className={`${styles.primaryGrid} mx-auto grid w-full gap-2.5 sm:grid-cols-2 lg:gap-5`}>
          {primary.filter((feature) => features.includes(feature)).map((feature) => (
            <PrimaryAction key={feature} feature={feature} />
          ))}
        </section>
        <FeatureGrid features={secondary} />
      </div>
    </div>
  );
}
