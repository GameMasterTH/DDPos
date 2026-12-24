"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { inputStyle, labelStyle, panelStyle, primaryButton, secondaryButton } from "@/components/ui/styles";
import { ingredientUnitLabels } from "@/modules/ingredients/schema";
import { publishRecipeAction } from "@/modules/recipes/actions";
import { recipePublishSchema } from "@/modules/recipes/schema";
import type { RecipeDTO, RecipeOptions } from "@/modules/recipes/service";
import RecipeHistory from "./RecipeHistory";

type Product = RecipeOptions["products"][number];
type Ingredient = RecipeOptions["ingredients"][number];
type EditorRow = { key: number; ingredientId: string; quantity: string };

function RecipeEditor({ product, ingredients, latest, onClose, onPublished }: {
  product: Product;
  ingredients: Ingredient[];
  latest?: RecipeDTO;
  onClose: () => void;
  onPublished: (revision: RecipeDTO) => void;
}) {
  const router = useRouter();
  const [previousVersion] = useState(latest?.version ?? 0);
  const [expectedYield, setExpectedYield] = useState(latest ? String(latest.expectedYield) : "");
  const [rows, setRows] = useState<EditorRow[]>(() => latest
    ? latest.items.map(({ ingredientId, quantity }, key) => ({ key, ingredientId, quantity }))
    : [{ key: 0, ingredientId: "", quantity: "" }]);
  const nextKey = useRef(rows.length);
  const inFlight = useRef(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();

  function changeRow(key: number, patch: Partial<Omit<EditorRow, "key">>) {
    setRows((previous) => previous.map((row) => row.key === key ? { ...row, ...patch } : row));
  }

  function addRow() {
    const key = nextKey.current++;
    setRows((previous) => [...previous, { key, ingredientId: "", quantity: "" }]);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || stale) return;
    const parsed = recipePublishSchema.safeParse({
      productId: product.id,
      previousVersion,
      expectedYield: Number(expectedYield),
      items: rows.map(({ ingredientId, quantity }) => ({ ingredientId, quantity })),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "ตรวจสอบจำนวนผลผลิตและรายการวัตถุดิบ");
      return;
    }
    setError("");
    inFlight.current = true;
    startTransition(async () => {
      try {
        const result = await publishRecipeAction(parsed.data);
        if (result.ok) {
          onPublished(result.data);
        } else {
          setError(result.message);
          setStale(result.code === "CONFLICT");
        }
      } catch {
        setError("ติดต่อระบบไม่ได้ ลองอีกครั้ง หากบันทึกสำเร็จแล้ว ระบบจะแจ้งว่ามีเวอร์ชันใหม่");
      } finally {
        inFlight.current = false;
      }
    });
  }

  return (
    <form className="grid gap-4" onSubmit={submit} aria-label="เผยแพร่เวอร์ชันสูตร">
      <label className={`${labelStyle} max-w-xs`}>
        จำนวนผลผลิตต่อสูตร ({product.unitName})
        <input
          required
          className={inputStyle}
          type="number"
          inputMode="numeric"
          min={1}
          max={2_147_483_647}
          step={1}
          value={expectedYield}
          disabled={pending}
          onChange={(event) => setExpectedYield(event.target.value)}
        />
      </label>
      <fieldset className="grid min-w-0 gap-2" disabled={pending}>
        <legend className="mb-2 text-sm font-semibold">วัตถุดิบต่อสูตร</legend>
        {rows.map((row, index) => {
          const ingredient = ingredients.find(({ id }) => id === row.ingredientId);
          const unit = ingredient ? ingredientUnitLabels[ingredient.baseUnit] : "";
          return (
            <div key={row.key} className="grid items-end gap-2 rounded-xl border border-border-warm p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
              <label className={labelStyle}>
                วัตถุดิบ {index + 1}
                <select
                  required
                  className={inputStyle}
                  value={row.ingredientId}
                  onChange={(event) => changeRow(row.key, { ingredientId: event.target.value, quantity: "" })}
                >
                  <option value="">เลือกวัตถุดิบ</option>
                  {row.ingredientId && !ingredient && (
                    <option value={row.ingredientId} disabled>วัตถุดิบถูกปิดใช้งาน กรุณาเลือกใหม่</option>
                  )}
                  {ingredients.map((option) => (
                    <option
                      key={option.id}
                      value={option.id}
                      disabled={rows.some((other) => other.key !== row.key && other.ingredientId === option.id)}
                    >
                      {option.name} ({option.code})
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelStyle}>
                ปริมาณ {index + 1}{unit && ` (${unit})`}
                <input
                  required
                  className={inputStyle}
                  inputMode={ingredient?.baseUnit === "PCS" ? "numeric" : "decimal"}
                  maxLength={32}
                  value={row.quantity}
                  onChange={(event) => changeRow(row.key, { quantity: event.target.value })}
                />
              </label>
              <button
                className={secondaryButton}
                type="button"
                aria-label={`ลบวัตถุดิบ ${index + 1}`}
                disabled={rows.length === 1}
                onClick={() => setRows((previous) => previous.filter(({ key }) => key !== row.key))}
              >
                ลบ
              </button>
            </div>
          );
        })}
        <button type="button" className={`${secondaryButton} justify-self-start`} onClick={addRow} disabled={rows.length >= Math.min(100, ingredients.length)}>
          เพิ่มวัตถุดิบ
        </button>
      </fieldset>
      {error && <p role="alert" className="rounded-lg bg-danger-bg p-3 text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={primaryButton} type="submit" disabled={pending || stale}>
          {pending ? "กำลังเผยแพร่…" : `เผยแพร่เวอร์ชัน ${previousVersion + 1}`}
        </button>
        <button className={secondaryButton} type="button" disabled={pending} onClick={onClose}>ยกเลิก</button>
        {stale && (
          <button className={secondaryButton} type="button" onClick={() => { onClose(); router.refresh(); }}>
            โหลดสูตรล่าสุด
          </button>
        )}
      </div>
    </form>
  );
}

export default function RecipeWorkspace({ product, ingredients, revisions }: {
  product: Product;
  ingredients: Ingredient[];
  revisions: RecipeDTO[];
}) {
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState("");
  const canPublish = product.active && !product.isBundle && ingredients.length > 0;
  const latest = revisions[0];

  return (
    <>
      {feedback && <p role="status" className="rounded-lg bg-success-bg p-3 text-sm text-success">{feedback}</p>}
      <section className={`${panelStyle} grid content-start gap-3 p-4`} aria-labelledby="recipe-editor-title">
        <h2 id="recipe-editor-title" className="font-bold">{product.name} <span className="text-sm font-normal text-muted">{product.sku}</span></h2>
        {editing && canPublish ? (
          <RecipeEditor
            product={product}
            ingredients={ingredients}
            latest={latest}
            onClose={() => setEditing(false)}
            onPublished={(revision) => {
              setEditing(false);
              setFeedback(`เผยแพร่สูตรเวอร์ชัน ${revision.version} แล้ว`);
            }}
          />
        ) : canPublish ? (
          <button
            type="button"
            className={`${primaryButton} w-fit`}
            onClick={() => { setFeedback(""); setEditing(true); }}
          >
            {latest ? "สร้างเวอร์ชันใหม่" : "สร้างสูตร"}
          </button>
        ) : (
          <p className="text-sm text-muted">
            {!product.active || product.isBundle
              ? "เผยแพร่สูตรได้เฉพาะสินค้าจริงที่เปิดใช้งาน"
              : "เพิ่มวัตถุดิบที่เปิดใช้งานก่อนสร้างสูตร"}
          </p>
        )}
      </section>
      <RecipeHistory revisions={revisions} unitName={product.unitName} />
    </>
  );
}
