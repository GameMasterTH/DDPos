"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { pageStyle, panelStyle, secondaryButton, titleStyle } from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE, formatThb } from "@/lib/currency";
import { ingredientUnitLabels } from "@/modules/ingredients/schema";
import type { ProductionWorkspace } from "@/modules/production/queries";
import { CompleteBatchForm, PlanBatchForm, ReturnIngredientForm, StartBatchForm } from "./BatchForms";

const statusText = {
  PLANNED: "วางแผนแล้ว",
  IN_PROGRESS: "กำลังผลิต",
  COMPLETED: "ผลิตเสร็จ",
};
const dateFormatter = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: DEFAULT_TIMEZONE,
});
const integerFormatter = new Intl.NumberFormat(DEFAULT_LOCALE);
const satangPerBaht = BigInt(100);

type Batch = NonNullable<ProductionWorkspace["batch"]>;

function formatBatchCost(value: string | null) {
  if (value === null) return "—";
  const satang = BigInt(value);
  return `฿${integerFormatter.format(satang / satangPerBaht)}.${String(satang % satangPerBaht).padStart(2, "0")}`;
}

function productionPath(page: number, batchId?: string) {
  const params = new URLSearchParams();
  if (page > 1) params.set("page", String(page));
  if (batchId) params.set("batch", batchId);
  return params.size ? `/production?${params}` : "/production";
}

function IngredientUsage({ item, snapshot }: {
  item: Batch["items"][number];
  snapshot: NonNullable<Batch["recipe"]>["items"][number];
}) {
  const unit = ingredientUnitLabels[snapshot.baseUnit];
  return (
    <li className="grid gap-1 rounded-xl border border-border-warm p-3">
      <span className="text-sm font-semibold">{snapshot.name} ({snapshot.code})</span>
      <span className="text-sm text-muted">ตามแผน {item.plannedQuantity} {unit} · ใช้จริง {item.consumedQuantity} {unit}</span>
      <span className="text-sm text-muted">ต้นทุนที่ใช้ {formatBatchCost(item.costMinor)}</span>
      <ul className="grid gap-1 text-sm">
        {item.movements.map((movement) => (
          <li key={movement.id} className="grid gap-1 rounded-lg bg-canvas px-2 py-1">
            <span className="break-all">ล็อต {movement.lotId}</span>
            <span className="text-muted">
              {movement.supplierLot && `ผู้ขาย ${movement.supplierLot} · `}
              {movement.expiresAt && `หมดอายุ ${movement.expiresAt} · `}
              {movement.reason === "PRODUCTION_RETURN" ? "คืนเข้าสต็อก" : "สต็อกเปลี่ยน"} {movement.quantityDelta} {unit}
              {" · "}มูลค่าเปลี่ยน {formatThb(movement.valueDeltaMinor)}
            </span>
            {movement.correctionReason && <span className="break-words text-muted">เหตุผลที่คืน {movement.correctionReason}</span>}
          </li>
        ))}
      </ul>
    </li>
  );
}

function BatchDetails({ batch, lots, onStarted, onReturned, onCompleted }: {
  batch: Batch;
  lots: ProductionWorkspace["lots"];
  onStarted: () => void;
  onReturned: () => void;
  onCompleted: () => void;
}) {
  const recipe = batch.recipe;
  if (!recipe) {
    return <p role="alert" className="text-sm text-danger">ไม่สามารถอ่านข้อมูลสูตรที่บันทึกไว้ในรอบผลิตนี้</p>;
  }
  const ingredientSnapshots = new Map(recipe.items.map((item) => [item.ingredientId, item]));
  return (
    <>
      <div>
        <h3 className="font-semibold">{recipe.name} ({recipe.sku})</h3>
        <p className="text-sm text-muted">สูตรเวอร์ชัน {recipe.version} · {statusText[batch.status]}</p>
        <p className="break-all text-xs text-muted">รอบผลิต {batch.id}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 rounded-xl bg-canvas p-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted">ผลผลิตตามแผน</dt>
          <dd className="font-semibold">{batch.plannedYield} {recipe.unitName}</dd>
        </div>
        <div>
          <dt className="text-muted">ผลผลิตขายได้จริง</dt>
          <dd className="font-semibold">{batch.actualYield === null ? "—" : `${batch.actualYield} ${recipe.unitName}`}</dd>
        </div>
        <div>
          <dt className="text-muted">ของเสีย</dt>
          <dd className="font-semibold">{batch.waste === null ? "—" : `${batch.waste} ${recipe.unitName}`}</dd>
        </div>
        <div>
          <dt className="text-muted">ต้นทุนวัตถุดิบ</dt>
          <dd className="font-semibold">{formatBatchCost(batch.totalCostMinor)}</dd>
        </div>
        <div>
          <dt className="text-muted">เริ่มผลิต</dt>
          <dd>{batch.startedAt ? dateFormatter.format(new Date(batch.startedAt)) : "—"}</dd>
        </div>
        <div>
          <dt className="text-muted">ปิดรอบผลิต</dt>
          <dd>{batch.completedAt ? dateFormatter.format(new Date(batch.completedAt)) : "—"}</dd>
        </div>
      </dl>
      {batch.status === "PLANNED" ? (
        <StartBatchForm key={batch.id} batch={{ ...batch, recipe }} lots={lots} onStarted={onStarted} />
      ) : (
        <div className="grid gap-2">
          <h3 className="font-semibold">วัตถุดิบที่ใช้</h3>
          <ul className="grid gap-2">
            {batch.items.map((item) => {
              const snapshot = ingredientSnapshots.get(item.ingredientId);
              return snapshot ? <IngredientUsage key={item.ingredientId} item={item} snapshot={snapshot} /> : (
                <li className="text-sm text-danger" key={item.ingredientId}>ไม่พบวัตถุดิบนี้ในสูตรที่บันทึกไว้</li>
              );
            })}
          </ul>
        </div>
      )}
      {batch.status === "IN_PROGRESS" && (
        <>
          <ReturnIngredientForm batch={{ ...batch, recipe }} onReturned={onReturned} />
          <CompleteBatchForm batchId={batch.id} unit={recipe.unitName} onCompleted={onCompleted} />
        </>
      )}
    </>
  );
}

export default function ProductionClient({ workspace, page, invalidBatch }: {
  workspace: ProductionWorkspace;
  page: number;
  invalidBatch: boolean;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState("");
  const { batch, batches, recipes, lots, hasNextPage } = workspace;

  function showUpdated(message: string, batchId: string, listingPage = page) {
    setFeedback(message);
    router.replace(productionPath(listingPage, batchId), { scroll: false });
  }

  return (
    <div className={pageStyle}>
      <h1 className={titleStyle}>การผลิต</h1>
      {feedback && <p role="status" className="rounded-lg bg-success-bg p-3 text-sm text-success">{feedback}</p>}
      <section className={`${panelStyle} grid gap-3 p-4`} aria-labelledby="production-plan-title">
        <h2 id="production-plan-title" className="font-bold">วางแผนการผลิต</h2>
        <PlanBatchForm recipes={recipes} onPlanned={(id) => showUpdated("สร้างแผนผลิตแล้ว", id, 1)} />
      </section>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <section className={`${panelStyle} grid min-w-0 gap-3 p-4 xl:order-2`} aria-labelledby="production-batch-title">
          <h2 id="production-batch-title" className="font-bold">รายละเอียดรอบผลิต</h2>
          {batch ? (
            <BatchDetails
              key={batch.id}
              batch={batch}
              lots={lots}
              onStarted={() => showUpdated("เริ่มผลิตและตัดวัตถุดิบแล้ว", batch.id)}
              onReturned={() => showUpdated("คืนวัตถุดิบเข้าล็อตเดิมแล้ว", batch.id)}
              onCompleted={() => showUpdated("ปิดรอบผลิตแล้ว", batch.id)}
            />
          ) : (
            <p className="text-sm text-muted">{invalidBatch ? "ไม่พบรอบผลิตที่เลือก" : "เลือกรอบผลิตจากรายการ"}</p>
          )}
        </section>
        <section className={`${panelStyle} grid min-w-0 gap-3 p-4 xl:order-1`} aria-labelledby="production-list-title">
          <h2 id="production-list-title" className="font-bold">รอบผลิต</h2>
          {batches.length ? (
            <ul className="grid gap-2">
              {batches.map((entry) => (
                <li key={entry.id}>
                  <Link
                    href={productionPath(page, entry.id)}
                    onClick={() => setFeedback("")}
                    aria-current={batch?.id === entry.id ? "true" : undefined}
                    className="grid min-h-11 rounded-xl border border-border-warm px-3 py-2 text-sm hover:bg-canvas aria-current:border-primary"
                  >
                    <span className="font-semibold">
                      {entry.recipe ? `${entry.recipe.name} · สูตรเวอร์ชัน ${entry.recipe.version}` : "ข้อมูลสูตรไม่สมบูรณ์"}
                    </span>
                    <span className="text-muted">{statusText[entry.status]} · {dateFormatter.format(new Date(entry.createdAt))}</span>
                    <span className="break-all text-xs text-muted">{entry.id}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">ไม่มีรอบผลิตในหน้านี้</p>}
          {(page > 1 || hasNextPage) && (
            <nav className="flex flex-wrap gap-2" aria-label="หน้ารายการรอบผลิต">
              {page > 1 && <Link className={secondaryButton} href={productionPath(page - 1)}>หน้าก่อนหน้า</Link>}
              {hasNextPage && <Link className={secondaryButton} href={productionPath(page + 1)}>หน้าถัดไป</Link>}
            </nav>
          )}
        </section>
      </div>
    </div>
  );
}
