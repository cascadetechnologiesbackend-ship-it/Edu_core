/**
 * Convenience root wrapper to factory-reset all database rows while preserving
 * Super Admin credentials ONLY.
 *
 * Usage (from repo root):
 *   node reset-db.mjs
 */
import { spawnSync } from "node:child_process";

const isWin = process.platform === "win32";
const result = spawnSync(
  isWin ? "pnpm.cmd" : "pnpm",
  ["--filter", "@schoolmitra/database", "run", "db:reset"],
  {
    stdio: "inherit",
    env: process.env,
    shell: isWin,
  },
);

if (result.status !== 0) {
  console.error("\nDatabase reset failed with exit code:", result.status);
  process.exit(result.status ?? 1);
}

console.log("\n✅ Database reset complete. Only Super Admin credentials were kept.");
