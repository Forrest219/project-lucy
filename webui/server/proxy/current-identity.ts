/**
 * REQ-0179 — MCP initialize Current Identity projection and formatting.
 *
 * Shared pure module (later reused by REQ-0376 self_identity_get):
 * - Projects an Agent identity from a committed `access.yaml` snapshot (no I/O).
 * - Formats the machine-parseable `## Current Identity` section (Spec §2.1).
 * - Injects the section into initialize instructions at a deterministic anchor.
 *
 * Strictly excluded from this section: token plaintext / hash, token label,
 * device name, permission prose, and WebUI site roles.
 */
import { resolveRoleIds } from "./acl.js";

export type CurrentIdentityRole = Readonly<{
  id: string;
  description: string | null;
}>;

export type CurrentIdentityProjection = Readonly<{
  displayName: string;
  agentId: string;
  roles: readonly CurrentIdentityRole[];
}>;

/** Minimal structural view of the committed AccessConfig needed to project an identity. */
export type CurrentIdentityConfigLike = Readonly<{
  users?: readonly unknown[];
  roles?: Record<string, { description?: unknown } | null | undefined> | null;
}>;

type CurrentIdentityUserLike = Readonly<{
  id?: unknown;
  name?: unknown;
  role?: unknown;
  roles?: unknown;
}>;

export const CURRENT_IDENTITY_HEADING = "## Current Identity";

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]+/g;

/**
 * Single-line sanitization for identity text (displayName / role description):
 * folds newlines and control characters into spaces, collapses whitespace and
 * trims, then escapes unescaped backticks and leading Markdown block markers so
 * a value cannot break the surrounding Markdown structure. Idempotent: safe to
 * apply both when projecting and when formatting.
 */
export function sanitizeIdentityText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const collapsed = raw
    .replace(CONTROL_CHARS_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (collapsed.length === 0) return "";
  return collapsed
    .replace(/(?<!\\)`/g, "\\`")
    .replace(/^([#>+\-*=|])/, "\\$1");
}

/** Fallback projection when no committed snapshot is available (never breaks a legitimate handshake). */
export function fallbackCurrentIdentity(userId: string): CurrentIdentityProjection {
  const agentId = sanitizeIdentityText(userId);
  return { displayName: agentId, agentId, roles: [] };
}

function compareRoleIds(a: CurrentIdentityRole, b: CurrentIdentityRole): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Project the Current Identity for `userId` from an AccessConfig snapshot.
 * Display name falls back to agentId when `users[].name` is missing/blank;
 * roles are resolved via `resolveRoleIds`, deduplicated and sorted by Unicode
 * code point ascending. Role descriptions are optional and sanitized.
 */
export function projectCurrentIdentityFromConfig(
  userId: string,
  config: CurrentIdentityConfigLike | null | undefined
): CurrentIdentityProjection {
  const users = Array.isArray(config?.users) ? (config.users as readonly CurrentIdentityUserLike[]) : [];
  const user = users.find((candidate) => candidate && candidate.id === userId) as CurrentIdentityUserLike | undefined;
  if (!user) return fallbackCurrentIdentity(userId);
  const agentId = sanitizeIdentityText(userId) || sanitizeIdentityText(user.id);
  const displayName = sanitizeIdentityText(user.name) || agentId;
  const resolved = resolveRoleIds({
    role: typeof user.role === "string" ? user.role : undefined,
    roles: user.roles
  });
  const roleIds = resolved.ok ? resolved.roleIds : [];
  const seen = new Set<string>();
  const roles: CurrentIdentityRole[] = [];
  for (const rawRoleId of roleIds) {
    if (typeof rawRoleId !== "string") continue;
    const id = sanitizeIdentityText(rawRoleId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const rawDescription = config?.roles?.[rawRoleId]?.description;
    const description = sanitizeIdentityText(rawDescription);
    roles.push({ id, description: description.length > 0 ? description : null });
  }
  roles.sort(compareRoleIds);
  return { displayName, agentId, roles };
}

function formatRoleEntry(role: CurrentIdentityRole): string {
  const id = sanitizeIdentityText(role.id);
  if (!id) return "";
  const description = sanitizeIdentityText(role.description);
  return description.length > 0 ? `${description} (${id})` : id;
}

/** Format the Spec §2.1 section body (heading, Agent line, Roles line, host narration). */
export function formatCurrentIdentitySection(projection: CurrentIdentityProjection): string {
  const agentId = sanitizeIdentityText(projection.agentId);
  const displayName = sanitizeIdentityText(projection.displayName) || agentId;
  const roleEntries = [...projection.roles]
    .map(formatRoleEntry)
    .filter((entry) => entry.length > 0);
  const rolesLine = roleEntries.length > 0 ? roleEntries.join(", ") : "(none)";
  return [
    CURRENT_IDENTITY_HEADING,
    `- Agent: ${displayName} (\`${agentId}\`)`,
    `- Roles: ${rolesLine}`,
    "When the user asks who you are, what roles you have, or which Agent you are, answer directly from this section (a point-in-time snapshot taken at MCP initialize) without calling a tool; permissions for later tool calls are still decided live by the gateway."
  ].join("\n");
}

function insertBeforeSection(before: string, section: string, after: string): string {
  let head: string;
  if (before.length === 0) head = "";
  else if (before.endsWith("\n\n")) head = before;
  else if (before.endsWith("\n")) head = `${before}\n`;
  else head = `${before}\n\n`;
  return `${head}${section}\n\n${after}`;
}

/**
 * Inject `## Current Identity` into an instructions string without mutating
 * any cached input (always returns a new string):
 * 1. directly above `## Visible Scope` when present;
 * 2. otherwise after the top-level `# ...` title and before the first `## ` section;
 * 3. otherwise after the top-level title (or prepended when no heading exists).
 */
export function injectCurrentIdentitySection(
  instructions: string,
  projection: CurrentIdentityProjection
): string {
  const section = formatCurrentIdentitySection(projection);
  if (typeof instructions !== "string" || instructions.length === 0) return section;

  const visibleScope = /^## Visible Scope\b/m.exec(instructions);
  if (visibleScope && visibleScope.index !== undefined) {
    return insertBeforeSection(
      instructions.slice(0, visibleScope.index),
      section,
      instructions.slice(visibleScope.index)
    );
  }

  const firstSubsection = /^## /m.exec(instructions);
  if (firstSubsection && firstSubsection.index !== undefined) {
    return insertBeforeSection(
      instructions.slice(0, firstSubsection.index),
      section,
      instructions.slice(firstSubsection.index)
    );
  }

  const title = /^# MCP Gateway Data QA Runtime Instructions[ \t]*$/m.exec(instructions)
    ?? /^# .*$/m.exec(instructions);
  if (title && title.index !== undefined) {
    const insertAt = title.index + title[0].length;
    const before = instructions.slice(0, insertAt);
    const rest = instructions.slice(insertAt).replace(/^\n+/, "");
    return rest.length > 0 ? `${before}\n\n${section}\n\n${rest}` : `${before}\n\n${section}`;
  }

  return `${section}\n\n${instructions}`;
}
