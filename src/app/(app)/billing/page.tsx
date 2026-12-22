import { requireUser } from "@/lib/auth";
import Pos from "./Pos";
export default async function Billing() {
  await requireUser();
  return (<div className="space-y-3"><h1 className="text-xl font-semibold">New bill</h1><Pos /></div>);
}
