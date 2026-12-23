import type { ReactNode } from "react";
import { Inbox } from "lucide-react";
import { panelStyle } from "@/components/ui/styles";

type TableProps = {
  title: string;
  columns: string[];
  numeric: number;
  empty: string;
  rows: { key: string; cells: ReactNode[] }[];
  children?: ReactNode;
};

export default function ReportTable({ title, columns, numeric, empty, rows, children }: TableProps) {
  return (
    <section className={panelStyle + " min-w-0 overflow-hidden"}>
      <header className="flex items-center gap-2 border-b border-border-warm px-4 py-3 sm:px-5">
        <h2 className="font-bold">{title}</h2>
        <span className="rounded-full bg-surface-warm px-2 py-0.5 text-xs font-semibold text-primary tabular-nums">
          {rows.length}
        </span>
      </header>
      {children}
      {!rows.length ? (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted">
          <Inbox aria-hidden size={22} />
          {empty}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table role="table" aria-label={title} className="w-full text-left text-sm tabular-nums max-sm:block">
            <thead role="rowgroup" className="border-b border-border-warm bg-canvas text-xs text-muted max-sm:sr-only">
              <tr role="row">
                {columns.map((column, index) => (
                  <th key={column} role="columnheader" scope="col"
                    className={"px-4 py-3 font-semibold " + (index >= columns.length - numeric ? "text-right" : "")}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-border-warm max-sm:block">
              {rows.map(({ key, cells }) => (
                <tr key={key} role="row" className="transition-colors hover:bg-canvas/70 max-sm:block max-sm:px-4 max-sm:py-2">
                  {cells.map((cell, index) => (
                    <td key={columns[index]} role="cell"
                      className={"max-sm:flex max-sm:justify-between max-sm:gap-3 max-sm:py-1 max-sm:text-right sm:px-4 sm:py-3 " +
                        (index >= columns.length - numeric ? "text-right whitespace-nowrap" : "font-medium")}>
                      <span aria-hidden className="shrink-0 text-xs font-medium text-muted sm:hidden">{columns[index]}</span>
                      <span className="min-w-0 [overflow-wrap:anywhere]">{cell}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
