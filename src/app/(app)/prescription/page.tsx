import { requireUser } from "@/lib/auth";
import Review from "./Review";

export default async function PrescriptionPage() {
  await requireUser();
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">Scan prescription</h1>
      {process.env.ANTHROPIC_API_KEY ? <Review /> : (
        <div className="card text-sm">
          Prescription reading is not configured. Set <code>ANTHROPIC_API_KEY</code> in the server&apos;s environment and restart. Billing works as usual without it.
        </div>
      )}
    </div>
  );
}

// Reading a photo can take a while (Vercel's default limit is shorter).
export const maxDuration = 120;
