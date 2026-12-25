#!/usr/bin/env node
/**
 * REQ-0316 UAT runner. Fail closed if REQ-0317 process-continuity-gate is missing.
 * Runtime code does not import this file.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const gate = path.join(here, "process-continuity-gate.mjs");

try {
  await access(gate);
} catch {
  console.error("[req0316] FAIL closed: scripts/uat/process-continuity-gate.mjs is missing; refusing to skip REQ-0317 continuity checks");
  process.exit(2);
}

const imported = await import(gate);
if (typeof imported.evaluateProcessContinuity !== "function" && typeof imported.default !== "function") {
  console.error("[req0316] FAIL closed: process-continuity-gate.mjs does not export an evaluator");
  process.exit(2);
}

console.error("[req0316] continuity gate present; Docker UAT is executed by the parent agent");
