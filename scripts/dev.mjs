import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDevEnv } from "./envLoader.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "..");

const { env: loadedEnv, sourcesLoaded, hasEncryptionKey } = loadDevEnv(backendDir, process.env);
console.log(
  `[dev] Environment loaded from ${sourcesLoaded.length ? sourcesLoaded.join(" + ") : "process.env only"} (ENCRYPTION_KEY present: ${hasEncryptionKey})`,
);

const tsxCli = require.resolve("tsx/cli", {
  paths: [backendDir, path.resolve(backendDir, "..")],
});

const port = loadedEnv.BACKEND_PORT || loadedEnv.PORT || "4000";

const child = spawn(
  process.execPath,
  [tsxCli, "watch", "src/server/http.ts"],
  {
    cwd: backendDir,
    env: {
      ...loadedEnv,
      START_HTTP_SERVER: "true",
      PORT: port,
      BACKEND_PORT: port,
      NODE_ENV: loadedEnv.NODE_ENV || "development",
    },
    stdio: "inherit",
  },
);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    child.kill(signal);
  });
}

child.on("exit", (code) => {
  process.exit(code ?? 0);
});
