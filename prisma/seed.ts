import { PrismaClient, Schedule } from "@prisma/client";
import bcrypt from "bcryptjs";
import { passwordProblem } from "../src/lib/passwords";

const db = new PrismaClient();

// [name, brand, manufacturer, salt, strength, form, packSize, hsn, gst, schedule, mrp per pack (rupees)]
// Sample data only. Prices are illustrative, not real MRPs.
type Row = [string, string, string, string, string, string, number, string, number, Schedule, number];
const P: Row[] = [
  ["Dolo 650", "Dolo", "Sample Pharma A", "paracetamol", "650mg", "Tablet", 15, "3004", 5, "NONE", 33],
  ["Crocin 500", "Crocin", "Sample Pharma B", "paracetamol", "500mg", "Tablet", 15, "3004", 5, "NONE", 30],
  ["Calpol 500", "Calpol", "Sample Pharma C", "paracetamol", "500mg", "Tablet", 15, "3004", 5, "NONE", 28],
  ["Paracip 650", "Paracip", "Sample Pharma D", "paracetamol", "650mg", "Tablet", 15, "3004", 5, "NONE", 30],
  ["Azithral 500", "Azithral", "Sample Pharma E", "azithromycin", "500mg", "Tablet", 5, "3004", 5, "H", 120],
  ["Azee 500", "Azee", "Sample Pharma F", "azithromycin", "500mg", "Tablet", 5, "3004", 5, "H", 115],
  ["Augmentin 625", "Augmentin", "Sample Pharma G", "amoxicillin + clavulanic acid", "500mg+125mg", "Tablet", 10, "3004", 5, "H", 210],
  ["Moxikind-CV 625", "Moxikind-CV", "Sample Pharma H", "amoxicillin + clavulanic acid", "500mg+125mg", "Tablet", 10, "3004", 5, "H", 195],
  ["Mox 500", "Mox", "Sample Pharma I", "amoxicillin", "500mg", "Capsule", 10, "3004", 5, "H", 85],
  ["Cifran 500", "Cifran", "Sample Pharma J", "ciprofloxacin", "500mg", "Tablet", 10, "3004", 5, "H", 70],
  ["Ciplox 500", "Ciplox", "Sample Pharma K", "ciprofloxacin", "500mg", "Tablet", 10, "3004", 5, "H", 68],
  ["Pan 40", "Pan", "Sample Pharma L", "pantoprazole", "40mg", "Tablet", 15, "3004", 5, "H", 155],
  ["Pantocid 40", "Pantocid", "Sample Pharma M", "pantoprazole", "40mg", "Tablet", 15, "3004", 5, "H", 150],
  ["Pantop 40", "Pantop", "Sample Pharma N", "pantoprazole", "40mg", "Tablet", 15, "3004", 5, "H", 140],
  ["Omez 20", "Omez", "Sample Pharma O", "omeprazole", "20mg", "Capsule", 10, "3004", 5, "H", 60],
  ["Ocid 20", "Ocid", "Sample Pharma P", "omeprazole", "20mg", "Capsule", 10, "3004", 5, "H", 55],
  ["Rantac 150", "Rantac", "Sample Pharma Q", "ranitidine", "150mg", "Tablet", 30, "3004", 5, "NONE", 40],
  ["Cetzine 10", "Cetzine", "Sample Pharma R", "cetirizine", "10mg", "Tablet", 10, "3004", 5, "NONE", 25],
  ["Okacet 10", "Okacet", "Sample Pharma S", "cetirizine", "10mg", "Tablet", 10, "3004", 5, "NONE", 22],
  ["Allegra 120", "Allegra", "Sample Pharma T", "fexofenadine", "120mg", "Tablet", 10, "3004", 5, "NONE", 190],
  ["Montair LC", "Montair-LC", "Sample Pharma U", "montelukast + levocetirizine", "10mg+5mg", "Tablet", 10, "3004", 5, "H", 215],
  ["Telma 40", "Telma", "Sample Pharma V", "telmisartan", "40mg", "Tablet", 15, "3004", 5, "H", 160],
  ["Telsartan 40", "Telsartan", "Sample Pharma W", "telmisartan", "40mg", "Tablet", 15, "3004", 5, "H", 145],
  ["Amlong 5", "Amlong", "Sample Pharma X", "amlodipine", "5mg", "Tablet", 15, "3004", 5, "H", 45],
  ["Amlokind 5", "Amlokind", "Sample Pharma Y", "amlodipine", "5mg", "Tablet", 15, "3004", 5, "H", 40],
  ["Ecosprin 75", "Ecosprin", "Sample Pharma Z", "aspirin", "75mg", "Tablet", 14, "3004", 5, "NONE", 6],
  ["Atorva 10", "Atorva", "Sample Pharma A", "atorvastatin", "10mg", "Tablet", 15, "3004", 5, "H", 110],
  ["Storvas 10", "Storvas", "Sample Pharma B", "atorvastatin", "10mg", "Tablet", 15, "3004", 5, "H", 105],
  ["Glycomet 500", "Glycomet", "Sample Pharma C", "metformin", "500mg", "Tablet", 20, "3004", 5, "H", 35],
  ["Obimet 500", "Obimet", "Sample Pharma D", "metformin", "500mg", "Tablet", 20, "3004", 5, "H", 32],
  ["Amaryl 1", "Amaryl", "Sample Pharma E", "glimepiride", "1mg", "Tablet", 30, "3004", 5, "H", 150],
  ["Eltroxin 50", "Eltroxin", "Sample Pharma F", "levothyroxine", "50mcg", "Tablet", 100, "3004", 5, "H", 190],
  ["Thyronorm 50", "Thyronorm", "Sample Pharma G", "levothyroxine", "50mcg", "Tablet", 120, "3004", 5, "H", 220],
  ["Combiflam", "Combiflam", "Sample Pharma H", "ibuprofen + paracetamol", "400mg+325mg", "Tablet", 20, "3004", 5, "NONE", 45],
  ["Brufen 400", "Brufen", "Sample Pharma I", "ibuprofen", "400mg", "Tablet", 15, "3004", 5, "NONE", 32],
  ["Voveran 50", "Voveran", "Sample Pharma J", "diclofenac", "50mg", "Tablet", 10, "3004", 5, "H", 28],
  ["Zerodol-P", "Zerodol-P", "Sample Pharma K", "aceclofenac + paracetamol", "100mg+325mg", "Tablet", 10, "3004", 5, "H", 90],
  ["Shelcal 500", "Shelcal", "Sample Pharma L", "calcium + vitamin d3", "500mg+250iu", "Tablet", 15, "3004", 5, "NONE", 130],
  ["Becosules", "Becosules", "Sample Pharma M", "vitamin b complex", "std", "Capsule", 20, "3004", 5, "NONE", 48],
  ["Limcee 500", "Limcee", "Sample Pharma N", "vitamin c", "500mg", "Tablet", 15, "3004", 5, "NONE", 25],
  ["Digene Gel", "Digene", "Sample Pharma O", "antacid", "170ml", "Syrup", 1, "3004", 5, "NONE", 105],
  ["Benadryl Cough", "Benadryl", "Sample Pharma P", "diphenhydramine", "150ml", "Syrup", 1, "3004", 5, "NONE", 115],
  ["Ascoril LS", "Ascoril-LS", "Sample Pharma Q", "ambroxol + levosalbutamol + guaifenesin", "100ml", "Syrup", 1, "3004", 5, "H", 125],
  ["ORS Powder", "Electral", "Sample Pharma R", "oral rehydration salts", "21.8g", "Powder", 1, "3004", 5, "NONE", 22],
  ["Betadine 5%", "Betadine", "Sample Pharma S", "povidone iodine", "5%", "Ointment", 1, "3004", 5, "NONE", 78],
  ["Volini Gel", "Volini", "Sample Pharma T", "diclofenac gel", "30g", "Gel", 1, "3004", 5, "NONE", 140],
  ["Alprax 0.25", "Alprax", "Sample Pharma U", "alprazolam", "0.25mg", "Tablet", 10, "3004", 5, "H1", 20],
  ["Restyl 0.5", "Restyl", "Sample Pharma V", "alprazolam", "0.5mg", "Tablet", 10, "3004", 5, "H1", 28],
  ["Tramazac 50", "Tramazac", "Sample Pharma W", "tramadol", "50mg", "Capsule", 10, "3004", 5, "H1", 55],
  ["Nitrazepam 10", "Nitravet", "Sample Pharma X", "nitrazepam", "10mg", "Tablet", 10, "3004", 5, "H1", 24],
  ["Surgical Mask 3ply", "Mask", "Sample Medical A", "none", "3ply", "Device", 50, "6307", 5, "NONE", 100],
];

const inMonths = (m: number) => { const d = new Date(); d.setMonth(d.getMonth() + m); d.setDate(1); return d; };

/** Creates a login that does not exist yet. There is no default password. */
async function addUser(username: string, name: string, role: "OWNER" | "STAFF", variable: string) {
  if (await db.user.findUnique({ where: { username } })) return;
  const password = process.env[variable] ?? "";
  const problem = passwordProblem(password);
  if (problem) throw new Error(`Set ${variable} in .env: ${problem}`);
  await db.user.create({ data: { username, name, role, passwordHash: await bcrypt.hash(password, 10) } });
}

async function main() {
  await db.setting.upsert({ where: { id: 1 }, update: {}, create: { id: 1, storeName: "Ravi Medical Stores" } });

  const username = (process.env.SEED_OWNER_USERNAME || "owner").toLowerCase();
  await addUser(username, "Owner", "OWNER", "SEED_OWNER_PASSWORD");
  if (process.env.SEED_STAFF_PASSWORD) await addUser("staff", "Counter Staff", "STAFF", "SEED_STAFF_PASSWORD");

  if (process.env.SEED_SAMPLES === "no") return;

  const sup = (await db.supplier.findFirst({ where: { name: "Sample Distributors" } })) ??
    (await db.supplier.create({ data: { name: "Sample Distributors", gstin: "36AAAAA0000A1Z5", stateCode: "36", phone: "9000000000" } }));

  if ((await db.product.count()) > 0) { console.log("Products already seeded."); return; }

  let i = 0;
  for (const r of P) {
    const [name, brand, manufacturer, salt, strength, form, packSize, hsn, gstRate, schedule, mrp] = r;
    const product = await db.product.create({
      data: { name, brand, manufacturer, salt, strength, form, packSize, hsn, gstRate, schedule, reorderLevel: packSize * 2 },
    });
    // Two batches per product: one earlier expiry, one later. A few near-expiry for alerts.
    const nearExpiry = i % 11 === 0;
    const mrpPaise = Math.round(mrp * 100);
    for (const [k, months] of [[1, nearExpiry ? 2 : 8], [2, 20]] as const) {
      await db.batch.create({
        data: {
          productId: product.id, batchNo: `B${String(i + 1).padStart(3, "0")}${k}`, expiry: inMonths(months),
          mrpPaise, purchasePaise: Math.round(mrpPaise * 0.72), qty: packSize * (k === 1 ? 6 : 10),
        },
      });
    }
    i++;
  }
  console.log(`Seeded ${await db.product.count()} sample products.`);
}

main().finally(() => db.$disconnect());
