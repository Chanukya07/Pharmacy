import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { DEFAULT_PASSWORDS } from "@/lib/passwords";
import { requireOwner } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import ActionForm from "@/components/ActionForm";
import { addUser, resetPassword, saveStore, setUserActive } from "./actions";

export default async function Settings() {
  await requireOwner();
  const [s, users] = await Promise.all([getSettings(), db.user.findMany({ orderBy: { username: "asc" } })]);
  const weak = (await Promise.all(users.filter((u) => u.active).map(async (u) =>
    (await Promise.all(DEFAULT_PASSWORDS.map((p) => bcrypt.compare(p, u.passwordHash)))).some(Boolean) ? u.username : null))).filter(Boolean);
  const t = (name: string, label: string, v: string | number) => <div><label className="label">{label}</label><input name={name} defaultValue={v} className="input" /></div>;
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Settings</h1>
      <ActionForm action={saveStore} className="card grid grid-cols-1 gap-3 md:grid-cols-3">
        {t("storeName", "Store name", s.storeName)}{t("address", "Address", s.address)}{t("phone", "Phone", s.phone)}
        {t("gstin", "GSTIN", s.gstin)}{t("stateCode", "State code (e.g. 36)", s.stateCode)}{t("dlNo", "Drug licence no.", s.dlNo)}
        {t("pharmacist", "Pharmacist name / reg. no.", s.pharmacist)}{t("invoicePrefix", "Invoice prefix", s.invoicePrefix)}
        <div><label className="label">Default print format</label><select name="printFormat" defaultValue={s.printFormat} className="input">{["A4", "A5", "80mm", "58mm"].map((f) => <option key={f}>{f}</option>)}</select></div>
        {t("lowStockLevel", "Low stock level (units)", s.lowStockLevel)}{t("nearExpiryDays", "Near-expiry window (days)", s.nearExpiryDays)}{t("footerNote", "Invoice footer", s.footerNote)}
        {t("upiId", "UPI ID for payment QR (optional)", s.upiId)}
        <div>
          <label className="label">Logo (PNG or JPEG, under 200 KB)</label>
          <input type="file" name="logo" accept="image/png,image/jpeg" className="text-sm" />
          {s.logo && (<div className="mt-1 flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.logo} alt="Current logo" className="h-10" /><label className="text-xs"><input type="checkbox" name="removeLogo" /> Remove</label></div>)}
        </div>
        <div className="flex items-end"><button className="btn">Save</button></div>
      </ActionForm>
      <div className="card space-y-3">
        <div className="text-sm font-medium">Users</div>
        {weak.length > 0 && <p role="alert" className="text-sm text-red-600">{weak.join(", ")}: still using a published default password. Reset it below now.</p>}
        <ActionForm action={addUser} className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <input name="username" placeholder="Username" className="input" required /><input name="name" placeholder="Full name" className="input" />
          <input name="password" type="password" placeholder="Password (8+)" className="input" required />
          <select name="role" className="input"><option value="STAFF">Staff</option><option value="OWNER">Owner</option></select><button className="btn">Add user</button>
        </ActionForm>
        <table className="w-full"><tbody>{users.map((u) => (
          <tr key={u.id} className="tr"><td className="td">{u.username}</td><td className="td">{u.role}</td><td className="td">{u.active ? "Active" : "Disabled"}</td>
            <td className="td"><ActionForm action={setUserActive.bind(null, u.id, !u.active)}><button className="text-sm underline">{u.active ? "Disable" : "Enable"}</button></ActionForm></td>
            <td className="td"><ActionForm action={resetPassword} className="flex flex-wrap gap-1"><input type="hidden" name="id" value={u.id} /><input name="password" type="password" placeholder="New password" className="input py-1" /><button className="btn-ghost">Reset</button></ActionForm></td></tr>))}</tbody></table>
      </div>
    </div>
  );
}
