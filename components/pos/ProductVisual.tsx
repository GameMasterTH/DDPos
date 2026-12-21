"use client";

import { useState } from "react";
import {
  CakeSlice,
  Coffee,
  Cookie,
  Croissant,
  CupSoda,
  Gift,
  Sparkles,
  Utensils,
} from "lucide-react";

interface ProductVisualProps {
  category: string;
  name: string;
  isBundle?: boolean;
  imageUrl?: string | null;
  size: "card" | "thumb";
}

function resolveCategoryVisual(category: string, isBundle?: boolean) {
  if (isBundle) {
    return {
      Icon: Gift,
      bg: "bg-[#F5E6DC]",
      iconColor: "text-[#793E25]",
      accent: "bg-[#E9CBB6]/60",
    };
  }

  const key = category.trim().toLowerCase();

  if (
    key.includes("bread") ||
    key.includes("croissant") ||
    key.includes("pastry") ||
    key.includes("bun") ||
    key.includes("roll") ||
    key.includes("ขนมปัง") ||
    key.includes("ครัวซอง") ||
    key.includes("เบเกอรี่") ||
    key.includes("พาย")
  ) {
    return {
      Icon: Croissant,
      bg: "bg-[#FBF0E4]",
      iconColor: "text-[#99500F]",
      accent: "bg-[#F0D6B8]/70",
    };
  }

  if (
    key.includes("cake") ||
    key.includes("brownie") ||
    key.includes("tart") ||
    key.includes("cheese") ||
    key.includes("muffin") ||
    key.includes("chiffon") ||
    key.includes("เค้ก") ||
    key.includes("บราวนี่") ||
    key.includes("มัฟฟิน") ||
    key.includes("ชิฟฟ่อน")
  ) {
    return {
      Icon: CakeSlice,
      bg: "bg-[#F6E8E2]",
      iconColor: "text-[#793E25]",
      accent: "bg-[#E8C8BC]/60",
    };
  }

  if (
    key.includes("cookie") ||
    key.includes("biscuit") ||
    key.includes("cracker") ||
    key.includes("คุกกี้") ||
    key.includes("บิสกิต")
  ) {
    return {
      Icon: Cookie,
      bg: "bg-[#F7ECDD]",
      iconColor: "text-[#7D4B22]",
      accent: "bg-[#EAD0AE]/65",
    };
  }

  if (
    key.includes("coffee") ||
    key.includes("latte") ||
    key.includes("tea") ||
    key.includes("espresso") ||
    key.includes("drink") ||
    key.includes("beverage") ||
    key.includes("กาแฟ") ||
    key.includes("ชา") ||
    key.includes("เครื่องดื่ม")
  ) {
    return {
      Icon: key.includes("drink") || key.includes("beverage") || key.includes("เครื่องดื่ม")
        ? CupSoda
        : Coffee,
      bg: "bg-[#EFEAE5]",
      iconColor: "text-[#694B3F]",
      accent: "bg-[#DDD1C6]/70",
    };
  }

  if (key.includes("snack") || key.includes("dessert") || key.includes("ของหวาน")) {
    return {
      Icon: Sparkles,
      bg: "bg-[#F6ECE4]",
      iconColor: "text-[#8B4D2B]",
      accent: "bg-[#E8D2C0]/60",
    };
  }

  return {
    Icon: Utensils,
    bg: "bg-[#F5EFEA]",
    iconColor: "text-[#793E25]",
    accent: "bg-[#E5D7CC]/60",
  };
}

export default function ProductVisual({
  category,
  name,
  isBundle,
  imageUrl,
  size,
}: ProductVisualProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const { Icon, bg, iconColor, accent } = resolveCategoryVisual(category, isBundle);

  const isCard = size === "card";
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl;

  return (
    <div
      className={`relative flex items-center justify-center overflow-hidden ${bg} ${
        isCard
          ? "aspect-[4/3] w-full rounded-[12px] border border-[#E5DFD9]/70 lg:aspect-auto lg:min-h-0 lg:flex-1"
          : "h-14 w-14 shrink-0 rounded-[10px] border border-[#E5DFD9]"
      }`}>
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl ?? undefined}
          alt={name}
          onError={() => setFailedUrl(imageUrl ?? null)}
          className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
        />
      ) : (
        <div
          aria-hidden="true"
          className="relative flex h-full w-full items-center justify-center">
          <div
            className={`absolute rounded-full ${accent} ${
              isCard ? "h-14 w-14 sm:h-16 sm:w-16 xl:h-20 xl:w-20" : "h-10 w-10"
            }`}
          />
          <Icon
            size={isCard ? 36 : 24}
            strokeWidth={1.7}
            className={`relative z-10 ${iconColor} transition-transform duration-150 ${
              isCard ? "group-hover:scale-105" : ""
            }`}
          />
        </div>
      )}
    </div>
  );
}
