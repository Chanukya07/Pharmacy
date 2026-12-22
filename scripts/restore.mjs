// npm run restore -- backups/<file>.dump --yes   (replaces everything in the database)
import { openSync } from "node:fs";
import { pgCommand } from "./pg.mjs";

const [file, confirm] = process.argv.slice(2);
if (!file || confirm !== "--yes") {
  console.error("Usage: npm run restore -- <backup file> --yes\nThis REPLACES all data in the database. Stop the app first.");
  process.exit(1);
}
try {
  // One transaction: a restore that fails leaves the database as it was.
  pgCommand("pg_restore", ["--clean", "--if-exists", "--no-owner", "--single-transaction"], [openSync(file, "r"), "inherit", "inherit"]);
  console.log("Restored. Now run: npx prisma migrate deploy");
} catch (e) {
  console.error(`RESTORE FAILED, nothing was changed: ${e.message}`);
  process.exit(1);
}
