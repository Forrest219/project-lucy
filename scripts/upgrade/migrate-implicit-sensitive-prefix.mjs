#!/usr/bin/env node
/**
 * REQ-0142 §3.4 — one-shot, idempotent upgrade.
 *
 * When access.yaml defaults do not declare sensitive_table_prefixes and the
 * semantic source map contains a physical table under the historical implicit
 * prefix, write that prefix explicitly. An empty declaration is left alone.
 * Failure prints guidance and exits non-zero; the caller must not block boot.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";

const HISTORICAL_PREFIX = "dataforai.kx_";

function argValue(name) {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return undefined;
}

export function prefixIsDeclared(config) {
  return Boolean(config?.defaults) && Object.prototype.hasOwnProperty.call(config.defaults, "sensitive_table_prefixes");
}

export async function sourceMapHasHistoricalPrefix(contentRoot, options = {}) {
  const { glob } = await import("node:fs/promises");
  const cache = options.cache;
  try {
    for await (const entry of glob("**/_schema/*.yaml", { cwd: contentRoot })) {
      const bytes = await readFile(path.join(contentRoot, entry));
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (cache?.get(hash) === false) {
        if (options.stats) options.stats.hits += 1;
        continue;
      }
      let parsed;
      try {
        parsed = parse(bytes.toString("utf8"));
      } catch {
        continue;
      }
      const tables = parsed?.tables;
      if (tables && typeof tables === "object") {
        for (const table of Object.values(tables)) {
          const physical = table && typeof table === "object" ? table.table : undefined;
          if (typeof physical === "string" && physical.startsWith(HISTORICAL_PREFIX)) {
            return true;
          }
        }
      }
      cache?.set(hash, false);
    }
  } catch (error) {
    const code = error && typeof error === "object" ? error.code : undefined;
    if (code === "ENOENT") return false;
    throw error;
  }
  return false;
}

export function insertDeclaredPrefix(raw) {
  const line = `  sensitive_table_prefixes:\n    - ${HISTORICAL_PREFIX}`;
  if (/^defaults:\s*$/m.test(raw)) {
    return raw.replace(/^defaults:\s*$/m, `defaults:\n${line}`);
  }
  const suffix = raw.endsWith("\n") ? "" : "\n";
  return `${raw}${suffix}defaults:\n${line}\n`;
}

export async function migrateImplicitSensitivePrefix(projectRoot, options = {}) {
  const contentRoot = options.contentRoot
    ?? (process.env.LUCY_CONTENT_ROOT && path.isAbsolute(process.env.LUCY_CONTENT_ROOT)
      ? process.env.LUCY_CONTENT_ROOT
      : path.join(projectRoot, process.env.LUCY_CONTENT_ROOT || "config"));
  const accessPath = options.accessPath ?? path.join(projectRoot, "webui", "config", "access.yaml");
  const raw = await readFile(accessPath, "utf8");
  const config = parse(raw);
  if (prefixIsDeclared(config)) return { changed: false, reason: "declared" };
  const roots = [contentRoot, path.join(projectRoot, "semantic-layer"), path.join(projectRoot, "config", "semantic-layer")];
  // Never skip a file across boots. The three search roots may contain different files.
  const cache = new Map();
  const stats = options.stats;
  let matched = false;
  for (const root of roots) {
    if (await sourceMapHasHistoricalPrefix(root, { cache, stats })) {
      matched = true;
      break;
    }
  }
  if (!matched) return { changed: false, reason: "no-matching-table" };
  await writeFile(accessPath, insertDeclaredPrefix(raw), "utf8");
  return { changed: true, reason: "written" };
}

function guidance() {
  return `[lucy] warn: implicit sensitive prefix migration failed. Add defaults.sensitive_table_prefixes: ["${HISTORICAL_PREFIX}"] to access.yaml. Startup is not blocked.`;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (invokedDirectly) {
  const projectRoot = argValue("--project-root") ?? process.env.KTX_PROJECT_ROOT;
  if (!projectRoot) {
    console.error(guidance());
    console.error("[lucy] warn: missing --project-root");
    process.exit(1);
  }
  migrateImplicitSensitivePrefix(projectRoot).then((result) => {
    if (result.changed) console.log("[lucy] wrote explicit sensitive table prefix into access.yaml");
    process.exit(0);
  }).catch((error) => {
    console.error(guidance());
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
