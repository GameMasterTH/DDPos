"use client";

import { useState } from "react";
import { inputStyle, labelStyle, panelStyle } from "@/components/ui/styles";
import { DEFAULT_LOCALE, DEFAULT_TIMEZONE } from "@/lib/currency";
import { ingredientUnitLabels } from "@/modules/ingredients/schema";
import { scaleRecipeQuantities } from "@/modules/recipes/schema";
import type { RecipeDTO } from "@/modules/recipes/service";

const publishedAt = new Intl.DateTimeFormat(DEFAULT_LOCALE, {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: DEFAULT_TIMEZONE,
});

function RecipePreview({ revision, unitName }: { revision: RecipeDTO; unitName: string }) {
  const [targetYield, setTargetYield] = useState(String(revision.expectedYield));
  const preview = scaleRecipeQuantities(revision.expectedYield, Number(targetYield), revision.items);
  const problem = !preview.ok
    ? preview.reason === "YIELD" ? "กรอกจำนวนผลผลิตเป็นจำนวนเต็มมากกว่า 0"
      : preview.reason === "QUANTITY"
        ? `ปริมาณ ${revision.items[preview.itemIndex].name} เกินขีดจำกัดที่รองรับ`
        : `ปริมาณ ${revision.items[preview.itemIndex].name} เกินความละเอียดของหน่วย ลองเลือกจำนวนผลผลิตอื่น`
    : null;

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        ผลผลิตตามสูตร {revision.expectedYield} {unitName} · เผยแพร่ {publishedAt.format(new Date(revision.createdAt))}
      </p>
      <label className={`${labelStyle} max-w-xs`}>
        จำนวนผลผลิตที่ต้องการ ({unitName})
        <input
          className={inputStyle}
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          max={2_147_483_647}
          value={targetYield}
          onChange={(event) => setTargetYield(event.target.value)}
          aria-invalid={Boolean(problem)}
          aria-describedby={problem ? "recipe-scale-problem" : undefined}
        />
      </label>
      {problem && <p id="recipe-scale-problem" role="status" className="text-sm text-danger">{problem}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-80 text-left text-sm">
          <thead className="bg-canvas text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-2">วัตถุดิบ</th>
              <th scope="col" className="px-3 py-2 text-right">ตามสูตร</th>
              <th scope="col" className="px-3 py-2 text-right">หลังปรับ</th>
              <th scope="col" className="px-3 py-2">หน่วย</th>
            </tr>
          </thead>
          <tbody>
            {revision.items.map((item, index) => (
              <tr key={item.ingredientId} className="border-t border-border-warm">
                <th scope="row" className="px-3 py-2 font-medium">
                  {item.name}
                  <span className="block text-xs text-muted">{item.code}{!item.active && " · ปิดใช้งาน"}</span>
                </th>
                <td className="px-3 py-2 text-right tabular-nums">{item.quantity}</td>
                <td className="px-3 py-2 text-right tabular-nums">{preview.ok ? preview.quantities[index] : "—"}</td>
                <td className="px-3 py-2">{ingredientUnitLabels[item.baseUnit]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function RecipeHistory({ revisions, unitName }: { revisions: RecipeDTO[]; unitName: string }) {
  const [selectedId, setSelectedId] = useState("");
  const revision = revisions.find(({ id }) => id === selectedId) ?? revisions[0];

  return (
    <section className={`${panelStyle} grid content-start gap-3 p-4`} aria-labelledby="recipe-history-title">
      <h2 id="recipe-history-title" className="font-bold">ประวัติสูตรและปรับสัดส่วน</h2>
      {revision ? (
        <>
          <label className={`${labelStyle} max-w-xs`}>
            เวอร์ชันสูตร
            <select className={inputStyle} value={revision.id} onChange={(event) => setSelectedId(event.target.value)}>
              {revisions.map((option) => (
                <option key={option.id} value={option.id}>
                  เวอร์ชัน {option.version} {option.active ? "· ปัจจุบัน" : ""}
                </option>
              ))}
            </select>
          </label>
          <RecipePreview key={revision.id} revision={revision} unitName={unitName} />
        </>
      ) : <p className="text-sm text-muted">สินค้านี้ยังไม่มีสูตรที่เผยแพร่</p>}
    </section>
  );
}
