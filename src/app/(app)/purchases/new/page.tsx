import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { saveSupplier } from "../actions";
import ActionForm from "@/components/ActionForm";
import PurchaseForm from "./PurchaseForm";

export default async function NewPurchase() {
  await requireUser();
  const suppliers = await db.supplier.findMany({ orderBy: { name: "asc" } });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Enter purchase</h1>
      <details className="card"><summary className="cursor-pointer text-sm font-medium">Add a supplier</summary>
        <ActionForm action={saveSupplier} className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
          <div><label className="label">Name</label><input name="name" className="input" required /></div>
          <div><label className="label">GSTIN</label><input name="gstin" className="input" /></div>
          <div><label className="label">Phone</label><input name="phone" className="input" /></div>
          <div><label className="label">State code</label><input name="stateCode" defaultValue="36" className="input" /></div>
          <div className="flex items-end"><button className="btn">Add</button></div>
        </ActionForm>
      </details>
      <PurchaseForm key={suppliers.length} suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))} />
    </div>
  );
}
