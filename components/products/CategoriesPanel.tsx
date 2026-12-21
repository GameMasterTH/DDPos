import { useState, useTransition } from "react";
import { Archive, ArchiveRestore, Pencil, Search, X } from "lucide-react";
import { saveCategoryAction, setCategoryActiveAction } from "@/modules/categories/actions";
import type { CategoryDTO } from "@/modules/categories/service";
import CategoryDialog, { CATEGORY_COLORS } from "./CategoryDialog";
import StatusPill from "./StatusPill";

interface Props {
  categories: CategoryDTO[];
  categoryForm: "create" | CategoryDTO | null;
  onOpenEdit: (category: CategoryDTO) => void;
  onCloseForm: () => void;
  onFeedback: (value: { type: "success" | "error"; text: string } | null) => void;
}

const iconButton = "inline-flex size-10 cursor-pointer items-center justify-center rounded-lg text-gray-600 hover:bg-gray-50 hover:text-blue-600 disabled:opacity-50";

export default function CategoriesPanel({
  categories, categoryForm, onOpenEdit, onCloseForm, onFeedback,
}: Props) {
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const names = new Map(categories.map(item => [item.id, item.name]));
  const normalize = (value: string) => value.normalize("NFC").trim().toLowerCase();
  const query = normalize(search);
  const rows = categories.filter(item =>
    (item.active || showInactive) && [item.name, names.get(item.parentId ?? "") ?? ""].some(value => normalize(value).includes(query)),
  );

  function close() {
    setError(null);
    onCloseForm();
  }

  function mutate(action: () => ReturnType<typeof saveCategoryAction>, message: string) {
    if (pending) return;
    setError(null);
    onFeedback(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (result.ok) {
          close();
          onFeedback({ type: "success", text: message });
          return;
        }
        if (categoryForm) setError(result.message);
        else onFeedback({ type: "error", text: result.message });
      } catch {
        const message = "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองอีกครั้ง";
        if (categoryForm) setError(message);
        else onFeedback({ type: "error", text: message });
      }
    });
  }

  return (
    <section role="tabpanel" id="products-panel-categories" aria-labelledby="products-tab-categories"
      className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="relative w-full sm:max-w-[380px]">
          <Search size={16} aria-hidden className="pointer-events-none absolute top-3 left-3 text-gray-600" />
          <input type="text" aria-label="ค้นหาหมวดหมู่" placeholder="ค้นหา"
            className="h-10 w-full rounded-[10px] border border-gray-200 bg-white pr-9 pl-9 text-sm focus:outline-blue-600"
            value={search} onChange={event => setSearch(event.target.value)} />
          {search && (
            <button type="button" aria-label="ล้างคำค้นหา" onClick={() => setSearch("")}
              className="absolute right-2 top-2 inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-gray-600 hover:bg-gray-50">
              <X size={14} aria-hidden />
            </button>
          )}
        </div>
        <button type="button" aria-pressed={showInactive} onClick={() => setShowInactive(!showInactive)}
          className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-[10px] border border-gray-200 bg-white px-3.5 text-sm font-medium hover:bg-gray-50 aria-pressed:border-blue-600 aria-pressed:text-blue-600">
          <Archive size={16} aria-hidden />
          {showInactive ? "ซ่อนรายการที่ปิดใช้งาน" : "แสดงรายการที่ปิดใช้งาน"}
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white">
        <div role="region" aria-label="ตารางหมวดหมู่" tabIndex={0}
          className="scrollbar-subtle min-h-0 flex-1 overflow-auto">
          <table className="w-full min-w-[690px] table-fixed border-separate border-spacing-0 text-left text-sm">
            <thead className="sticky top-0 z-10 bg-[#F5F1ED] text-gray-600">
              <tr>
                {["ชื่อหมวดหมู่", "หมวดหมู่หลัก", "สี", "สถานะ", "การดำเนินการ"].map(label => (
                  <th key={label} scope="col" className="border-b border-gray-200 px-4 py-3 text-[13px] font-medium first:w-[28%] last:text-right">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(item => {
                const color = CATEGORY_COLORS.find(([value]) => value === item.color);
                const ToggleIcon = item.active ? Archive : ArchiveRestore;
                const toggleLabel = item.active ? "ปิดใช้งาน" : "เปิดใช้งาน";
                return (
                  <tr key={item.id} className="hover:bg-gray-50/60 [&>td]:border-b [&>td]:border-[#EFEAE5] [&>td]:px-4 [&>td]:py-2.5">
                    <td className="font-semibold wrap-anywhere">{item.name}</td>
                    <td className="wrap-anywhere text-gray-600">{item.parentId ? names.get(item.parentId) : "—"}</td>
                    <td>{color ? <span className={`inline-block rounded-lg px-2 py-1 text-xs font-medium ${color[2]}`}>{color[1]}</span> : "—"}</td>
                    <td><StatusPill active={item.active} /></td>
                    <td className="text-right whitespace-nowrap">
                      <button type="button" className={iconButton} disabled={pending}
                        aria-label={`แก้ไข ${item.name}`} title="แก้ไข" onClick={() => onOpenEdit(item)}>
                        <Pencil size={16} />
                      </button>
                      <button type="button" className={iconButton} disabled={pending}
                        aria-label={`${toggleLabel} ${item.name}`} title={toggleLabel}
                        onClick={() => mutate(() => setCategoryActiveAction({ id: item.id, active: !item.active }), `${toggleLabel}หมวดหมู่แล้ว`)}>
                        <ToggleIcon size={16} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p className="p-8 text-center text-sm text-gray-600" role="status">{query ? "ไม่พบหมวดหมู่ที่ตรงกับคำค้นหา" : "ไม่พบหมวดหมู่"}</p>}
        </div>
        <footer className="shrink-0 border-t border-gray-200 bg-[#FAF8F6] px-4 py-3 text-xs text-gray-600">
          แสดง {rows.length} จาก {categories.length} รายการ
        </footer>
      </div>
      {categoryForm && (
        <CategoryDialog category={categoryForm === "create" ? null : categoryForm}
          categories={categories} pending={pending} error={error} onClose={close}
          onSave={input => mutate(() => saveCategoryAction(input), "บันทึกหมวดหมู่แล้ว")} />
      )}
    </section>
  );
}
