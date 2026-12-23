// Shared by backup and restore. Uses the PostgreSQL tools on this computer, else the ones in Docker.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

/** The Windows installer does not put the PostgreSQL tools on the PATH, so look where it puts them. */
function findTool(tool) {
  if (process.platform !== "win32") return tool;
  const root = path.join(process.env.ProgramFiles || "C:\\Program Files", "PostgreSQL");
  if (!existsSync(root)) return tool;
  const found = readdirSync(root).sort((a, b) => Number(b) - Number(a)).map((v) => path.join(root, v, "bin", `${tool}.exe`)).find(existsSync);
  return found ?? tool;
}

export function pgCommand(tool, args, stdio) {
  try { process.loadEnvFile(); } catch { /* no .env file: use the environment */ }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const url = new URL(process.env.DATABASE_URL);
  const user = decodeURIComponent(url.username), db = url.pathname.slice(1);
  // Passed through the environment so the password does not show in the process list.
  const env = {
    ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: user,
    PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: db,
    ...(url.searchParams.get("sslmode") ? { PGSSLMODE: url.searchParams.get("sslmode") } : {}),
  };
  const exe = findTool(tool);
  const local = !spawnSync(exe, ["--version"]).error;
  if (!local && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error(`Install the PostgreSQL tools (${tool}) to reach ${url.hostname}`);
  const target = tool === "pg_restore" ? ["-d", db] : [];
  const r = local
    ? spawnSync(exe, [...args, ...target], { env, stdio })
    : spawnSync("docker", ["compose", "exec", "-T", "db", tool, "-U", user, ...args, ...(target.length ? target : [db])], { stdio });
  if (r.error) throw new Error(`Could not run ${local ? tool : "docker"}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${tool} failed`);
}
