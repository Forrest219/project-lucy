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

const ALLOWED_EXTENSIONS = new Set([".sqlite", ".sqlite3", ".db"]);

const URI_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

export type SafeSqlitePath = {
  /** Path persisted in the real `ktx.yaml` (relative input stays relative). */
  persistedPath: string;
  /** Sandbox-verified absolute path for the temp probe yaml. */
  probeAbsolutePath: string;
};

function isInsideDirectory(candidate: string, directory: string): boolean {
  const relative = path.relative(directory, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function resolveRealTargetPath(
  absPath: string,
  options: { rejectDanglingSymlink: boolean }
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
            throw new SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: dangling symlink is not allowed");
          }
        } catch (lstatError) {
          if (lstatError instanceof SqlitePathForbiddenError) throw lstatError;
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

function resolveAllowedRoots(projectRoot: string, env: NodeJS.ProcessEnv): string[] {
  const raw = env.LUCY_SQLITE_ALLOWED_DIRS;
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

export async function resolveSafeSqlitePath(
  projectRoot: string,
  rawPath: unknown,
  env: NodeJS.ProcessEnv = process.env
): Promise<SafeSqlitePath> {
  const trimmed = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!trimmed) {
    throw new SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: path is required");
  }
  if (trimmed.includes("\0")) {
    throw new SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: invalid path");
  }
  if (URI_SCHEME_RE.test(trimmed)) {
    throw new SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: URI paths are not allowed");
  }
  const extension = path.extname(trimmed).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new SqlitePathForbiddenError(
      "SQLITE_PATH_FORBIDDEN: extension must be .sqlite, .sqlite3, or .db"
    );
  }

  const absPath = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(projectRoot, trimmed);
  const realPath = await resolveRealTargetPath(absPath, { rejectDanglingSymlink: true });

  const rawForbiddenDirs = [
    path.join(projectRoot, ".ktx"),
    path.join(projectRoot, ".ktx-ui"),
    path.join(projectRoot, "webui")
  ];
  const auditDbPath = env.LUCY_AUDIT_DB?.trim()
    ? path.resolve(env.LUCY_AUDIT_DB.trim())
    : path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  rawForbiddenDirs.push(auditDbPath);
  // Compare forbidden paths in the same real-path space as `realPath` so
  // symlinked project roots (e.g. macOS `/var/...` → `/private/var/...`) or
  // symlinked audit DB paths can never bypass the protected-path check.
  const forbiddenDirs = await realRoots(rawForbiddenDirs);
  for (const forbidden of forbiddenDirs) {
    if (isInsideDirectory(realPath, forbidden)) {
      throw new SqlitePathForbiddenError("SQLITE_PATH_FORBIDDEN: protected path");
    }
  }

  // Compare against realpathed roots: on macOS the project root may sit behind
  // a symlink (`/var/...` → `/private/var/...`), and containment must be judged
  // in the same real-path space as the target.
  const allowedRoots = await realRoots(resolveAllowedRoots(projectRoot, env));
  if (!allowedRoots.some((root) => isInsideDirectory(realPath, root))) {
    throw new SqlitePathForbiddenError(
      "SQLITE_PATH_FORBIDDEN: path must be inside an allowed directory"
    );
  }

  return { persistedPath: trimmed, probeAbsolutePath: realPath };
}
