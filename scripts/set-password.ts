// npm run set-password -- <username>   (for a forgotten or default password)
import { createInterface } from "node:readline/promises";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { passwordProblem } from "../src/lib/passwords";

async function main() {
  const username = process.argv[2]?.trim().toLowerCase();
  if (!username) throw new Error("Usage: npm run set-password -- <username>");
  const db = new PrismaClient();
  try {
    const user = await db.user.findUnique({ where: { username } });
    if (!user) throw new Error(`No user called "${username}"`);
    let password = process.env.NEW_PASSWORD;
    if (!password) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      password = await rl.question("New password (it will be visible): ");
      rl.close();
    }
    const problem = passwordProblem(password);
    if (problem) throw new Error(problem);
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(password, 10), sessionVersion: { increment: 1 }, failedLogins: 0, lockedUntil: null },
    });
    console.log(`Password changed for ${username}.`);
  } finally {
    await db.$disconnect();
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
