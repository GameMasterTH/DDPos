import { requireAuth } from "@/lib/server/auth";

export default async function TransactionsPage() {
  await requireAuth();

  return (
    <div className="p-8">
      <h1 className="text-5xl font-bold mb-8">Transactions</h1>

      <div className="bg-white rounded-xl shadow p-6">
        <h2 className="text-xl font-semibold mb-2">Transaction History</h2>

        <p className="text-gray-500">
          Sales history and reports will appear here.
        </p>
      </div>
    </div>
  );
}
