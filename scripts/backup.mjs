// npm run backup  -> backups/pharmacy-<date-time>.dump (keeps the newest 30)
import { closeSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { pgCommand } from "./pg.mjs";

const dir = process.env.BACKUP_DIR || "backups";
const stamp = new Date().toLocaleString("sv-SE").replace(" ", "_").replaceAll(":", "");
const file = path.join(dir, `pharmacy-${stamp}.dump`);
const part = `${file}.part`;
mkdirSync(dir, { recursive: true });
const out = openSync(part, "w", 0o600);
try {
  pgCommand("pg_dump", ["-Fc", "--no-owner"], ["ignore", out, "inherit"]);
  closeSync(out);
  if (!statSync(part).size) throw new Error("The backup came out empty");
  renameSync(part, file);
} catch (e) {
  rmSync(part, { force: true });
  console.error(`BACKUP FAILED: ${e.message}`);
  process.exit(1);
}
for (const old of readdirSync(dir).filter((f) => /^pharmacy-.*\.dump$/.test(f)).sort().slice(0, -30)) rmSync(path.join(dir, old));
console.log(`Saved ${file}. Copy it to a USB drive or cloud folder: a backup on the same disk is lost with the disk.`);
