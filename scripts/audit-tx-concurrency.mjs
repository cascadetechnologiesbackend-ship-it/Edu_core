import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOTS = ["backend/src", "frontend/src", "packages"];
const BASELINE_PATH = path.resolve("scripts/tx-concurrency-baseline.json");
const TX_PARAM_NAMES = new Set([
  "tx",
  "trx",
  "txDb",
  "txOrDb",
  "currentTx",
  "scopedDb",
  "platformDb",
]);
const TX_WRAPPER_CALLS = new Set([
  "withTenant",
  "withPlatformContext",
  "withAuthContext",
  "transaction",
]);
const DB_METHODS = new Set(["select", "insert", "update", "delete", "execute", "query"]);

const IGNORE_DIRS = new Set(["node_modules", ".next", ".next-verify", "dist", "build", "coverage"]);

function walkTsFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) {
        walkTsFiles(path.join(dir, entry.name), out);
      }
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function getCalleeName(expr) {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return "";
}

function isTxScopeFunction(fnNode) {
  const paramNames = new Set();
  for (const p of fnNode.parameters) {
    if (ts.isIdentifier(p.name) && TX_PARAM_NAMES.has(p.name.text)) {
      paramNames.add(p.name.text);
    }
  }
  // Check if fnNode is callback argument to withTenant / withPlatformContext / .transaction(...)
  if (fnNode.parent && ts.isCallExpression(fnNode.parent)) {
    const callee = getCalleeName(fnNode.parent.expression);
    if (TX_WRAPPER_CALLS.has(callee)) {
      for (const p of fnNode.parameters) {
        if (ts.isIdentifier(p.name)) paramNames.add(p.name.text);
      }
    }
  }
  return paramNames;
}

function collectShadowedNames(fnNode) {
  const names = new Set();
  for (const p of fnNode.parameters) {
    if (ts.isIdentifier(p.name)) names.add(p.name.text);
  }
  return names;
}

function inspectPromiseAllArgs(node, activeTxNames, sourceFile) {
  const arg = node.arguments[0];
  if (!arg) return null;

  let hasMapOverTx = false;
  let totalTxUsages = 0;
  let elementsWithTx = 0;

  function scanBranch(subNode, shadowed, insideMap) {
    // Do not attribute operations inside an independent nested withTenant / .transaction pool call
    if (ts.isCallExpression(subNode)) {
      const callee = getCalleeName(subNode.expression);
      if (TX_WRAPPER_CALLS.has(callee)) {
        // Still check if a caller explicitly passes outer `tx` as first/last arg?
        // Only count calls passing an activeTx identifier directly as argument
        for (const a of subNode.arguments) {
          if (ts.isIdentifier(a) && activeTxNames.has(a.text) && !shadowed.has(a.text)) {
            totalTxUsages++;
          }
        }
        return false;
      }
    }

    let branchFound = false;

    if (ts.isFunctionLike(subNode)) {
      const nextShadowed = new Set(shadowed);
      for (const p of collectShadowedNames(subNode)) nextShadowed.add(p);
      ts.forEachChild(subNode, (child) => {
        if (scanBranch(child, nextShadowed, insideMap)) branchFound = true;
      });
      return branchFound;
    }

    if (
      ts.isPropertyAccessExpression(subNode) &&
      ts.isIdentifier(subNode.expression) &&
      activeTxNames.has(subNode.expression.text) &&
      !shadowed.has(subNode.expression.text) &&
      DB_METHODS.has(subNode.name.text)
    ) {
      totalTxUsages++;
      if (insideMap) hasMapOverTx = true;
      branchFound = true;
    } else if (ts.isCallExpression(subNode)) {
      // Passing outer `tx` into a helper function (e.g. someHelper(schoolId, tx))
      for (const a of subNode.arguments) {
        if (ts.isIdentifier(a) && activeTxNames.has(a.text) && !shadowed.has(a.text)) {
          totalTxUsages++;
          if (insideMap) hasMapOverTx = true;
          branchFound = true;
        }
      }
    }

    ts.forEachChild(subNode, (child) => {
      if (scanBranch(child, shadowed, insideMap)) branchFound = true;
    });
    return branchFound;
  }

  if (ts.isArrayLiteralExpression(arg)) {
    for (const elem of arg.elements) {
      if (scanBranch(elem, new Set(), false)) {
        elementsWithTx++;
      }
    }
  } else {
    // e.g. Promise.all(items.map(async (item) => tx.update(...)))
    scanBranch(arg, new Set(), true);
  }

  if (elementsWithTx >= 2 || hasMapOverTx || totalTxUsages >= 2) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    return {
      line: line + 1,
      elementsWithTx,
      hasMapOverTx,
      totalTxUsages,
      txHandles: Array.from(activeTxNames),
      snippet: node.getText(sourceFile).slice(0, 120).replace(/\s+/g, " "),
    };
  }
  return null;
}

function classifyPriority(relPath) {
  const norm = relPath.replace(/\\/g, "/");
  if (norm.includes("__tests__") || /\.test\.tsx?$/.test(norm)) {
    return "P3-TEST";
  }
  if (
    /(accounting|voucher|fee|invoice|payment|payroll|reconcil|cheque|ledger|rollover|concession|worker|admissions|enrollment|export)/i.test(
      norm,
    )
  ) {
    return "P1-WRITE-OR-FINANCE";
  }
  if (norm.startsWith("backend/src/")) {
    return "P2-BACKEND-READ";
  }
  return "P2-FRONTEND-SSR";
}

function analyzeFile(filePath) {
  const relPath = path.relative(process.cwd(), filePath).replace(/\\/g, "/");
  const code = fs.readFileSync(filePath, "utf8");
  const scriptKind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, scriptKind);

  const findings = [];

  function visit(node, scopeStack) {
    let nextStack = scopeStack;

    if (ts.isFunctionLike(node)) {
      const txParams = isTxScopeFunction(node);
      const declared = collectShadowedNames(node);
      nextStack = [...scopeStack, { txParams, declared }];
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Promise" &&
      (node.expression.name.text === "all" || node.expression.name.text === "allSettled")
    ) {
      // Collect currently unshadowed tx identifiers visible at this lexical position
      const activeTxNames = new Set();
      for (const frame of nextStack) {
        for (const d of frame.declared) activeTxNames.delete(d);
        for (const t of frame.txParams) activeTxNames.add(t);
      }

      if (activeTxNames.size > 0) {
        const hit = inspectPromiseAllArgs(node, activeTxNames, sourceFile);
        if (hit) {
          findings.push({
            file: relPath,
            priority: classifyPriority(relPath),
            ...hit,
          });
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, nextStack));
  }

  visit(sourceFile, []);
  return findings;
}

const args = new Set(process.argv.slice(2));
const writeBaseline = args.has("--write-baseline");
const printJson = args.has("--json") || args.has("--report");

const allFiles = ROOTS.flatMap((r) => walkTsFiles(path.resolve(r)));
const findings = allFiles.flatMap((f) => analyzeFile(f));

const byFile = {};
for (const f of findings) {
  byFile[f.file] = (byFile[f.file] || 0) + 1;
}

if (writeBaseline) {
  const sortedBaseline = Object.fromEntries(
    Object.entries(byFile).sort(([a], [b]) => a.localeCompare(b)),
  );
  fs.writeFileSync(
    BASELINE_PATH,
    JSON.stringify(
      {
        description:
          "Frozen legacy baseline of single-transaction Promise.all/allSettled sites after Group C remediation. CI fails on any new file or count increase.",
        generatedAt: new Date().toISOString(),
        totalLegacySites: findings.length,
        totalLegacyFiles: Object.keys(sortedBaseline).length,
        files: sortedBaseline,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    `[audit-tx-concurrency] Wrote baseline: ${findings.length} sites across ${Object.keys(sortedBaseline).length} files.`,
  );
  process.exit(0);
}

if (!fs.existsSync(BASELINE_PATH)) {
  console.error(`[audit-tx-concurrency] Missing baseline file: ${BASELINE_PATH}`);
  process.exit(1);
}

const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
const allowedCounts = baseline.files || {};

const regressions = [];
for (const [file, count] of Object.entries(byFile)) {
  const allowed = allowedCounts[file] ?? 0;
  if (count > allowed) {
    regressions.push({ file, expectedMax: allowed, actual: count });
  }
}

const resolvedFiles = [];
for (const [file, allowed] of Object.entries(allowedCounts)) {
  const actual = byFile[file] ?? 0;
  if (actual < allowed) {
    resolvedFiles.push({ file, baseline: allowed, actual });
  }
}

if (printJson) {
  console.log(
    JSON.stringify(
      {
        scannedFiles: allFiles.length,
        totalSites: findings.length,
        totalFiles: Object.keys(byFile).length,
        regressions,
        resolvedSinceBaseline: resolvedFiles,
        sites: findings,
      },
      null,
      2,
    ),
  );
} else {
  const summaryByPriority = {};
  for (const f of findings) {
    summaryByPriority[f.priority] = (summaryByPriority[f.priority] || 0) + 1;
  }
  console.log(
    `[audit-tx-concurrency] Scanned ${allFiles.length} TypeScript files: ${findings.length} legacy single-tx Promise.all sites across ${Object.keys(byFile).length} files.`,
  );
  console.log("[audit-tx-concurrency] By priority:", JSON.stringify(summaryByPriority));
  if (resolvedFiles.length > 0) {
    console.log(
      `[audit-tx-concurrency] Improved below baseline in ${resolvedFiles.length} files (ratchet candidate).`,
    );
  }
}

if (regressions.length > 0) {
  console.error("[audit-tx-concurrency] REGRESSION DETECTED — new single-tx Promise.all usage:");
  for (const r of regressions) {
    console.error(`  - ${r.file}: actual=${r.actual}, allowedBaselineMax=${r.expectedMax}`);
  }
  process.exit(1);
}

console.log("[audit-tx-concurrency] PASS — zero regressions above frozen baseline.");
