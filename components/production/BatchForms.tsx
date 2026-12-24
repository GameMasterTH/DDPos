"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { inputStyle, labelStyle, primaryButton, secondaryButton } from "@/components/ui/styles";
import type { ActionResult } from "@/lib/server/errors";
import {
  ingredientQuantitySchema,
  ingredientUnitLabels,
  isWholeIngredientQuantity,
} from "@/modules/ingredients/schema";
import { completeBatchAction, planBatchAction, returnIngredientAction, startBatchAction } from "@/modules/production/actions";
import type { ProductionWorkspace } from "@/modules/production/queries";
import type { CompleteBatchInput, PlanBatchInput, ReturnIngredientInput, StartBatchInput } from "@/modules/production/schema";
import { recipeYieldSchema, scaleRecipeQuantities } from "@/modules/recipes/schema";

const MAX_OUTPUT = 2_147_483_647;
type Batch = NonNullable<ProductionWorkspace["batch"]>;
type Lot = ProductionWorkspace["lots"][number];

function useProductionAction<Input extends object, Result>(
  operation: (input: Input, requestId: string) => Promise<ActionResult<Result>>,
  onSuccess: (result: Result) => void,
) {
  const requests = useRef(new Map<string, string>());
  const inFlight = useRef(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  function submit(input: Input) {
    if (inFlight.current) return;
    const key = JSON.stringify(input);
    setError("");
    inFlight.current = true;
    startTransition(async () => {
      try {
        const requestId = requests.current.get(key) ?? crypto.randomUUID();
        requests.current.set(key, requestId);
        const result = await operation(input, requestId);
        if (result.ok) {
          requests.current.delete(key);
          onSuccess(result.data);
        } else {
          setError(result.message);
        }
      } catch {
        setError("ติดต่อระบบไม่ได้ ลองส่งข้อมูลเดิมอีกครั้ง");
      } finally {
        inFlight.current = false;
      }
    });
  }

  return { submit, pending, error, setError };
}

function MutationError({ error }: { error: string }) {
  return error ? <p role="alert" className="rounded-lg bg-danger-bg p-3 text-sm text-danger">{error}</p> : null;
}

export function PlanBatchForm({ recipes, onPlanned }: {
  recipes: ProductionWorkspace["recipes"];
  onPlanned: (id: string) => void;
}) {
  const [recipeId, setRecipeId] = useState(recipes[0]?.id ?? "");
  const [plannedYield, setPlannedYield] = useState(String(recipes[0]?.expectedYield ?? ""));
  const recipe = recipes.find(({ id }) => id === recipeId);
  const targetYield = Number(plannedYield);
  const preview = recipe && scaleRecipeQuantities(recipe.expectedYield, targetYield, recipe.items);
  const { submit, pending, error } = useProductionAction(
    (input: Omit<PlanBatchInput, "requestId">, requestId) => planBatchAction({ ...input, requestId }),
    ({ batchId }) => onPlanned(batchId),
  );

  if (!recipes.length) return <p className="text-sm text-muted">เผยแพร่สูตรของสินค้าจริงและเปิดใช้งานวัตถุดิบก่อนวางแผนผลิต</p>;

  function submitPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (recipe && preview?.ok) submit({ recipeId: recipe.id, plannedYield: targetYield });
  }

  return (
    <form onSubmit={submitPlan} aria-label="วางแผนการผลิต">
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end" disabled={pending}>
        <label className={labelStyle}>
          สูตรและเวอร์ชัน
          <select
            className={inputStyle}
            value={recipeId}
            required
            onChange={(event) => {
              const selected = recipes.find(({ id }) => id === event.target.value);
              setRecipeId(event.target.value);
              setPlannedYield(String(selected?.expectedYield ?? ""));
            }}
          >
            {!recipe && <option value={recipeId} disabled>เลือกสูตรอีกครั้ง</option>}
            {recipes.map((option) => (
              <option value={option.id} key={option.id}>
                {option.product.name} ({option.product.sku}) · เวอร์ชัน {option.version}
              </option>
            ))}
          </select>
        </label>
        <label className={labelStyle}>
          ผลผลิตตามแผน{recipe ? ` (${recipe.product.unitName})` : ""}
          <input
            type="number"
            className={inputStyle}
            min={1}
            max={MAX_OUTPUT}
            step={1}
            inputMode="numeric"
            required
            value={plannedYield}
            onChange={(event) => setPlannedYield(event.target.value)}
          />
        </label>
        <button type="submit" className={primaryButton} disabled={pending || !preview?.ok}>
          {pending ? "กำลังบันทึก…" : "สร้างแผนผลิต"}
        </button>
      </fieldset>
      {recipe && preview?.ok && (
        <ul className="mt-3 grid grid-cols-1 gap-1 text-sm text-muted sm:grid-cols-2" aria-label="วัตถุดิบตามแผน">
          {recipe.items.map((item, index) => (
            <li key={item.ingredientId}>{item.name} · {preview.quantities[index]} {ingredientUnitLabels[item.baseUnit]}</li>
          ))}
        </ul>
      )}
      {recipe && preview && !preview.ok && (
        <p className="mt-3 text-sm text-danger" role="status">
          {preview.reason === "YIELD"
            ? "ระบุผลผลิตตามแผนเป็นจำนวนเต็มมากกว่าศูนย์"
            : `ปริมาณ ${recipe.items[preview.itemIndex].name} ที่คำนวณได้เกินขีดจำกัดหรือความละเอียดของหน่วย ลองปรับจำนวนผลผลิต`}
        </p>
      )}
      {error && <div className="mt-3"><MutationError error={error} /></div>}
    </form>
  );
}

type ActualLine = { key: number; lotId: string; quantity: string };

function lotLabel(lot: Lot, unit: string) {
  return [
    `ล็อต ${lot.id}`,
    lot.supplierLot ? `ผู้ขาย ${lot.supplierLot}` : null,
    lot.expiresAt ? `หมดอายุ ${lot.expiresAt}` : null,
    `เหลือ ${lot.quantity} ${unit}`,
  ].filter(Boolean).join(" · ");
}

function toSubunits(quantity: string) {
  const [integer, fraction = ""] = quantity.split(".");
  return BigInt(integer + fraction.padEnd(3, "0"));
}

export function StartBatchForm({ batch, lots, onStarted }: {
  batch: Batch & { recipe: NonNullable<Batch["recipe"]> };
  lots: Lot[];
  onStarted: () => void;
}) {
  const router = useRouter();
  const nextKey = useRef(batch.items.length);
  const [lines, setLines] = useState<Record<string, ActualLine[]>>(() => Object.fromEntries(
    batch.items.map(({ ingredientId }, key) => [ingredientId, [{ key, lotId: "", quantity: "" }]]),
  ));
  const { submit, pending, error, setError } = useProductionAction(
    (input: Omit<StartBatchInput, "requestId">, requestId) => startBatchAction({ ...input, requestId }),
    onStarted,
  );
  const snapshotItems = new Map(batch.recipe.items.map((item) => [item.ingredientId, item]));
  const byLot = new Map(lots.map((lot) => [lot.id, lot]));
  const ingredientsBlocked = batch.items.some((item) =>
    !item.active || !snapshotItems.has(item.ingredientId) || !lots.some((lot) => lot.ingredientId === item.ingredientId),
  );

  function updateLines(ingredientId: string, update: (previous: ActualLine[]) => ActualLine[]) {
    setLines((previous) => ({ ...previous, [ingredientId]: update(previous[ingredientId]) }));
  }

  function submitStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ingredientsBlocked) return;
    const consumptions: { lotId: string; quantity: string }[] = [];
    for (const { ingredientId } of batch.items) {
      const item = snapshotItems.get(ingredientId);
      if (!item) return;
      for (const line of lines[ingredientId]) {
        const lot = byLot.get(line.lotId);
        const quantity = ingredientQuantitySchema.safeParse(line.quantity);
        if (!lot || lot.ingredientId !== ingredientId || !quantity.success || quantity.data === "0") {
          setError(`เลือกล็อตและระบุปริมาณใช้จริงของ ${item.name} มากกว่าศูนย์`);
          return;
        }
        if (item.baseUnit === "PCS" && !isWholeIngredientQuantity(quantity.data)) {
          setError(`ระบุปริมาณใช้จริงของ ${item.name} เป็นจำนวนเต็มชิ้น`);
          return;
        }
        if (toSubunits(quantity.data) > toSubunits(lot.quantity)) {
          setError(`ปริมาณใช้จริงของ ${item.name} เกินยอดคงเหลือของล็อตที่เลือก`);
          return;
        }
        consumptions.push({ lotId: lot.id, quantity: quantity.data });
      }
    }
    if (consumptions.length > 500) {
      setError("รองรับไม่เกิน 500 ล็อตต่อรอบผลิต");
      return;
    }
    consumptions.sort((a, b) => a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0);
    submit({ batchId: batch.id, consumptions });
  }

  return (
    <form className="grid gap-4" onSubmit={submitStart} aria-label="เริ่มผลิต">
      <fieldset className="grid min-w-0 gap-4" disabled={pending}>
        <legend className="mb-2 font-semibold">วัตถุดิบใช้จริงตามล็อต</legend>
        {batch.items.map((planned) => {
          const item = snapshotItems.get(planned.ingredientId);
          if (!item) return <p role="alert" className="text-sm text-danger" key={planned.ingredientId}>ไม่พบวัตถุดิบนี้ในสูตรที่บันทึกไว้</p>;
          const ingredientLots = lots.filter((lot) => lot.ingredientId === item.ingredientId);
          const ingredientLines = lines[item.ingredientId] ?? [];
          const unit = ingredientUnitLabels[item.baseUnit];
          const usable = planned.active && ingredientLots.length > 0;
          return (
            <fieldset key={item.ingredientId} className="grid min-w-0 gap-2 rounded-xl border border-border-warm bg-canvas p-3" disabled={!usable}>
              <legend className="px-1 text-sm font-semibold">{item.name} ({item.code})</legend>
              <p className="text-sm text-muted">ตามแผน {planned.plannedQuantity} {unit}</p>
              {!usable ? (
                <p className="text-sm text-danger">
                  {planned.active ? "ไม่มีล็อตที่ใช้ได้" : "วัตถุดิบนี้ถูกปิดใช้งาน"}
                </p>
              ) : ingredientLines.map((line, index) => {
                const selected = byLot.get(line.lotId);
                return (
                  <div key={line.key} className="grid items-start gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                    <label className={labelStyle}>
                      ล็อต {index + 1}
                      <select
                        className={inputStyle}
                        required
                        value={line.lotId}
                        onChange={(event) => {
                          const lotId = event.target.value;
                          updateLines(item.ingredientId, (previous) => previous.map((entry) =>
                            entry.key === line.key ? { ...entry, lotId } : entry));
                        }}
                      >
                        <option value="">เลือกล็อต</option>
                        {line.lotId && !selected && <option value={line.lotId} disabled>ล็อตนี้ไม่มีคงเหลือ</option>}
                        {ingredientLots.map((lot) => (
                          <option
                            key={lot.id}
                            value={lot.id}
                            disabled={ingredientLines.some((other) => other.key !== line.key && other.lotId === lot.id)}
                          >
                            {lotLabel(lot, unit)}
                          </option>
                        ))}
                      </select>
                      {selected && <span className="break-all font-normal text-muted">{lotLabel(selected, unit)}</span>}
                    </label>
                    <label className={labelStyle}>
                      ใช้จริง {index + 1} ({unit})
                      <input
                        className={inputStyle}
                        inputMode={item.baseUnit === "PCS" ? "numeric" : "decimal"}
                        required
                        maxLength={32}
                        value={line.quantity}
                        onChange={(event) => {
                          const quantity = event.target.value;
                          updateLines(item.ingredientId, (previous) => previous.map((entry) =>
                            entry.key === line.key ? { ...entry, quantity } : entry));
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className={`${secondaryButton} sm:mt-5`}
                      aria-label={`ลบล็อต ${index + 1} ของ ${item.name}`}
                      disabled={ingredientLines.length <= 1}
                      onClick={() => updateLines(item.ingredientId, (previous) => previous.filter((entry) => entry.key !== line.key))}
                    >
                      ลบล็อต
                    </button>
                  </div>
                );
              })}
              {usable && ingredientLines.length < ingredientLots.length && (
                <button
                  type="button"
                  className={`${secondaryButton} w-fit`}
                  onClick={() => {
                    const key = nextKey.current++;
                    updateLines(item.ingredientId, (previous) => [...previous, { key, lotId: "", quantity: "" }]);
                  }}
                >
                  เพิ่มล็อต
                </button>
              )}
            </fieldset>
          );
        })}
      </fieldset>
      <MutationError error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted">ยืนยันเริ่มผลิตเพื่อตัดสต็อกตามปริมาณใช้จริง</p>
        <button type="submit" className={primaryButton} disabled={pending || ingredientsBlocked}>
          {pending ? "กำลังเริ่มผลิต…" : "ยืนยันเริ่มผลิต"}
        </button>
        {(Boolean(error) || ingredientsBlocked) && (
          <button type="button" className={secondaryButton} disabled={pending} onClick={() => router.refresh()}>
            โหลดล็อตล่าสุด
          </button>
        )}
      </div>
    </form>
  );
}

export function CompleteBatchForm({ batchId, unit, onCompleted }: {
  batchId: string;
  unit: string;
  onCompleted: () => void;
}) {
  const [actualYield, setActualYield] = useState("");
  const [waste, setWaste] = useState("");
  const { submit, error, pending, setError } = useProductionAction(
    (input: Omit<CompleteBatchInput, "requestId">, requestId) => completeBatchAction({ ...input, requestId }),
    onCompleted,
  );

  function submitCompletion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const actual = Number(actualYield);
    const loss = Number(waste);
    const valid = (value: number) => value === 0 || recipeYieldSchema.safeParse(value).success;
    if (actualYield === "" || waste === "" || !valid(actual) || !valid(loss)) {
      setError("ระบุผลผลิตที่ขายได้และของเสียเป็นจำนวนเต็มตั้งแต่ศูนย์");
      return;
    }
    submit({ batchId, actualYield: actual, waste: loss });
  }

  return (
    <form className="grid gap-3" onSubmit={submitCompletion} aria-label="ปิดรอบผลิต">
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={pending}>
        <legend className="mb-2 font-semibold">ผลผลิตรอบนี้</legend>
        <label className={labelStyle}>
          ผลผลิตที่ขายได้จริง ({unit})
          <input className={inputStyle} inputMode="numeric" type="number" min={0} max={MAX_OUTPUT} step={1}
            required value={actualYield} onChange={(event) => setActualYield(event.target.value)} />
        </label>
        <label className={labelStyle}>
          ของเสีย ({unit})
          <input className={inputStyle} inputMode="numeric" type="number" min={0} max={MAX_OUTPUT} step={1}
            required value={waste} onChange={(event) => setWaste(event.target.value)} />
        </label>
      </fieldset>
      <MutationError error={error} />
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted">
          {actualYield === "0" ? "ผลผลิตเป็นศูนย์ ระบบจะบันทึกความสูญเสียโดยไม่เพิ่มสต็อก" : "ระบบจะรับเข้าสต็อกตามผลผลิตที่ขายได้จริง"}
        </p>
        <button className={primaryButton} type="submit" disabled={pending}>
          {pending ? "กำลังปิดรอบผลิต…" : "ยืนยันปิดรอบผลิต"}
        </button>
      </div>
    </form>
  );
}

export function ReturnIngredientForm({ batch, onReturned }: {
  batch: Batch & { recipe: NonNullable<Batch["recipe"]> };
  onReturned: () => void;
}) {
  const [movementId, setMovementId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const { submit, error, pending, setError } = useProductionAction(
    (input: Omit<ReturnIngredientInput, "requestId">, requestId) => returnIngredientAction({ ...input, requestId }),
    () => {
      setMovementId("");
      setQuantity("");
      setReason("");
      onReturned();
    },
  );
  const snapshots = new Map(batch.recipe.items.map((item) => [item.ingredientId, item]));
  const options = batch.items.flatMap(({ ingredientId, movements }) => {
    const item = snapshots.get(ingredientId);
    return item ? movements.flatMap((movement) => movement.returnableQuantity === null ? [] : [{
      movementId: movement.id,
      label: `${item.name} · ล็อต ${movement.supplierLot ?? movement.lotId}`,
      baseUnit: item.baseUnit,
      remaining: movement.returnableQuantity,
    }]) : [];
  });
  if (!options.length) return null;
  const selected = options.find((entry) => entry.movementId === movementId);

  function submitReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = ingredientQuantitySchema.safeParse(quantity);
    if (!selected || !parsed.success || parsed.data === "0" || !reason.trim()) {
      setError("เลือกรายการเบิกและระบุจำนวนกับเหตุผลที่คืน");
      return;
    }
    if (selected.baseUnit === "PCS" && !isWholeIngredientQuantity(parsed.data)) {
      setError("วัตถุดิบหน่วยชิ้นต้องคืนเป็นจำนวนเต็ม");
      return;
    }
    if (toSubunits(parsed.data) > toSubunits(selected.remaining)) {
      setError("จำนวนคืนเกินยอดเบิกที่ยังไม่ได้คืน");
      return;
    }
    submit({ batchId: batch.id, originalMovementId: selected.movementId, quantity: parsed.data, reason: reason.trim() });
  }

  return (
    <form className="grid gap-3" onSubmit={submitReturn} aria-label="คืนวัตถุดิบ">
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2" disabled={pending}>
        <legend className="mb-2 font-semibold">คืนวัตถุดิบที่ยังใช้ได้</legend>
        <label className={`${labelStyle} sm:col-span-2`}>
          รายการเบิกเดิม
          <select className={inputStyle} required value={selected?.movementId ?? ""}
            onChange={(event) => setMovementId(event.target.value)}>
            <option value="">เลือกรายการเบิก</option>
            {options.map(({ movementId, label, remaining, baseUnit }) => (
              <option key={movementId} value={movementId}>
                {label} · คืนได้ {remaining} {ingredientUnitLabels[baseUnit]}
              </option>
            ))}
          </select>
        </label>
        <label className={labelStyle}>
          จำนวนคืน {selected && `(${ingredientUnitLabels[selected.baseUnit]})`}
          <input className={inputStyle} required inputMode={selected?.baseUnit === "PCS" ? "numeric" : "decimal"}
            maxLength={32} value={quantity} onChange={(event) => setQuantity(event.target.value)} />
        </label>
        <label className={labelStyle}>
          เหตุผลที่คืน
          <input className={inputStyle} required maxLength={200} value={reason}
            onChange={(event) => setReason(event.target.value)} />
        </label>
      </fieldset>
      <MutationError error={error} />
      <button type="submit" className={`${secondaryButton} w-fit`} disabled={pending || !selected}>
        {pending ? "กำลังคืนวัตถุดิบ…" : "ยืนยันคืนเข้าล็อตเดิม"}
      </button>
    </form>
  );
}
