import { defineConfig } from "vitest/config";
import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env.local"), override: true });

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\/lib\/(.*)$/, replacement: path.resolve(__dirname, "./src/lib/$1") },
      { find: /^@\/server\/(.*)$/, replacement: path.resolve(__dirname, "./src/server/$1") },
      { find: /^@\/workers\/(.*)$/, replacement: path.resolve(__dirname, "./src/workers/$1") },
      { find: /^@\/(.*)$/, replacement: path.resolve(__dirname, "./src/$1") },
    ],
  },
  test: {
    environment: "node",
    globals: true,
    exclude: ["**/node_modules/**", "**/dist/**"],
    poolOptions: {
      threads: { maxThreads: 4, minThreads: 1 },
      forks: { maxForks: 4, minForks: 1 },
    },
  },
});
