import type { ReactNode } from "react";
import { Search, type LucideIcon } from "lucide-react";

export const rowStyle =
  "max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2.5 max-md:border-b max-md:border-border-warm/70 max-md:p-4 max-md:last:border-b-0 md:hover:bg-canvas/65 md:[&>td]:border-b md:[&>td]:border-border-warm/65 md:[&>td]:px-4 md:[&>td]:py-3 md:[&>td]:align-top";

export const actionCell =
  "max-md:col-span-2 max-md:border-t max-md:border-border-warm/60 max-md:pt-2.5 md:text-right";

export function ReceivingCell({ label, className = "", children }: {
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <td role="cell" className={`min-w-0 wrap-anywhere ${className}`}>
      {label && <span aria-hidden="true" className="mb-0.5 block text-xs font-medium text-muted md:hidden">{label}</span>}
      {children}
    </td>
  );
}

export default function ReceivingTable({ label, columns, count, total, filtered, empty, Icon, children }: {
  label: string;
  columns: string[];
  count: number;
  total: number;
  filtered: boolean;
  empty: string;
  Icon: LucideIcon;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-border-warm bg-surface shadow-[0_1px_3px_rgba(48,36,31,0.04)]">
      <div role="region" aria-label={label} tabIndex={0}
        className="scrollbar-subtle flex min-h-0 flex-1 flex-col focus-visible:-outline-offset-2 md:overflow-auto md:scroll-pt-12">
        {count > 0 ? (
          <table role="table" className="w-full border-separate border-spacing-0 text-left text-sm max-md:block md:min-w-[760px]">
            <thead role="rowgroup" className="max-md:sr-only md:sticky md:top-0 md:z-10">
              <tr role="row">
                {columns.map(column => (
                  <th key={column} role="columnheader" scope="col" className="border-b border-border-warm bg-[#F5F1ED] px-4 py-3 text-[13px] font-medium whitespace-nowrap text-[#5F554F] last:text-right">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup" className="max-md:block">{children}</tbody>
          </table>
        ) : (
          <div className="flex min-h-48 flex-1 flex-col items-center justify-center px-5 py-10 text-center md:py-14">
            <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-[#F5F1ED] text-muted">
              {filtered ? <Search size={22} aria-hidden /> : <Icon size={22} aria-hidden />}
            </div>
            <p role="status" className="text-sm font-semibold text-ink">
              {filtered ? "ไม่พบรายการที่ตรงกับการค้นหาหรือตัวกรอง" : empty}
            </p>
          </div>
        )}
      </div>
      <footer className="shrink-0 border-t border-border-warm bg-[#FAF8F6] px-4 py-3 text-xs text-[#5F554F] tabular-nums">
        แสดง {count} จาก {total} รายการ
      </footer>
    </div>
  );
}
