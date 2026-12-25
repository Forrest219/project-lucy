import { execFile, type ExecFileException } from "node:child_process";
import type { Dirent } from "node:fs";
import { copyFile, lstat, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { CATALOG_SCAN_TIMEOUT_MS } from "./catalog-database";
import { syncContentToProjectRoot } from "./content-mirror";
import { exposurePath, resolveContentPaths } from "./paths";
import { scrubSemanticLayerJunk } from "./semantic-layer-junk";
import { relocateTableYamlHistoryOutOfSemanticLayer } from "./table-yaml-history";

export type Issue = {
  message: string;
};

export type ValidationResult = {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  issues?: Issue[];
};

export class KtxCliError extends Error {
  code = "KTX_CLI_ERROR";
  statusCode = 503;

  constructor(message: string) {
    super(message);
    this.name = "KtxCliError";
  }
}

type ExecFileImpl = typeof execFile;

function issuesFromOutput(stdout: string, stderr: string): Issue[] {
  return `${stderr}\n${stdout}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((message) => ({ message }));
}

export type ConnectionTestResult = {
  status: "ok" | "error";
  latencyMs?: number;
  detail?: string;
  reason?: string;
  command: string;
  args: string[];
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type IngestResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export async function testConnection(
  projectRoot: string,
  connId: string,
  execFileImpl: ExecFileImpl = execFile
): Promise<ConnectionTestResult> {
  const start = Date.now();
  const args = ["connection", "test", connId];
  const command = `ktx ${args.join(" ")}`;
  return new Promise((resolve, reject) => {
    execFileImpl(
      "ktx",
      args,
      { cwd: projectRoot, timeout: 30_000, env: { ...process.env, POSTHOG_DISABLED: process.env.POSTHOG_DISABLED ?? "1" } },
      (error: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
        const latencyMs = Date.now() - start;
        const out = stdout.toString();
        const err = stderr.toString();
        if (!error) {
          resolve({
            status: "ok",
            latencyMs,
            detail: out.trim() || undefined,
            command,
            args,
            exitCode: 0,
            stdout: out,
            stderr: err
          });
          return;
        }
        if (error.code === "ENOENT") {
          reject(new KtxCliError("ktx CLI was not found in PATH"));
          return;
        }
        const exitCode = typeof error.code === "number" ? error.code : 1;
        resolve({
          status: "error",
          latencyMs,
          reason: (err || out).trim() || "Connection failed",
          command,
          args,
          exitCode,
          stdout: out,
          stderr: err
        });
      }
    );
  });
}

export async function runIngest(
  projectRoot: string,
  connId: string,
  execFileImpl: ExecFileImpl = execFile
): Promise<IngestResult> {
  return new Promise((resolve, reject) => {
    execFileImpl(
      "ktx",
      ["ingest", connId],
      { cwd: projectRoot, timeout: 120_000, env: { ...process.env, POSTHOG_DISABLED: process.env.POSTHOG_DISABLED ?? "1" } },
      (error: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
        const out = stdout.toString();
        const err = stderr.toString();
        if (error?.code === "ENOENT") {
          reject(new KtxCliError("ktx CLI was not found in PATH"));
          return;
        }
        const exitCode = !error ? 0 : (typeof error.code === "number" ? error.code : 1);
        resolve({ exitCode, stdout: out, stderr: err });
      }
    );
  });
}

/**
 * P1-26（REQ-030-047 D4）— 历史遗留 `<contentRoot>/semantic-layer/<conn>/_exposure/*.yaml`
 * 一次性迁移与清理：若权威目录 `<contentRoot>/exposure/<conn>/<file>` 尚不存在则迁移过去，
 * 已存在则保留权威目录内容（禁止双写权威），随后清理遗留 `_exposure/` 目录。
 */
export async function migrateLegacyExposureLedgers(projectRoot: string): Promise<{
  migrated: string[];
  removedDirs: string[];
}> {
  const migrated: string[] = [];
  const removedDirs: string[] = [];
  const contentPaths = await resolveContentPaths(projectRoot);
  const semanticLayerRoot = contentPaths.semanticLayer;
  const exposureRoot = exposurePath(contentPaths);
  let connectionEntries;
  try {
    connectionEntries = await readdir(semanticLayerRoot, { withFileTypes: true });
  } catch {
    return { migrated, removedDirs };
  }
  for (const entry of connectionEntries) {
    if (!entry.isDirectory()) continue;
    const legacyDir = path.join(semanticLayerRoot, entry.name, "_exposure");
    const legacyInfo = await lstat(legacyDir).catch(() => null);
    if (!legacyInfo || legacyInfo.isSymbolicLink() || !legacyInfo.isDirectory()) continue;
    let files: Dirent[] = [];
    try {
      files = await readdir(legacyDir, { withFileTypes: true });
    } catch {
      files = [];
    }
    for (const file of files) {
      if (!file.isFile() || !/\.ya?ml$/i.test(file.name)) continue;
      const srcAbs = path.join(legacyDir, file.name);
      const srcInfo = await lstat(srcAbs).catch(() => null);
      if (!srcInfo || srcInfo.isSymbolicLink()) continue;
      const destAbs = path.join(exposureRoot, entry.name, file.name);
      const destExists = await lstat(destAbs).then(() => true).catch(() => false);
      if (!destExists) {
        await mkdir(path.dirname(destAbs), { recursive: true });
        await copyFile(srcAbs, destAbs);
        migrated.push(path.posix.join("exposure", entry.name, file.name));
      }
    }
    await rm(legacyDir, { recursive: true, force: true });
    removedDirs.push(legacyDir);
  }
  return { migrated, removedDirs };
}

async function prepareSemanticLayerForKtx(projectRoot: string): Promise<void> {
  // P1-26 D4: migrate/clean any legacy `<contentRoot>/semantic-layer/<conn>/_exposure/`
  // into `<contentRoot>/exposure/<conn>/` before syncing or running ktx.
  await migrateLegacyExposureLedgers(projectRoot);
  // A2: ktx reads the project-root sibling view, but WebUI writes land in the
  // content root. Push content-root drift to the sibling view before ktx
  // walks it, so validate/reindex see the same state the UI shows.
  await syncContentToProjectRoot(projectRoot, await resolveContentPaths(projectRoot));
  // Spec 115: remove AppleDouble / .DS_Store before ktx walks semantic-layer.
  await scrubSemanticLayerJunk(projectRoot);
  // M54 leftover history under semantic-layer/ is not a connection; KTX rejects it.
  await relocateTableYamlHistoryOutOfSemanticLayer(projectRoot);
  // REQ-0183 D-G8 / P1-26 D4 — remove any stale sibling `_exposure` dirs left
  // by earlier versions or manual syncs so validate / reindex / compile stay loadable.
  await pruneSiblingExposureLedgers(projectRoot);
}

async function pruneSiblingExposureLedgers(projectRoot: string): Promise<void> {
  const semanticLayerRoot = path.join(projectRoot, "semantic-layer");
  let connectionEntries;
  try {
    connectionEntries = await readdir(semanticLayerRoot, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of connectionEntries) {
    if (!entry.isDirectory()) continue;
    await rm(path.join(semanticLayerRoot, entry.name, "_exposure"), { recursive: true, force: true });
  }
}

export async function validateSource(
  projectRoot: string,
  conn: string,
  _schema: string,
  table: string,
  execFileImpl: ExecFileImpl = execFile,
  // REQ-0173 ops lock window: the caller already mirrored the content root once
  // after its last write, so repeated per-table validation skips the full mirror.
  options: { mirrorPrepared?: boolean } = {}
): Promise<ValidationResult> {
  if (!options.mirrorPrepared) await prepareSemanticLayerForKtx(projectRoot);

  return new Promise((resolve, reject) => {
    execFileImpl(
      "ktx",
      ["sl", "validate", table, "--connection-id", conn],
      { cwd: projectRoot, timeout: 60_000, env: { ...process.env, POSTHOG_DISABLED: process.env.POSTHOG_DISABLED ?? "1" } },
      (error: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
        const out = stdout.toString();
        const err = stderr.toString();
        if (!error) {
          resolve({ ok: true, exitCode: 0, stdout: out, stderr: err, issues: [] });
          return;
        }

        if (error.code === "ENOENT") {
          reject(new KtxCliError("ktx CLI was not found in PATH"));
          return;
        }

        const exitCode = typeof error.code === "number" ? error.code : 1;
        resolve({
          ok: false,
          exitCode,
          stdout: out,
          stderr: err,
          issues: issuesFromOutput(out, err)
        });
      }
    );
  });
}

// M19: reindexProject shells out to `ktx admin reindex` for the M19 async
// post-publish step. WebUI must NEVER call this without first promoting
// validated YAML to the formal PVC. The MVP uses incremental reindex; pass
// `force: true` only when the API explicitly demands a full rebuild.
export async function reindexProject(
  projectRoot: string,
  options: { force?: boolean; execFileImpl?: ExecFileImpl } = {}
): Promise<IngestResult> {
  await prepareSemanticLayerForKtx(projectRoot);
  const execFileImpl = options.execFileImpl ?? execFile;
  const args = ["admin", "reindex"];
  if (options.force) {
    args.push("--force");
  }
  return new Promise((resolve, reject) => {
    execFileImpl(
      "ktx",
      args,
      { cwd: projectRoot, timeout: 180_000, env: { ...process.env, POSTHOG_DISABLED: process.env.POSTHOG_DISABLED ?? "1" } },
      (error: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
        const out = stdout.toString();
        const err = stderr.toString();
        if (error?.code === "ENOENT") {
          reject(new KtxCliError("ktx CLI was not found in PATH"));
          return;
        }
        const exitCode = !error ? 0 : (typeof error.code === "number" ? error.code : 1);
        resolve({ exitCode, stdout: out, stderr: err });
      }
    );
  });
}

export type SqlResult = {
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  latencyMs: number;
  command: string;
  args: string[];
  /** Parsed `--json` payload when present; otherwise null. */
  json: unknown | null;
};

function extractJsonPayload(stdout: string): unknown | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  // ktx may print daemon startup lines before the JSON object.
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

export async function runSql(
  projectRoot: string,
  connId: string,
  sql: string,
  options: { maxRows?: number; timeoutMs?: number; execFileImpl?: ExecFileImpl } = {}
): Promise<SqlResult> {
  const execFileImpl = options.execFileImpl ?? execFile;
  const maxRows = options.maxRows ?? 1000;
  const timeoutMs = options.timeoutMs ?? CATALOG_SCAN_TIMEOUT_MS;
  const args = ["sql", "-c", connId, "--json", "--max-rows", String(maxRows), sql];
  const command = `ktx ${args.join(" ")}`;
  const start = Date.now();
  return new Promise((resolve, reject) => {
    execFileImpl(
      "ktx",
      args,
      {
        cwd: projectRoot,
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, POSTHOG_DISABLED: process.env.POSTHOG_DISABLED ?? "1" }
      },
      (error: ExecFileException | null, stdout: string | Buffer, stderr: string | Buffer) => {
        const latencyMs = Date.now() - start;
        const out = stdout.toString();
        const childErr = stderr.toString();
        const message = error && typeof error.message === "string" ? error.message : "";
        const err = message && !childErr.includes(message) ? `${childErr}\n${message}`.trim() : childErr;
        if (error?.code === "ENOENT") {
          reject(new KtxCliError("ktx CLI was not found in PATH"));
          return;
        }
        const exitCode = !error ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({
          ok: !error,
          exitCode,
          stdout: out,
          stderr: err,
          latencyMs,
          command,
          args,
          json: extractJsonPayload(out)
        });
      }
    );
  });
}
