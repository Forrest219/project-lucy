#!/usr/bin/env tsx
/**
 * REQ-0171 T10 / Spec §4 (SC-07) — SAFE OFFLINE rollback bundle CLI.
 *
 * Runs only against explicitly named, offline directory trees. It never
 * touches Docker, environment flags or a running instance, and it has no
 * `--force`. A live legacy instance carries no WAL files, so their absence
 * never proves quiescence: this tool stages a COMPLETE, private, freshly
 * generated rollback tree (`stageWalRollbackBundle`) and NEVER writes into
 * an existing project tree, audit carrier or the live WAL project.
 *
 * ```text
 * tsx server/access-store/wal-rollback-cli.ts export --root <walProjectRoot> --bundle-root <dir>
 * tsx server/access-store/wal-rollback-cli.ts verify --bundle <dir>
 * tsx server/access-store/wal-rollback-cli.ts stage --bundle <dir> --wal-root <walProjectRoot> --stage-root <dir>
 * ```
 *
 * `stage` revalidates the bundle against the CURRENT authoritative source
 * (same project lineage, same revisions, exact byte SHAs) before reporting a
 * `staged` / `already_staged` tree; a moved-on, missing or guard-blocked
 * source refuses. The eventual activation/switch is the CALLER's job: only
 * with the caller's own verified stopped-runtime workflow (e.g. a Docker
 * stop proven out of band) AND a fresh `stage` rerun returning
 * `staged`/`already_staged` immediately before the swap may the staged tree
 * be transferred. This CLI never launches, stops or mutates any runtime.
 *
 * Output is a single JSON line on stdout: statuses, paths and pinned digests
 * only — never bundle file contents, Tokens or other secrets. Exit codes:
 * `0` published / verified / staged, `1` blocked or refused, `2` usage.
 */

import { openPrivateAccessReader } from "./wal-location.js";
import {
  publishWalRollbackBundle,
  readWalRollbackBundleState,
  stageWalRollbackBundle,
  verifyWalRollbackBundle
} from "./wal-rollback-bundle.js";
import path from "node:path";
import { pathToFileURL } from "node:url";

function parseFlags(argv: readonly string[]): { flags: Record<string, string>; error?: string } {
  const flags: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!flag.startsWith("--") || flag.length <= 2) return { flags, error: `unexpected argument: ${flag}` };
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) return { flags, error: `missing value for ${flag}` };
    if (flags[flag] !== undefined) return { flags, error: `duplicate flag: ${flag}` };
    flags[flag] = value;
    index += 1;
  }
  return { flags };
}

export async function runCli(
  argv: readonly string[],
  out: (line: string) => void = (line) => console.log(line),
  errorOut: (line: string) => void = (line) => console.error(line)
): Promise<number> {
  const [command, ...rest] = argv;
  const { flags, error } = parseFlags(rest);
  if (error) {
    errorOut(JSON.stringify({ status: "usage_error", error }));
    return 2;
  }

  if (command === "export") {
    const root = flags["--root"];
    const bundleRoot = flags["--bundle-root"];
    if (!root || !bundleRoot || Object.keys(flags).length !== 2) {
      errorOut(JSON.stringify({ status: "usage_error", error: "export requires exactly --root and --bundle-root" }));
      return 2;
    }
    const reader = await openPrivateAccessReader(root);
    let read;
    try {
      read = readWalRollbackBundleState(reader);
    } finally {
      await reader.close();
    }
    if (read.status === "blocked") {
      out(JSON.stringify({ status: "blocked", reason: read.reason }));
      return 1;
    }
    const outcome = await publishWalRollbackBundle(bundleRoot, read);
    if (outcome.status === "refused") {
      out(JSON.stringify({ status: "refused", reason: outcome.reason }));
      return 1;
    }
    out(JSON.stringify({ status: outcome.status, bundleDir: outcome.bundleDir, manifest: outcome.manifest }));
    return 0;
  }

  if (command === "verify") {
    const bundleDir = flags["--bundle"];
    if (!bundleDir || Object.keys(flags).length !== 1) {
      errorOut(JSON.stringify({ status: "usage_error", error: "verify requires exactly --bundle" }));
      return 2;
    }
    const bundle = await verifyWalRollbackBundle(bundleDir);
    if (!bundle) {
      out(JSON.stringify({ status: "refused", reason: "bundle_unverified" }));
      return 1;
    }
    out(JSON.stringify({ status: "verified", manifest: bundle.manifest }));
    return 0;
  }

  if (command === "stage") {
    const bundleDir = flags["--bundle"];
    const walRoot = flags["--wal-root"];
    const stageRoot = flags["--stage-root"];
    if (!bundleDir || !walRoot || !stageRoot || Object.keys(flags).length !== 3) {
      errorOut(JSON.stringify({ status: "usage_error", error: "stage requires exactly --bundle, --wal-root and --stage-root" }));
      return 2;
    }
    const outcome = await stageWalRollbackBundle({ bundleDir, walRoot, stageRoot });
    if (outcome.status === "refused") {
      out(JSON.stringify({ status: "refused", reason: outcome.reason }));
      return 1;
    }
    const { status, stageDir, manifest, handover } = outcome;
    out(JSON.stringify({ status, stageDir, manifest, handover }));
    return 0;
  }

  errorOut(JSON.stringify({ status: "usage_error", error: `unknown command: ${command ?? ""}` }));
  return 2;
}

const invokedDirectly = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(path.resolve(entry)).href;
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((cause) => {
      const reason = cause instanceof Error && cause.message ? cause.message : "rollback_cli_failed";
      console.log(JSON.stringify({ status: "refused", reason }));
      process.exitCode = 1;
    });
}
