import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const outDir = path.join(rootDir, "dist-packages");

const packages = [
  { dir: "packages/validators", name: "@schoolmitra/validators" },
  { dir: "packages/entity-engine", name: "@schoolmitra/entity-engine" },
  { dir: "database", name: "@schoolmitra/database" },
];

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const pkg of packages) {
  const pkgPath = path.join(rootDir, pkg.dir);
  console.log(`Building ${pkg.name}...`);
  execFileSync("pnpm", ["run", "build"], {
    cwd: pkgPath,
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  console.log(`Packing ${pkg.name} -> dist-packages/...`);
  execFileSync("pnpm", ["pack", "--pack-destination", outDir], {
    cwd: pkgPath,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

console.log("\n✅ Compiled shared packages packed cleanly in dist-packages/:");
for (const file of fs.readdirSync(outDir)) {
  console.log(`  - dist-packages/${file}`);
}
