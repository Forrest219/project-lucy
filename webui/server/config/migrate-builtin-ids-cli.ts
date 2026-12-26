#!/usr/bin/env tsx
/**
 * REQ-0262 Wave P0-A — built-in ID migration / rollback CLI.
 *
 * ```text
 * tsx server/config/migrate-builtin-ids-cli.ts migrate  --root <projectRoot> [--dry-run]
 * tsx server/config/migrate-builtin-ids-cli.ts rollback --root <projectRoot> [--dry-run]
 * tsx server/config/migrate-builtin-ids-cli.ts status   --root <projectRoot>
 * ```
 *
 * Output is a single JSON line. Exit codes: 0 migrated/rolled_back/noop/status,
 * 1 conflict/error/refused, 2 usage error.
 */
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  BuiltInIdMigrationError,
  migrateBuiltInIdsV2ToV3,
  readBuiltInIdSchemaVersion,
  rollbackBuiltInIdsV3ToV2
} from "./builtin-id-migration.js";

interface ParsedArgs {
  command?: string;
  root?: string;
  dryRun: boolean;
  error?: string;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const out: ParsedArgs = { dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") {
      out.dryRun = true;
      continue;
    }
    if (arg === "--root" || arg === "--project-root" || arg === "--projectRoot") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) return { ...out, error: `missing value for ${arg}` };
      out.root = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--root=")) {
      out.root = arg.slice("--root=".length);
      continue;
    }
    if (arg.startsWith("-")) return { ...out, error: `unknown flag: ${arg}` };
    if (!out.command) {
      out.command = arg;
      continue;
    }
    if (!out.root) {
      out.root = arg;
      continue;
    }
    return { ...out, error: `unexpected argument: ${arg}` };
  }
  return out;
}

function normalizeCommand(command: string | undefined): "migrate" | "rollback" | "status" | undefined {
  if (command === "migrate" || command === "upgrade" || command === "v2->v3" || command === "v3") return "migrate";
  if (command === "rollback" || command === "downgrade" || command === "v3->v2" || command === "v2") return "rollback";
  if (command === "status") return "status";
  return undefined;
}

export async function runCli(
  argv: readonly string[],
  out: (line: string) => void = (line) => console.log(line),
  errorOut: (line: string) => void = (line) => console.error(line)
): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    errorOut(JSON.stringify({ status: "usage_error", error: parsed.error }));
    return 2;
  }
  const command = normalizeCommand(parsed.command);
  if (!command || !parsed.root) {
    errorOut(JSON.stringify({
      status: "usage_error",
      error: "usage: migrate-builtin-ids-cli.ts <migrate|rollback|status> --root <projectRoot> [--dry-run]"
    }));
    return 2;
  }
  const projectRoot = path.resolve(parsed.root);
  process.env.KTX_PROJECT_ROOT = projectRoot;

  try {
    if (command === "status") {
      const status = await readBuiltInIdSchemaVersion(projectRoot);
      out(JSON.stringify({ status: "ok", projectRoot, ...status }));
      return 0;
    }
    const result = command === "migrate"
      ? await migrateBuiltInIdsV2ToV3(projectRoot, { dryRun: parsed.dryRun })
      : await rollbackBuiltInIdsV3ToV2(projectRoot, { dryRun: parsed.dryRun });
    out(JSON.stringify({ ...result, projectRoot }));
    return 0;
  } catch (error) {
    if (error instanceof BuiltInIdMigrationError) {
      out(JSON.stringify({
        status: "refused",
        code: error.code,
        message: error.message,
        ...(error.conflicts ? { conflicts: error.conflicts } : {}),
        ...(error.details ? { details: error.details } : {})
      }));
      return 1;
    }
    out(JSON.stringify({
      status: "error",
      code: "BUILTIN_ID_IO_FAILED",
      message: error instanceof Error ? error.message : String(error)
    }));
    return 1;
  }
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
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.log(JSON.stringify({ status: "error", code: "BUILTIN_ID_IO_FAILED", message: error instanceof Error ? error.message : String(error) }));
      process.exitCode = 1;
    });
}
