import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, "..");

/**
 * Bundles local backend TypeScript/TSX modules while keeping npm packages
 * and compiled `@schoolmitra/*` packages external (resolved via node_modules).
 */
const externalizeNpmPlugin = {
  name: "externalize-npm-packages",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^[^./@]/ }, (args) => {
      if (args.kind === "entry-point" || /^[A-Za-z]:[\\/]/.test(args.path)) {
        return undefined;
      }
      return {
        path: args.path,
        external: true,
      };
    });

    pluginBuild.onResolve({ filter: /^@/ }, (args) => {
      if (args.path.startsWith("@/")) {
        return undefined; // Let esbuild resolve tsconfig @/* path aliases
      }
      return { path: args.path, external: true };
    });
  },
};

async function runBuild() {
  const distDir = path.join(backendRoot, "dist");
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  const commonOptions = {
    bundle: true,
    platform: "node",
    target: "node20",
    format: "cjs",
    sourcemap: true,
    tsconfig: path.join(backendRoot, "tsconfig.build.json"),
    plugins: [externalizeNpmPlugin],
    logLevel: "info",
  };

  await build({
    ...commonOptions,
    entryPoints: [path.join(backendRoot, "src/server/http.ts")],
    outfile: path.join(distDir, "server.js"),
  });

  await build({
    ...commonOptions,
    entryPoints: [path.join(backendRoot, "src/workers/startFinanceWorker.ts")],
    outfile: path.join(distDir, "worker.js"),
  });

  const fontsSrc = path.join(backendRoot, "src/lib/pdf/fonts");
  if (fs.existsSync(fontsSrc)) {
    for (const file of fs.readdirSync(fontsSrc)) {
      if (file.endsWith(".ttf")) {
        fs.copyFileSync(path.join(fontsSrc, file), path.join(distDir, file));
      }
    }
  }

  console.log("✅ Backend standalone build complete: dist/server.js & dist/worker.js");
}

runBuild().catch((err) => {
  console.error("❌ Backend build failed:", err);
  process.exit(1);
});
