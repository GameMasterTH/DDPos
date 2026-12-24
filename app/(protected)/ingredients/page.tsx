import IngredientsClient from "@/components/ingredients/IngredientsClient";
import { requireRole } from "@/lib/server/auth";
import { assertBakeryEnabled } from "@/lib/server/bakery";
import { db } from "@/lib/server/db";
import { listIngredientReceipts, listIngredients } from "@/modules/ingredients/service";
import { listSuppliers } from "@/modules/suppliers/service";

export default async function IngredientsPage({
  searchParams,
}: {
  searchParams: Promise<{ receiptsPage?: string }>;
}) {
  const session = await requireRole("MANAGER");
  assertBakeryEnabled();

  const parsedPage = Number((await searchParams).receiptsPage ?? 1);
  const receiptsPage = Number.isInteger(parsedPage) && parsedPage > 0 && parsedPage <= 100_000 ? parsedPage : 1;
  const [ingredients, { receipts, hasNextPage }, suppliers] = await Promise.all([
    listIngredients(db, session.user),
    listIngredientReceipts(db, session.user, receiptsPage),
    listSuppliers(db, session.user),
  ]);

  return (
    <IngredientsClient
      ingredients={ingredients}
      receipts={receipts}
      suppliers={suppliers.map(({ id, name, active }) => ({ id, name, active }))}
      receiptsPage={receiptsPage}
      hasNextPage={hasNextPage}
    />
  );
}
