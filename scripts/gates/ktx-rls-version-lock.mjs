#!/usr/bin/env node
/**
 * REQ-0137 Phase 0A KTX Version Lock Gate.
 *
 * Ensures the bundled `@kaelio/ktx` version pinned in `Dockerfile` matches
 * `LOCKED_KTX_VERSION` (`0.16.0`). Any upgrade to `@kaelio/ktx` invalidates
 * Phase 0A/0B/0C/0D compile-behavior proofs for controlled RLS analytical
 * query shapes and MUST re-run Phase 0 verification before updating this lock.
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const LOCKED_KTX_VERSION = "0.16.0";

export function checkKtxRlsVersionLock(dockerfileContent) {
  const match = dockerfileContent.match(/^\s*ARG\s+KTX_VERSION\s*=\s*([^\s#]+)/m);
  if (!match) {
    return {
      ok: false,
      reason: "missing_arg_ktx_version",
      message: "Dockerfile is missing `ARG KTX_VERSION=...` required by REQ-0137 Phase 0A lock."
    };
  }
  const actual = match[1].trim();
  if (actual !== LOCKED_KTX_VERSION) {
    return {
      ok: false,
      reason: "ktx_version_drift",
      actual,
      expected: LOCKED_KTX_VERSION,
      message: `Dockerfile KTX_VERSION=${actual} differs from REQ-0137 locked ${LOCKED_KTX_VERSION}. Re-run Phase 0A-0D proofs before updating LOCKED_KTX_VERSION.`
    };
  }
  return { ok: true, actual, expected: LOCKED_KTX_VERSION };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const dockerfilePath = resolve(repoRoot, "Dockerfile");
  const content = readFileSync(dockerfilePath, "utf8");
  const result = checkKtxRlsVersionLock(content);
  if (!result.ok) {
    console.error(`[ktx-rls-version-lock] FAIL: ${result.message}`);
    process.exit(1);
  }
  console.log(`[ktx-rls-version-lock] PASS: Dockerfile KTX_VERSION=${result.actual} matches REQ-0137 lock.`);
}
