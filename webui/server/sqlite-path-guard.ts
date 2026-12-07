/**
 * REQ-0191 D1 — SQLite connection path sandbox.
 *
 * Every user-supplied SQLite `path` (create, probe, edit) resolves against the
 * real project root, must land inside an explicit allow-list of directories,
 * must carry an allowed extension, and must never escape through `..` or a
 * real symlink. The guard returns two paths:
 *
 * - `persistedPath` — exactly what `ktx.yaml` stores (relative stays relative)
 * - `probeAbsolutePath` — the sandbox-verified absolute path used by the
 *   temporary probe yaml in `os.tmpdir()` (D1 F-01), where a relative path
 *   would resolve against the temp root and miss the file.
 */
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

export class SqlitePathForbiddenError extends Error {
  code = "SQLITE_PATH_FORBIDDEN";
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "SqlitePathForbiddenError";
  }
}

export class SqliteReadonlyRequiredError extends Error {
  code = "SQLITE_READONLY_REQUIRED";
  statusCode = 400;

  constructor(message = "SQLite 连接必须只读：readonly 不能为 false") {
    super(message);
    this.name = "SqliteReadonlyRequiredError";
  }
}

export class DuckdbPathForbiddenError extends Error {
  code = "DUCKDB_PATH_FORBIDDEN";
  statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "DuckdbPathForbiddenError";
  }
}

export class DuckdbReadonlyRequiredError extends Error {
  code = "DUCKDB_READONLY_REQUIRED";
  statusCode = 400;

  constructor(message = "DuckDB 连接必须只读：readonly 不能为 false") {
    super(message);
    this.name = "DuckdbReadonlyRequiredError";
  }
}

export class ClickhouseReadonlyRequiredError extends Error {
  code = "CLICKHOUSE_READONLY_REQUIRED";
  statusCode = 400;

  constructor(message = "ClickHouse 连接必须只读：readonly 不能为 false") {
    super(message);
    this.name = "ClickhouseReadonlyRequiredError";
  }
}

const SQLITE_ALLOWED_EXTENSIONS = new Set([".sqlite", ".sqlite3", ".db"]);
const DUCKDB_ALLOWED_EXTENSIONS = new Set([".duckdb", ".db"]);

const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export type SafeSqlitePath = {
  /** Path persisted in the real `ktx.yaml` (relative input stays relative). */
  persistedPath: string;
  /** Sandbox-verified absolute path for the temp probe yaml. */
  probeAbsolutePath: string;
};

export type SafeLocalDbPath = SafeSqlitePath;

type LocalDbSandboxOptions = {
  errorPrefix: "SQLITE_PATH_FORBIDDEN" | "DUCKDB_PATH_FORBIDDEN";
  allowedDirsEnvKey: "LUCY_SQLITE_ALLOWED_DIRS" | "LUCY_DUCKDB_ALLOWED_DIRS";
  allowedExtensions: Set<string>;
  extensionLabel: string;
  extraForbiddenDirs?: string[];
  makeForbiddenError: (message: string) => Error;
};

function isInsideDirectory(candidate: string, directory: string): boolean {
  const relative = path.relative(directory, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function resolveRealTargetPath(
  absPath: string,
  options: { rejectDanglingSymlink: boolean; makeForbiddenError?: (message: string) => Error; errorPrefix?: string }
): Promise<string> {
  let cursor = absPath;
  const tail: string[] = [];
  for (;;) {
    try {
      const resolved = await realpath(cursor);
      return tail.length > 0 ? path.join(resolved, ...tail.reverse()) : resolved;
    } catch {
      if (options.rejectDanglingSymlink) {
        try {
          const stat = await lstat(cursor);
          if (stat.isSymbolicLink()) {
            const makeErr = options.makeForbiddenError ?? ((msg: string) => new SqlitePathForbiddenError(msg));
            const prefix = options.errorPrefix ?? "SQLITE_PATH_FORBIDDEN";
            throw makeErr(`${prefix}: dangling symlink is not allowed`);
          }
        } catch (lstatError) {
          if (lstatError instanceof SqlitePathForbiddenError || lstatError instanceof DuckdbPathForbiddenError) {
            throw lstatError;
          }
        }
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return absPath;
      }
      tail.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function resolveAllowedRoots(
  projectRoot: string,
  env: NodeJS.ProcessEnv,
  allowedDirsEnvKey: "LUCY_SQLITE_ALLOWED_DIRS" | "LUCY_DUCKDB_ALLOWED_DIRS"
): string[] {
  const raw = env[allowedDirsEnvKey];
  if (raw && raw.trim().length > 0) {
    return raw
      .split(path.delimiter)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
      .map((entry) => path.resolve(projectRoot, entry));
  }
  return [path.join(projectRoot, "db"), path.join(projectRoot, "data")];
}

async function realRoots(roots: string[]): Promise<string[]> {
  return Promise.all(
    roots.map((root) => resolveRealTargetPath(root, { rejectDanglingSymlink: false }))
  );
}

async function resolveSafeLocalDbPath(
  projectRoot: string,
  rawPath: unknown,
  sandbox: LocalDbSandboxOptions,
  env: NodeJS.ProcessEnv = process.env
): Promise<SafeLocalDbPath> {
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!trimmed) {
    throw sandbox.makeForbiddenError(`${sandbox.errorPrefix}: path is required`);
  }
  if (trimmed.includes("\0")) {
    throw sandbox.makeForbiddenError(`${sandbox.errorPrefix}: invalid path`);
  }
  if (URI_SCHEME_RE.test(trimmed)) {
    throw sandbox.makeForbiddenError(`${sandbox.errorPrefix}: URI paths are not allowed`);
  }
  const extension = path.extname(trimmed).toLowerCase();
  if (!sandbox.allowedExtensions.has(extension)) {
    throw sandbox.makeForbiddenError(
      `${sandbox.errorPrefix}: extension must be ${sandbox.extensionLabel}`
    );
  }

  const absPath = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(projectRoot, trimmed);
  const realPath = await resolveRealTargetPath(absPath, {
    rejectDanglingSymlink: true,
    makeForbiddenError: sandbox.makeForbiddenError,
    errorPrefix: sandbox.errorPrefix
  });

  const rawForbiddenDirs = [
    path.join(projectRoot, ".ktx"),
    path.join(projectRoot, ".ktx-ui"),
    path.join(projectRoot, "webui"),
    ...(sandbox.extraForbiddenDirs ?? [])
  ];
  const auditDbPath = env.LUCY_AUDIT_DB?.trim()
    ? path.resolve(projectRoot, env.LUCY_AUDIT_DB.trim())
    : path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  rawForbiddenDirs.push(auditDbPath);
  // Compare forbidden paths in the same real-path space as `realPath` so
  // symlinked project roots (e.g. macOS `/var/...` → `/private/var/...`) or
  // symlinked audit DB paths can never bypass the protected-path check.
  const forbiddenDirs = await realRoots(rawForbiddenDirs);
  for (const forbidden of forbiddenDirs) {
    if (isInsideDirectory(realPath, forbidden)) {
      throw sandbox.makeForbiddenError(`${sandbox.errorPrefix}: protected path`);
    }
  }

  // Compare against realpathed roots: on macOS the project root may sit behind
  // a symlink (`/var/...` → `/private/var/...`), and containment must be judged
  // in the same real-path space as the target.
  const allowedRoots = await realRoots(resolveAllowedRoots(projectRoot, env, sandbox.allowedDirsEnvKey));
  if (!allowedRoots.some((root) => isInsideDirectory(realPath, root))) {
    throw sandbox.makeForbiddenError(
      `${sandbox.errorPrefix}: path must be inside an allowed directory`
    );
  }

  return { persistedPath: trimmed, probeAbsolutePath: realPath };
}

export async function resolveSafeSqlitePath(
  projectRoot: string,
  rawPath: unknown,
  env: NodeJS.ProcessEnv = process.env
): Promise<SafeSqlitePath> {
  return resolveSafeLocalDbPath(
    projectRoot,
    rawPath,
    {
      errorPrefix: "SQLITE_PATH_FORBIDDEN",
      allowedDirsEnvKey: "LUCY_SQLITE_ALLOWED_DIRS",
      allowedExtensions: SQLITE_ALLOWED_EXTENSIONS,
      extensionLabel: ".sqlite, .sqlite3, or .db",
      makeForbiddenError: (msg) => new SqlitePathForbiddenError(msg)
    },
    env
  );
}

export async function resolveSafeDuckdbPath(
  projectRoot: string,
  rawPath: unknown,
  env: NodeJS.ProcessEnv = process.env
): Promise<SafeLocalDbPath> {
  return resolveSafeLocalDbPath(
    projectRoot,
    rawPath,
    {
      errorPrefix: "DUCKDB_PATH_FORBIDDEN",
      allowedDirsEnvKey: "LUCY_DUCKDB_ALLOWED_DIRS",
      allowedExtensions: DUCKDB_ALLOWED_EXTENSIONS,
      extensionLabel: ".duckdb or .db",
      extraForbiddenDirs: ["/etc", "/proc"],
      makeForbiddenError: (msg) => new DuckdbPathForbiddenError(msg)
    },
    env
  );
}
