import RecipeWorkspace from "@/components/recipes/RecipeWorkspace";
import {
  inputStyle, labelStyle, pageStyle, panelStyle, secondaryButton, titleStyle,
} from "@/components/ui/styles";
import { requireRole } from "@/lib/server/auth";
import { assertBakeryEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { listRecipeOptions, listRecipeRevisions } from "@/modules/recipes/service";

export default async function RecipesPage({ searchParams }: {
  searchParams: Promise<{ product?: string | string[] }>;
}) {
  const { user } = await requireRole("MANAGER");
  assertBakeryEnabled();

  const { product: requestedProduct } = await searchParams;
  const { products, ingredients } = await listRecipeOptions(db, user);
  const product = products.find(({ id }) => id === requestedProduct) ?? products[0];
  const revisions = product ? await listRecipeRevisions(db, user, product.id) : [];

  return (
    <div className={pageStyle}>
      <h1 className={titleStyle}>สูตรเบเกอรี่</h1>
      {product ? (
        <>
          <form
            action="/recipes"
            key={product.id}
            className={`${panelStyle} flex flex-wrap items-end gap-3 p-4`}
          >
            <label className={`${labelStyle} max-w-md flex-1 basis-52`}>
              สินค้าสำเร็จรูป
              <select name="product" defaultValue={product.id} className={inputStyle}>
                {products.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name} ({option.sku})
                    {(!option.active || option.isBundle) && " · ดูประวัติ"}
                  </option>
                ))}
              </select>
            </label>
            <button className={secondaryButton} type="submit">เปิดสูตร</button>
          </form>
          <RecipeWorkspace key={product.id} product={product} ingredients={ingredients} revisions={revisions} />
        </>
      ) : (
        <p className={`${panelStyle} p-4 text-sm text-muted`}>
          เพิ่มสินค้าจริงที่เปิดใช้งานในเมนูสินค้าก่อนสร้างสูตร
        </p>
      )}
    </div>
  );
}
