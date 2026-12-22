import ActionForm from "@/components/ActionForm";
import { saveProduct } from "./actions";
import type { Product } from "@prisma/client";

export default function ProductForm({ p }: { p?: Product }) {
  const f = (name: string, label: string, def: string | number = "", type = "text") => (
    <div><label className="label">{label}</label><input name={name} type={type} defaultValue={def} className="input" required={name === "name"} /></div>
  );
  return (
    <ActionForm action={saveProduct} keepValues clearOnSuccess={!p} className="card grid grid-cols-2 gap-3 md:grid-cols-4">
      {p && <input type="hidden" name="id" value={p.id} />}
      {f("name", "Medicine name", p?.name)}
      {f("brand", "Brand", p?.brand)}
      {f("manufacturer", "Manufacturer", p?.manufacturer)}
      {f("salt", "Composition (salt)", p?.salt)}
      {f("strength", "Strength", p?.strength)}
      {f("form", "Form", p?.form ?? "Tablet")}
      {f("packSize", "Pack size (units)", p?.packSize ?? 10, "number")}
      {f("packUnit", "Pack unit", p?.packUnit ?? "strip")}
      {f("hsn", "HSN", p?.hsn ?? "3004")}
      <div><label className="label">GST %</label>
        <select name="gstRate" defaultValue={p && [0, 5, 18, 40].includes(p.gstRate) ? p.gstRate : 5} className="input">{[0, 5, 18, 40].map((r) => <option key={r}>{r}</option>)}</select></div>
      <div><label className="label">Schedule</label>
        <select name="schedule" defaultValue={p?.schedule ?? "NONE"} className="input">{["NONE", "H", "H1", "X"].map((r) => <option key={r}>{r}</option>)}</select></div>
      {f("reorderLevel", "Reorder level (units)", p?.reorderLevel ?? 0, "number")}
      <div className="col-span-2 flex items-end md:col-span-4"><button className="btn">{p ? "Save changes" : "Add product"}</button></div>
    </ActionForm>
  );
}
