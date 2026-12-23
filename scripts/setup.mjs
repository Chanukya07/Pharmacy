// First-time setup and updates for a shop computer. Uses only Node, so it runs before "npm install".
// Safe to run again: an existing .env and its data are left alone.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const ask = async (q) => { process.stdout.write(q); return ((await lines.next()).value ?? "").trim(); };
const fail = (m) => { console.error(`\nSETUP STOPPED: ${m}`); process.exit(1); };
function run(command, env, why) {
  console.log(`\n> ${command}`);
  const r = spawnSync(command, { shell: true, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } });
  if (r.status !== 0) fail(why);
}

const fresh = !existsSync(".env");
let env = {}, owner = "", samples = false;
if (fresh) {
  const dbPassword = await ask("PostgreSQL password (the one you chose when installing PostgreSQL): ");
  while (owner.length < 8) owner = await ask("Choose a password to sign in to the app (8+ characters): ");
  samples = /^y/i.test(await ask("Add sample medicines to try the app? Say no for your real shop. (y/N): "));
  env = {
    DATABASE_URL: `postgresql://postgres:${encodeURIComponent(dbPassword)}@localhost:5432/pharmacy`,
    SESSION_SECRET: randomBytes(32).toString("hex"),
  };
}

run("npm install", env, "npm install failed. The first install needs internet.");
run("npx prisma migrate deploy", env, "Could not reach the database. Check that PostgreSQL is installed and the password is right.");
if (fresh) run("npm run db:seed", { ...env, SEED_OWNER_PASSWORD: owner, SEED_SAMPLES: samples ? "yes" : "no" }, "Could not create the login.");
run("npm run build", env, "The build failed.");
// Written last, so a failed first run asks the questions again.
if (fresh) writeFileSync(".env", Object.entries(env).map(([k, v]) => `${k}="${v}"\n`).join(""), { mode: 0o600 });
console.log(`\nDone. Start the app with windows\\start.bat${fresh ? ", then sign in as \"owner\"." : "."}`);
process.exit(0);
