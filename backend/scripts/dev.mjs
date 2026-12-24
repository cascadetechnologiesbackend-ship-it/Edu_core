import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "..");

const tsxCli = require.resolve("tsx/cli", {
  paths: [backendDir, path.resolve(backendDir, "..")],
});

const port = process.env.BACKEND_PORT || process.env.PORT || "4000";

const child = spawn(
  process.execPath,
  [tsxCli, "watch", "src/server/http.ts"],
  {
    cwd: backendDir,
    env: {
      ...process.env,
      START_HTTP_SERVER: "true",
      PORT: port,
      BACKEND_PORT: port,
      NODE_ENV: process.env.NODE_ENV || "development",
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
