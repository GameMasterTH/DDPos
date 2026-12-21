"use client";

import { useState } from "react";

interface ProductThumbnailProps {
  name: string;
  imageUrl?: string | null;
}

// Bakery-harmonized soft monogram palettes (all verified >= 4.5:1 AA contrast)
const MONOGRAM_PALETTES = [
  "bg-[#D8EBD9] text-[#1E5624]",
  "bg-[#F2DFE7] text-[#7A3253]",
  "bg-[#F4E6C9] text-[#6E4912]",
  "bg-[#E7E0F1] text-[#4E3878]",
  "bg-[#DCE9EE] text-[#224F61]",
  "bg-[#F2E0D4] text-[#793E25]",
] as const;

function pickPalette(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return MONOGRAM_PALETTES[Math.abs(hash) % MONOGRAM_PALETTES.length];
}

function extractInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "ส";

  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("th", { granularity: "grapheme" });
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next();
    if (!first.done && first.value?.segment) {
      return first.value.segment;
    }
  }

  return Array.from(trimmed)[0] ?? "ส";
}

export default function ProductThumbnail({
  name,
  imageUrl,
}: ProductThumbnailProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = Boolean(imageUrl?.trim()) && failedUrl !== imageUrl;

  if (showImage) {
    return (
      <div className="h-10 w-10 shrink-0 overflow-hidden rounded-[10px] border border-[#E5DFD9] bg-[#F8F6F3]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl ?? undefined}
          alt=""
          onError={() => setFailedUrl(imageUrl ?? null)}
          className="h-full w-full object-cover"
        />
      </div>
    );
  }

  const palette = pickPalette(name);
  const initial = extractInitial(name);

  return (
    <div
      aria-hidden="true"
      className={`flex h-10 w-10 shrink-0 select-none items-center justify-center rounded-[10px] text-sm font-bold leading-none ${palette}`}>
      {initial}
    </div>
  );
}
