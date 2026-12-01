import { access } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml, stringify } from "yaml";
import {
  auditedRemoveFile,
  auditedWriteFile,
  AuditedWriteIntentError,
  AuditedWriteRolledBackError,
  AuditedWriteRollbackError
} from "../admin/config-audit-write.js";
import { previewDiff } from "../diff.js";
import { resolveRoleIds } from "../proxy/acl.js";
import { invalidateEnrichmentSnapshot } from "../proxy/context-inventory.js";
import { getAccessConfig } from "../proxy/identity.js";
import { SKILL_SEGMENT_RE } from "./identifiers.js";
import { getSkillByUri, invalidateSkillsCache, parseSkillMarkdown } from "./loader.js";
import { SKILL_OWNER_INVALID_CODE, validateOwnerInput } from "./owner.js";
import { loadContentPaths } from "../paths.js";
import { auditActorFields, type TrustedActor } from "../security/request-actor.js";
import { validateSkill } from "./validator.js";
import type { SkillAsset, SkillStatus, SkillValidationResult, SkillWithValidation } from "./types.js";

export class SkillWriteError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "SkillWriteError";
    this.statusCode = statusCode;
  }
}

export type SkillWriteInput = {
  name?: string;
  domain?: string;
  title?: string;
  version?: string;
  status?: SkillStatus;
  roles_allowed?: string[];
  triggers?: string[];
  description?: string;
  /**
   * L25-04: free-text owner label. Absent keeps the current value; an empty
   * string clears it. Never an account, a role, or an authorization source.
   */
  owner?: string;
  prerequisites?: {
    sources?: string[];
    measures?: string[];
    wiki_docs?: string[];
  };
  eval_cases?: string[];
  content?: string;
  rawContent?: string;
  expected_version?: string;
};

export type SkillWritePreview = {
  operation: "create" | "update";
  uri: string;
  relativePath: string;
  proposedMarkdown: string;
  diff: string;
  validation: SkillValidationResult;
  impact: {
    status: { from: SkillStatus | null; to: SkillStatus };
    rolesAllowed: { from: string[]; to: string[] };
    /** L25-04: the owner label before and after this write; `from` is null on create. */
    owner: { from: string | null; to: string };
    enteredWildcard: boolean;
    exitedWildcard: boolean;
    affectedRoleIds: string[];
    affectedAgentCount: number;
  };
  expectedVersion: string | null;
};

function assertSegment(kind: "domain" | "name", value: string): string {
  const trimmed = value.trim();
  if (!trimmed || !SKILL_SEGMENT_RE.test(trimmed)) {
    throw new SkillWriteError(
      `${kind} must be lowercase letters, digits, hyphens, and underscores only (got "${value}")`
    );
  }
  if (trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) {
    throw new SkillWriteError(`invalid ${kind}: path segments are not allowed`);
  }
  return trimmed;
}

function normalizeRolesAllowed(value: string[] | undefined): string[] {
  const roles = Array.isArray(value)
    ? [...new Set(value.map((role) => String(role).trim()).filter(Boolean))]
    : [];
  if (roles.includes("*") && roles.length > 1) {
    throw new SkillWriteError("roles_allowed wildcard must not be combined with role ids");
  }
  return roles;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function assertExpectedVersion(existing: SkillAsset, expectedVersion: string | undefined): void {
  if (!expectedVersion?.trim()) {
    throw new SkillWriteError("skill_expected_version_required", 428);
  }
  if (expectedVersion !== existing.file_version) {
    throw new SkillWriteError("skill_write_conflict", 409);
  }
}

/**
 * L25-04: resolve the owner label for a write. An absent input keeps the current
 * label; a present value must be a legal label, otherwise the write is rejected
 * with the single stable code the API contract allows (Spec §6 `structured
 * update`).
 */
function resolveOwnerInput(inputOwner: string | undefined, currentOwner: string): string {
  if (inputOwner === undefined) {
    return currentOwner;
  }
  const validated = validateOwnerInput(inputOwner);
  if (!validated.ok) {
    throw new SkillWriteError(validated.code, 400);
  }
  return validated.value;
}

/**
 * L25-04 / F-03: a Skill write that could not be terminated in the audit ledger
 * is rolled back to the previous bytes by the audit helper. When even the
 * rollback fails, the write is reported as a repair-required failure (500) — it
 * is never reported as a success, and the pending evidence is left in place.
 * A write whose intent could not be persisted never touches the file at all.
 */
async function withRollbackAwareErrors<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AuditedWriteRollbackError) {
      throw new SkillWriteError("skill_write_rollback_failed", 500);
    }
    if (error instanceof AuditedWriteRolledBackError) {
      throw new SkillWriteError("skill_write_rolled_back", 500);
    }
    if (error instanceof AuditedWriteIntentError) {
      throw new SkillWriteError("skill_audit_unavailable", 503);
    }
    throw error;
  }
}

async function authorizationAuditSummary(oldRoles: string[], newRoles: string[]) {
  const oldSet = new Set(oldRoles);
  const newSet = new Set(newRoles);
  const enteredWildcard = !oldSet.has("*") && newSet.has("*");
  const exitedWildcard = oldSet.has("*") && !newSet.has("*");
  let affectedRoleIds = [...new Set([
    ...oldRoles.filter((role) => role !== "*" && !newSet.has(role)),
    ...newRoles.filter((role) => role !== "*" && !oldSet.has(role))
  ])].sort();
  let affectedAgentCount: number | null = null;

  try {
    const config = await getAccessConfig();
    if (enteredWildcard || exitedWildcard) {
      affectedRoleIds = Object.keys(config.roles ?? {}).sort();
    }
    const affected = new Set(affectedRoleIds);
    affectedAgentCount = config.users.filter((user) => {
      if (user.enabled === false) return false;
      if (enteredWildcard || exitedWildcard) return true;
      const resolved = resolveRoleIds(user);
      if (!resolved.ok) return false;
      return resolved.roleIds.some((role) => affected.has(role));
    }).length;
  } catch {
    // Authorization changes must remain writable even if the admin audit cannot
    // enrich the record from access.yaml. The role delta is still preserved.
  }

  return {
    roles_allowed: newRoles,
    all_roles_visible: newSet.has("*"),
    entered_wildcard: enteredWildcard,
    exited_wildcard: exitedWildcard,
    affected_role_ids: affectedRoleIds,
    affected_agent_count: affectedAgentCount
  };
}

export function skillRelativePath(domain: string, name: string): string {
  return path.join("skills", assertSegment("domain", domain), `${assertSegment("name", name)}.md`);
}

/** Existing `roles_allowed` strings, carried over when a save does not change authorization. */
function preservedRolesAllowed(raw: string): string[] | undefined {
  if (!raw.startsWith("---\n")) return undefined;
  const end = raw.indexOf("\n---", 4);
  if (end < 0) return undefined;
  let data: unknown;
  try {
    data = parseYaml(raw.slice(4, end));
  } catch {
    return undefined;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  if (!Object.prototype.hasOwnProperty.call(data, "roles_allowed")) return undefined;
  const value = (data as { roles_allowed?: unknown }).roles_allowed;
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

export function assembleSkillMarkdown(
  input: SkillWriteInput,
  preservedRolesAllowed?: string[],
  resolvedOwner?: string
): string {
  if (typeof input.rawContent === "string") {
    return input.rawContent;
  }
  const name = assertSegment("name", input.name ?? "");
  const domain = assertSegment("domain", input.domain ?? "");
  const frontmatter: Record<string, unknown> = {
    name,
    title: input.title?.trim() || name,
    version: input.version?.trim() || "1.0.0",
    domain,
    status: input.status === "published" || input.status === "deprecated" ? input.status : "draft",
    triggers: Array.isArray(input.triggers) ? input.triggers : [],
    description:
      input.description?.trim() ||
      `${input.title?.trim() || name} - ${domain} domain governed skill SOP`
  };
  // Spec §4.1/4.3: authorization is always written explicitly; absent input keeps the current
  // list, and a brand-new Skill defaults to "no one" (`[]`) until roles are chosen.
  frontmatter.roles_allowed = input.roles_allowed !== undefined
    ? normalizeRolesAllowed(input.roles_allowed)
    : (preservedRolesAllowed ?? []);
  // L25-04: the owner label is written only when it is non-empty. An empty label
  // means "unspecified", so the key is omitted rather than written as `owner: ""`;
  // the read shape stays the same either way (Spec §3.1 / §5.4).
  if (resolvedOwner !== undefined && resolvedOwner !== "") {
    frontmatter.owner = resolvedOwner;
  }
  if (input.prerequisites) frontmatter.prerequisites = input.prerequisites;
  if (Array.isArray(input.eval_cases) && input.eval_cases.length > 0) {
    frontmatter.eval_cases = input.eval_cases;
  }
  const body = (input.content ?? "").replace(/^\n+/, "");
  return `---\n${stringify(frontmatter).trim()}\n---\n\n${body}\n`;
}

async function parseOrThrow(projectRoot: string, raw: string, filePath: string): Promise<SkillAsset> {
  // Use the resolved skills root so domain inference (`parts[1]`,
  // `parts.indexOf("domains")`) operates on content-dir-relative paths
  // regardless of where the skills tree physically lives.
  const skillsBase = (await loadContentPaths()).skills;
  const parsed = parseSkillMarkdown(raw, filePath, skillsBase);
  if (!parsed?.name) {
    throw new SkillWriteError("Failed to parse YAML frontmatter or missing required 'name' field");
  }
  assertSegment("name", parsed.name);
  assertSegment("domain", parsed.domain);
  if (parsed.roles_allowed_invalid) {
    throw new SkillWriteError("skill_roles_invalid", 400);
  }
  if (parsed.owner_invalid) {
    // L25-04: a corrupt owner declaration is repaired explicitly — fill it, clear
    // it, or fix the raw content. It is never carried into a file as-is.
    throw new SkillWriteError(SKILL_OWNER_INVALID_CODE, 400);
  }
  return parsed;
}

async function withValidation(skill: SkillAsset): Promise<SkillWithValidation> {
  return { ...skill, validation: await validateSkill(skill) };
}

type PreparedCreate = { relPath: string; raw: string; parsed: SkillAsset };

async function prepareCreateSkillFile(
  projectRoot: string,
  input: SkillWriteInput
): Promise<PreparedCreate> {
  let relPath: string;
  let raw: string;
  let parsed: SkillAsset;

  if (typeof input.rawContent === "string") {
    raw = input.rawContent;
    const skillsDir = (await loadContentPaths()).skills;
    parsed = await parseOrThrow(projectRoot, raw, path.join(skillsDir, "_tmp", "incoming.md"));
    relPath = skillRelativePath(parsed.domain, parsed.name);
    parsed = await parseOrThrow(projectRoot, raw, path.join(skillsDir, relPath.slice("skills/".length)));
    if ((input.name && parsed.name !== input.name.trim()) || (input.domain && parsed.domain !== input.domain.trim())) {
      throw new SkillWriteError("frontmatter name/domain must match the create request");
    }
  } else {
    relPath = skillRelativePath(input.domain ?? "", input.name ?? "");
    const owner = resolveOwnerInput(input.owner, "");
    raw = assembleSkillMarkdown(input, undefined, owner);
    const skillsDir = (await loadContentPaths()).skills;
    parsed = await parseOrThrow(projectRoot, raw, path.join(skillsDir, relPath.slice("skills/".length)));
    if (
      parsed.domain !== assertSegment("domain", input.domain ?? "") ||
      parsed.name !== assertSegment("name", input.name ?? "")
    ) {
      throw new SkillWriteError("frontmatter name/domain must match the create path");
    }
  }

  if (await pathExists(path.join(projectRoot, relPath))) {
    throw new SkillWriteError(`skill_path_conflict:${relPath}`, 409);
  }
  if (await getSkillByUri(parsed.uri)) {
    throw new SkillWriteError(`skill_uri_conflict:${parsed.uri}`, 409);
  }
  return { relPath, raw, parsed };
}

type PreparedUpdate = {
  relPath: string;
  raw: string;
  parsed: SkillAsset;
  existing: SkillAsset;
};

async function prepareUpdateSkillFile(
  projectRoot: string,
  domain: string,
  name: string,
  input: SkillWriteInput
): Promise<PreparedUpdate> {
  const oldUri = `lucy-skill://${assertSegment("domain", domain)}/${assertSegment("name", name)}`;
  const existing = await getSkillByUri(oldUri);
  if (!existing) throw new SkillWriteError(`Skill not found: ${oldUri}`, 404);
  assertExpectedVersion(existing, input.expected_version);

  const nextDomain = assertSegment("domain", input.domain || domain);
  const nextName = assertSegment("name", input.name || name);
  if (nextDomain !== domain || nextName !== name) {
    throw new SkillWriteError("skill_identity_immutable", 409);
  }
  const relPath = existing.relativePath;
  const merged: SkillWriteInput = {
    name: nextName,
    domain: nextDomain,
    title: input.title ?? existing.title,
    version: input.version ?? existing.version,
    status: input.status ?? existing.status,
    roles_allowed: input.roles_allowed,
    triggers: input.triggers ?? existing.triggers,
    description: input.description ?? existing.description,
    prerequisites: input.prerequisites ?? existing.prerequisites,
    eval_cases: input.eval_cases ?? existing.eval_cases,
    content: input.content ?? existing.content,
    rawContent: input.rawContent
  };
  if (existing.roles_allowed_invalid && input.roles_allowed === undefined && typeof input.rawContent !== "string") {
    // A corrupt ACL is repaired by choosing roles explicitly, never by silently saving "no one".
    throw new SkillWriteError("skill_roles_invalid", 400);
  }
  // L25-04: same rule for a corrupt owner. A structured save that omits `owner`
  // would drop the damaged key and silently clear the declaration, so it is
  // rejected until the owner is explicitly filled or cleared (Spec §3.2 / D05).
  if (existing.owner_invalid && input.owner === undefined && typeof input.rawContent !== "string") {
    throw new SkillWriteError(SKILL_OWNER_INVALID_CODE, 400);
  }
  // The raw content path owns the whole file, so the owner label is validated
  // from that content instead of from the request body.
  const resolvedOwner = typeof input.rawContent === "string"
    ? existing.owner
    : resolveOwnerInput(input.owner, existing.owner);
  const raw = assembleSkillMarkdown(merged, preservedRolesAllowed(existing.raw), resolvedOwner);
  const skillsDir = (await loadContentPaths()).skills;
  const parsed = await parseOrThrow(projectRoot, raw, path.join(skillsDir, relPath.slice("skills/".length)));
  if (parsed.uri !== oldUri) {
    throw new SkillWriteError("skill_identity_immutable", 409);
  }
  return { relPath, raw, parsed, existing };
}

function previewImpact(
  from: SkillAsset | null,
  to: SkillAsset,
  authSummary: Awaited<ReturnType<typeof authorizationAuditSummary>>
): SkillWritePreview["impact"] {
  return {
    status: { from: from?.status ?? null, to: to.status },
    rolesAllowed: { from: from?.roles_allowed ?? [], to: to.roles_allowed },
    owner: { from: from?.owner ?? null, to: to.owner },
    enteredWildcard: authSummary.entered_wildcard,
    exitedWildcard: authSummary.exited_wildcard,
    affectedRoleIds: authSummary.affected_role_ids,
    affectedAgentCount: authSummary.affected_agent_count ?? 0
  };
}

export async function previewCreateSkillFile(
  projectRoot: string,
  input: SkillWriteInput
): Promise<SkillWritePreview> {
  const { relPath, raw, parsed } = await prepareCreateSkillFile(projectRoot, input);
  const authSummary = await authorizationAuditSummary([], parsed.roles_allowed);
  return {
    operation: "create",
    uri: parsed.uri,
    relativePath: relPath,
    proposedMarkdown: raw,
    diff: previewDiff("", raw, relPath),
    validation: await validateSkill(parsed),
    impact: previewImpact(null, parsed, authSummary),
    expectedVersion: null
  };
}

export async function previewUpdateSkillFile(
  projectRoot: string,
  domain: string,
  name: string,
  input: SkillWriteInput
): Promise<SkillWritePreview> {
  const { relPath, raw, parsed, existing } = await prepareUpdateSkillFile(projectRoot, domain, name, input);
  const authSummary = await authorizationAuditSummary(existing.roles_allowed, parsed.roles_allowed);
  return {
    operation: "update",
    uri: parsed.uri,
    relativePath: relPath,
    proposedMarkdown: raw,
    diff: previewDiff(existing.raw, raw, relPath),
    validation: await validateSkill(parsed),
    impact: previewImpact(existing, parsed, authSummary),
    expectedVersion: existing.file_version
  };
}

export async function createSkillFile(
  projectRoot: string,
  input: SkillWriteInput,
  actor?: TrustedActor
): Promise<SkillWithValidation> {
  const { relPath, raw, parsed } = await prepareCreateSkillFile(projectRoot, input);
  const authSummary = await authorizationAuditSummary([], parsed.roles_allowed);
  await withRollbackAwareErrors(() =>
    auditedWriteFile(projectRoot, relPath, raw, {
      enabled: true,
      changeType: "skill_create",
      assetKind: "skill",
      ...auditActorFields(actor),
      source: "skills_api",
      targetId: parsed.uri,
      operation: "create",
      newSummary: { ...authSummary, file_version: parsed.file_version, owner: parsed.owner }
    }, { rollbackOnTerminalFailure: true, requireIntent: true })
  );
  invalidateSkillsCache();
  invalidateEnrichmentSnapshot();
  const saved = await getSkillByUri(parsed.uri);
  if (!saved) throw new SkillWriteError("Skill was written but could not be reloaded", 500);
  return withValidation(saved);
}

export async function updateSkillFile(
  projectRoot: string,
  domain: string,
  name: string,
  input: SkillWriteInput,
  actor?: TrustedActor
): Promise<SkillWithValidation> {
  const { relPath, raw, parsed, existing } = await prepareUpdateSkillFile(projectRoot, domain, name, input);

  const oldAuthSummary = await authorizationAuditSummary(existing.roles_allowed, existing.roles_allowed);
  const newAuthSummary = await authorizationAuditSummary(existing.roles_allowed, parsed.roles_allowed);
  await withRollbackAwareErrors(() =>
    auditedWriteFile(projectRoot, relPath, raw, {
      enabled: true,
      changeType: "skill_edit_save",
      assetKind: "skill",
      ...auditActorFields(actor),
      source: "skills_api",
      targetId: parsed.uri,
      operation: "edit_save",
      oldSummary: {
        ...oldAuthSummary,
        file_version: existing.file_version,
        owner: existing.owner,
        // The corrupt declaration is recorded as a flag, never as its raw text.
        ...(existing.owner_invalid ? { owner_invalid: true } : {})
      },
      newSummary: { ...newAuthSummary, file_version: parsed.file_version, owner: parsed.owner }
    }, { rollbackOnTerminalFailure: true, requireIntent: true })
  );
  invalidateSkillsCache();
  invalidateEnrichmentSnapshot();
  const saved = await getSkillByUri(parsed.uri);
  if (!saved) throw new SkillWriteError("Skill was written but could not be reloaded", 500);
  return withValidation(saved);
}

export async function deleteSkillFile(
  projectRoot: string,
  domain: string,
  name: string,
  expectedVersion?: string,
  actor?: TrustedActor
): Promise<{ uri: string; relativePath: string }> {
  const uri = `lucy-skill://${assertSegment("domain", domain)}/${assertSegment("name", name)}`;
  const existing = await getSkillByUri(uri);
  if (!existing) throw new SkillWriteError(`Skill not found: ${uri}`, 404);
  assertExpectedVersion(existing, expectedVersion);
  const authSummary = await authorizationAuditSummary(existing.roles_allowed, []);
  await withRollbackAwareErrors(() =>
    auditedRemoveFile(projectRoot, existing.relativePath, {
      enabled: true,
      changeType: "skill_delete",
      assetKind: "skill",
      ...auditActorFields(actor),
      source: "skills_api",
      targetId: uri,
      operation: "delete",
      oldSummary: {
        ...authSummary,
        roles_allowed: existing.roles_allowed,
        all_roles_visible: existing.roles_allowed.includes("*"),
        file_version: existing.file_version,
        owner: existing.owner,
        ...(existing.owner_invalid ? { owner_invalid: true } : {})
      }
    }, { rollbackOnTerminalFailure: true, requireIntent: true })
  );
  invalidateSkillsCache();
  invalidateEnrichmentSnapshot();
  return { uri, relativePath: existing.relativePath };
}
