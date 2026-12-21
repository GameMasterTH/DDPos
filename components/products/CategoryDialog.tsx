import { useEffect, useRef, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import type { saveCategoryAction } from "@/modules/categories/actions";
import type { CategoryDTO } from "@/modules/categories/service";

export const CATEGORY_COLORS = [
  ["", "ไม่มี", "bg-gray-50 text-gray-600"],
  ["red", "สีแดง", "bg-red-100 text-red-800"],
  ["orange", "สีส้ม", "bg-orange-100 text-orange-800"],
  ["amber", "สีเหลืองอำพัน", "bg-amber-100 text-amber-800"],
  ["yellow", "สีเหลือง", "bg-yellow-100 text-yellow-800"],
  ["lime", "สีเขียวอมเหลือง", "bg-lime-100 text-lime-800"],
  ["green", "สีเขียว", "bg-green-100 text-green-800"],
  ["emerald", "สีมรกต", "bg-emerald-100 text-emerald-800"],
  ["teal", "สีเขียวน้ำทะเล", "bg-teal-100 text-teal-800"],
  ["cyan", "สีฟ้า", "bg-cyan-100 text-cyan-800"],
  ["sky", "สีฟ้าอ่อน", "bg-sky-100 text-sky-800"],
  ["blue", "สีน้ำเงิน", "bg-blue-100 text-blue-800"],
  ["indigo", "สีคราม", "bg-indigo-100 text-indigo-800"],
  ["violet", "สีม่วงสด", "bg-violet-100 text-violet-800"],
  ["purple", "สีม่วง", "bg-purple-100 text-purple-800"],
  ["fuchsia", "สีบานเย็น", "bg-fuchsia-100 text-fuchsia-800"],
  ["pink", "สีชมพู", "bg-pink-100 text-pink-800"],
  ["rose", "สีกุหลาบ", "bg-rose-100 text-rose-800"],
] as const;

const FIELD_CLASS =
  "w-full rounded-[10px] border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20";

type CategoryInput = Parameters<typeof saveCategoryAction>[0];

interface CategoryDialogProps {
  category: CategoryDTO | null;
  categories: CategoryDTO[];
  pending: boolean;
  error: string | null;
  onSave: (input: CategoryInput) => void;
  onClose: () => void;
}

function eligibleParents(categories: CategoryDTO[], editingId?: string) {
  if (!editingId) return categories;

  const children = new Map<string, string[]>();
  for (const category of categories) {
    if (category.parentId === null) continue;
    const siblings = children.get(category.parentId);
    if (siblings) siblings.push(category.id);
    else children.set(category.parentId, [category.id]);
  }

  const excluded = new Set([editingId]);
  const pending = [editingId];
  while (pending.length > 0) {
    const parentId = pending.pop()!;
    for (const childId of children.get(parentId) ?? []) {
      if (excluded.has(childId)) continue;
      excluded.add(childId);
      pending.push(childId);
    }
  }

  return categories.filter(({ id }) => !excluded.has(id));
}

export default function CategoryDialog({
  category,
  categories,
  pending,
  error,
  onSave,
  onClose,
}: CategoryDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [color, setColor] = useState(category?.color ?? "");
  const parents = eligibleParents(categories, category?.id).filter(
    parent => parent.active || parent.id === category?.parentId,
  );

  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    nameRef.current?.focus();
    return () => dialog.close();
  }, []);

  const close = () => {
    if (!pending) onClose();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const parentId = String(form.get("parentId") ?? "");
    if (parentId && !parents.some(({ id }) => id === parentId)) return;
    onSave({
      ...(category && { id: category.id }),
      name: String(form.get("name") ?? "").trim(),
      parentId: parentId || null,
      description: String(form.get("description") ?? "").trim() || null,
      color: CATEGORY_COLORS.find(([value]) => value === color)?.[0] || null,
      active: form.has("active"),
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="category-modal-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-gray-200 bg-white text-gray-900 shadow-xl backdrop:bg-ink/45 backdrop:backdrop-blur-[1px]">
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="category-modal-title" className="text-lg font-bold">
            {category ? "แก้ไขหมวดหมู่" : "เพิ่มหมวดหมู่"}
          </h2>
          <button
            type="button"
            aria-label="ปิดหน้าต่าง"
            disabled={pending}
            onClick={close}
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg text-gray-600 hover:bg-gray-50 hover:text-gray-900 disabled:opacity-50">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {error && (
          <p role="alert" className="mb-4 rounded-lg border border-red-700/25 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <form onSubmit={submit}>
          <fieldset disabled={pending} className="min-w-0 space-y-4 disabled:opacity-65">
            <div>
              <label htmlFor="category-name" className="mb-1 block text-sm font-medium">
                ชื่อ <span aria-hidden="true" className="text-red-700">*</span>
              </label>
              <input
                ref={nameRef}
                id="category-name"
                name="name"
                maxLength={80}
                defaultValue={category?.name}
                required
                className={`${FIELD_CLASS} h-[42px]`}
              />
            </div>

            <div>
              <label htmlFor="category-parent" className="mb-1 block text-sm font-medium">หมวดหมู่หลัก</label>
              <select
                id="category-parent"
                name="parentId"
                defaultValue={category?.parentId ?? ""}
                className={`${FIELD_CLASS} h-[42px]`}>
                <option value="">ไม่มี (ระดับบนสุด)</option>
                {parents.map((parent) => (
                  <option key={parent.id} value={parent.id}>
                    {parent.name}{parent.active ? "" : " (ปิดใช้งาน)"}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="category-description" className="mb-1 block text-sm font-medium">คำอธิบาย</label>
              <textarea
                id="category-description"
                name="description"
                maxLength={1000}
                defaultValue={category?.description ?? ""}
                rows={2}
                className={`${FIELD_CLASS} block min-h-[66px] resize-y`}
              />
            </div>

            <fieldset className="min-w-0 pt-1">
              <legend className="text-sm font-medium">สี</legend>
              <div className="flex flex-wrap gap-2 pt-1">
                {CATEGORY_COLORS.map(([value, label, tone]) => (
                  <label key={value} className="cursor-pointer">
                    <input
                      type="radio"
                      name="category-color"
                      value={value}
                      checked={color === value}
                      onChange={() => setColor(value)}
                      className="peer sr-only"
                    />
                    <span className={`inline-flex min-h-8 items-center rounded-[10px] border-2 border-transparent px-2.5 text-xs font-medium peer-checked:border-blue-600 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-600 ${tone}`}>
                      {label}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="flex w-fit cursor-pointer items-center gap-2 text-sm font-medium">
              <input name="active" type="checkbox" defaultChecked={category?.active ?? true} className="size-4 accent-blue-600" />
              ใช้งานอยู่
            </label>

            <button
              type="submit"
              className="inline-flex min-h-9 w-full cursor-pointer items-center justify-center rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed">
              {pending ? "กำลังบันทึก..." : category ? "บันทึก" : "สร้าง"}
            </button>
          </fieldset>
        </form>
      </div>
    </dialog>
  );
}
