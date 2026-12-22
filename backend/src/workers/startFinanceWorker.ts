try {
  // Load .env when run directly as standalone worker
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("dotenv").config({ path: ".env" });
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("dotenv").config({ path: "../.env", override: false });
} catch {}

process.env["START_WORKERS"] = "true";
// eslint-disable-next-line @typescript-eslint/no-require-imports
require("./financeAutomation");
