/**
 * REQ-0170 SC-05 — refuse mistaken `admin_principal_id` fields on access-config
 * read / preview. Report every path; never silently map to Admin MCP permissions.
 */

export const FORBIDDEN_ADMIN_PRINCIPAL_FIELD = "admin_principal_id";
export const FORBIDDEN_ADMIN_PRINCIPAL_CODE = "FORBIDDEN_ADMIN_PRINCIPAL_FIELD";

export class ForbiddenAdminPrincipalError extends Error {
  readonly code = FORBIDDEN_ADMIN_PRINCIPAL_CODE;
  readonly paths: string[];

  constructor(paths: string[]) {
    const listed = paths.length > 0 ? paths.join(", ") : FORBIDDEN_ADMIN_PRINCIPAL_FIELD;
    super(
      `访问配置含已废止字段 ${FORBIDDEN_ADMIN_PRINCIPAL_FIELD}（路径：${listed}）。` +
        "请显式删除该字段后重新预览；不会静默映射为 Admin／所有者 MCP 权限。"
    );
    this.name = "ForbiddenAdminPrincipalError";
    this.paths = paths;
  }
}

function joinPath(parent: string, child: string): string {
  return parent ? `${parent}.${child}` : child;
}

/**
 * Depth-first scan for object keys named `admin_principal_id` (any casing of the
 * exact snake_case token). Values are irrelevant — presence alone refuses read.
 */
export function findAdminPrincipalIdPaths(value: unknown, path = ""): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (let i = 0; i < value.length; i += 1) {
      out.push(...findAdminPrincipalIdPaths(value[i], `${path}[${i}]`));
    }
    return out;
  }
  if (typeof value !== "object") return [];
  const out: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const childPath = joinPath(path, key);
    if (key === FORBIDDEN_ADMIN_PRINCIPAL_FIELD) {
      out.push(childPath);
    }
    out.push(...findAdminPrincipalIdPaths(child, childPath));
  }
  return out;
}

/** Throw when any `admin_principal_id` key is present. */
export function assertNoAdminPrincipalId(value: unknown): void {
  const paths = findAdminPrincipalIdPaths(value);
  if (paths.length > 0) {
    throw new ForbiddenAdminPrincipalError(paths);
  }
}

export function isForbiddenAdminPrincipalError(error: unknown): error is ForbiddenAdminPrincipalError {
  return error instanceof ForbiddenAdminPrincipalError
    || (typeof error === "object"
      && error !== null
      && (error as { code?: string }).code === FORBIDDEN_ADMIN_PRINCIPAL_CODE);
}
