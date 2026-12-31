/**
 * L25-16 — 控制面授权判定（Spec §3.2.2，Normative）。
 *
 * 三条硬规则：
 *
 * 1. **逐条 grant 判定**：一个工具可出现在多条 grant 中，判定逐条匹配，任一条满足即放行。
 *    用户可持多个角色，多角色的 ops grant 取并集。
 * 2. **逐对象完整匹配（R03 / N02）**：对任一目标对象，必须存在**一条 grant 自身同时满足**
 *    ① 工具在 `g.tools` 内；② `g.asset_kinds` 覆盖该工具的适用域集合；
 *    ③ 工具为 `connection_scoped` 时 `g.connections` 存在且覆盖该对象所在的连接；
 *    ④ REQ-0175：Wiki 工具要求同一条 grant 显式给出精确 `wiki_keys` / 目录段
 *       `wiki_path_prefixes` 覆盖该目标；ACL 工具另要求 `allowed_target_roles`
 *       覆盖本次授予的角色集合。
 *    - 禁止跨 grant 拼接（不得用 A grant 的域配 B grant 的连接或 Wiki 目标）。
 *    - 禁止要求单条 grant 覆盖整批（grant A 只授连接 A、grant B 只授连接 B 时，
 *      两个对象各自被其自身完整匹配的 grant 授权，合并调用必须放行）。
 * 3. **缺省即拒绝**（fail-closed），不回落为「全部允许」或隐式实例级 Wiki 放行。
 *
 * 仅走 `user.allow` 旧式直配的用户（`hasLegacyDirectAllow`）**不获得任何 ops 授权**。
 */

import { resolveToolOrAlias } from "../mcp/tool-registry.js";
import { normalizeWikiDirectoryPathCore, normalizeWikiKey } from "../wiki-key.js";
import {
  CONTROL_PLANE_TOOLS, getOpsToolSpec, isOpsAssetKind, type OpsAssetKind, type OpsToolSpec
} from "./control-plane.js";

/** 新建文档的初始受众，绑定同一条正文 grant；版本和变更人由所有者写入路径签注。 */
export interface WikiInitialReaders {
  roles: string[];
  expires_at?: string;
  version?: string;
  approved_by?: string;
}

export function normalizeWikiInitialReaders(raw: unknown): WikiInitialReaders | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (Object.keys(record).some(key => !["roles", "expires_at", "version", "approved_by"].includes(key))) return null;
  const roles = Array.isArray(record.roles) && !record.roles.length ? [] : normalizeOpsTargetRoles(record.roles);
  if (!roles) return null;
  const { expires_at, version, approved_by } = record;
  if (expires_at !== undefined && (typeof expires_at !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(expires_at) ||
    !Number.isFinite(Date.parse(expires_at)) ||
    new Date(expires_at).toISOString() !== (expires_at.includes(".") ? expires_at : expires_at.replace("Z", ".000Z")))) return null;
  if (version !== undefined && (typeof version !== "string" || !version.trim())) return null;
  if (approved_by !== undefined && (typeof approved_by !== "string" || !approved_by.trim())) return null;
  return { roles, ...(expires_at ? { expires_at } : {}), ...(version ? { version } : {}), ...(approved_by ? { approved_by } : {}) };
}

export interface OpsGrant {
  tools: string[];
  actions?: string[];
  asset_kinds: OpsAssetKind[];
  /** 连接域约束；`undefined` / 空数组 = 不允许任何连接域目标（fail-closed）。 */
  connections?: string[];
  /** 实例级范围（首期只有 `read_only`）；不得用于写类工具。 */
  instance_scope?: string;
  /**
   * REQ-0175 — 精确 Wiki key 集合（规范化后，NFC）。缺省/空集 = 不覆盖任何
   * Wiki 目标（fail-closed；无隐式实例级放行）。
   */
  wiki_keys?: string[];
  /**
   * REQ-0175 — Wiki 目录前缀集合（规范目录段，NFC，无尾部 `/`）。前缀按规范
   * 目录段边界匹配：`finance` 仅匹配 `finance/...`，严禁匹配 `finance-old/...`。
   */
  wiki_path_prefixes?: string[];
  /**
   * REQ-0175 — `gov_wiki_access_apply` 可变更的目标角色上限。缺省/空集 =
   * 不允许任何 ACL 授予（fail-closed）。`"*"` 表示显式允许全体角色（高风险，
   * 仅 Owner/Admin 可授予该 grant；提交端仍强制 `confirmed_all`）。
   */
  allowed_target_roles?: string[];
  wiki_initial_readers?: WikiInitialReaders;
}

export type OpsGrantRejectReason =
  | "ops_grant_tools_wildcard_forbidden"
  | "ops_grant_tools_invalid"
  | "ops_grant_asset_kinds_invalid"
  | "ops_grant_connections_invalid"
  | "ops_grant_instance_scope_invalid"
  | "ops_grant_wiki_keys_invalid"
  | "ops_grant_wiki_path_prefixes_invalid"
  | "ops_grant_wiki_initial_readers_invalid"
  | "ops_grant_allowed_target_roles_invalid";

export type OpsGrantNormalization =
  | { ok: true; value: OpsGrant }
  | { ok: false; reason: OpsGrantRejectReason };

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    const trimmed = item.trim();
    if (!trimmed) return undefined;
    out.push(trimmed);
  }
  return out;
}

// ─── REQ-0175 — 严格 Wiki 目标 / 角色上限规范化 ─────────────────────────────

const CONTROL_OR_NUL = /[\u0000-\u001f\u007f]/;
/** 通配 / 正则元字符一律拒绝：Wiki 授权只接受字面量 key 与目录段前缀。 */
const WIKI_METACHARS = /[\\*?\[\]{}()|+^$]/;
const ENCODED_PATH_MARKER = /%(?:2e|2f|5c|00)/i;
const ROLE_METACHARS = /[\\*?\[\]{}()|+^$\/]/;

function hasUnsafeWikiRaw(value: string): boolean {
  if (CONTROL_OR_NUL.test(value)) return true;
  if (WIKI_METACHARS.test(value)) return true;
  if (value.includes("\\")) return true;
  if (ENCODED_PATH_MARKER.test(value)) return true;
  return false;
}

/**
 * REQ-0175 — strict canonical Wiki key for grant scopes and tool targets.
 *
 * Wraps the ONE existing `normalizeWikiKey` (Wiki service addressing), adds:
 * Unicode NFC, rejection of `..`, `%2e%2e` (and other encoded traversal),
 * `\`, `//`, root `/`, `./`, `*`/regex wildcards, NUL bytes and pure-whitespace
 * input. The canonical result must equal the input (no silent rewrite to a
 * different target).
 */
export function normalizeOpsWikiKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!raw || raw.trim() !== raw) return null;
  if (hasUnsafeWikiRaw(raw)) return null;
  const nfc = raw.normalize("NFC");
  if (
    nfc.startsWith("/") ||
    nfc.startsWith("./") ||
    nfc.includes("//") ||
    nfc.includes("/./") ||
    nfc.includes("/../") ||
    nfc === "." ||
    nfc === ".." ||
    nfc.startsWith("../")
  ) {
    return null;
  }
  const segments = nfc.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.trim() !== segment)) {
    return null;
  }
  if (!nfc.endsWith(".md")) return null;
  try {
    const normalized = normalizeWikiKey(nfc);
    if (normalized !== nfc) return null;
    if (normalized.startsWith("/") || normalized.includes("//") || normalized.includes("\\")) return null;
    return normalized;
  } catch {
    return null;
  }
}

/**
 * REQ-0175 — strict canonical Wiki directory prefix (no trailing `/`).
 * Reuses `normalizeWikiDirectoryPathCore` (the body of the Wiki service's
 * `normalizeWikiDirectoryPath`) plus Unicode NFC and the same unsafe-input
 * rejections. A single trailing `/` is accepted and stripped; `//` is not.
 */
export function normalizeOpsWikiDirectoryPrefix(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (!raw || raw.trim() !== raw) return null;
  if (hasUnsafeWikiRaw(raw)) return null;
  const nfc = raw.normalize("NFC");
  if (nfc === "/" || nfc.startsWith("/") || nfc.includes("//")) return null;
  const candidate = nfc.endsWith("/") ? nfc.slice(0, -1) : nfc;
  if (!candidate || candidate === "." || candidate === "..") return null;
  if (candidate.startsWith("./") || candidate.includes("/./") || candidate.includes("/../")) return null;
  const segments = candidate.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.trim() !== segment)) {
    return null;
  }
  try {
    const normalized = normalizeWikiDirectoryPathCore(candidate);
    if (normalized !== candidate) return null;
    return normalized;
  } catch {
    return null;
  }
}

/**
 * REQ-0175 — strict role cap list for `allowed_target_roles`.
 * `"*"` is accepted only as an exact entry; wildcards/regex/paths are rejected.
 */
export function normalizeOpsTargetRoles(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") return null;
    if (!item || item.trim() !== item) return null;
    const nfc = item.normalize("NFC");
    if (CONTROL_OR_NUL.test(nfc)) return null;
    if (nfc === "*") {
      out.add("*");
      continue;
    }
    if (ROLE_METACHARS.test(nfc) || /\s/.test(nfc)) return null;
    out.add(nfc);
  }
  if (out.size === 0) return null;
  if (out.has("*") && out.size > 1) return null;
  return [...out].sort();
}

/** True when the grant declares at least one Wiki target (exact key or prefix). */
export function grantHasWikiTargetScope(grant: Pick<OpsGrant, "wiki_keys" | "wiki_path_prefixes">): boolean {
  return (grant.wiki_keys?.length ?? 0) > 0 || (grant.wiki_path_prefixes?.length ?? 0) > 0;
}

/** Directory-segment boundary prefix match (`finance` matches `finance/a.md`, never `finance-old/a.md`). */
export function wikiKeyWithinPrefix(wikiKey: string, prefix: string): boolean {
  return wikiKey.startsWith(`${prefix}/`);
}

/** Same-grant Wiki target coverage (key/prefix). Input key is normalized defensively. */
export function grantCoversWikiKey(
  grant: Pick<OpsGrant, "wiki_keys" | "wiki_path_prefixes">,
  wikiKey: string
): boolean {
  const normalized = normalizeOpsWikiKey(wikiKey);
  if (!normalized) return false;
  if (grant.wiki_keys?.includes(normalized)) return true;
  for (const prefix of grant.wiki_path_prefixes ?? []) {
    if (wikiKeyWithinPrefix(normalized, prefix)) return true;
  }
  return false;
}

/**
 * 规范化一条 `allow.ops[]` grant。`ops.tools` **不允许 `*`**（与 `allow.tools` 的 `*` 禁令一致）。
 */
// Keep the internal names for older tools (some canonical entries fan out by view).
export function normalizeGovernanceTool(tool: string): string {
  const entry = resolveToolOrAlias(tool)?.entry;
  if (entry?.canonicalName === "gov_semantic_publish") return "ops_semantic_publish";
  const spec = entry && getOpsToolSpec(entry.canonicalName);
  return entry && (spec?.delegatedRead || spec?.delegatedAction) ? entry.canonicalName : tool;
}

export function normalizeOpsGrant(raw: unknown): OpsGrantNormalization {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, reason: "ops_grant_tools_invalid" };
  }
  const source = raw as Record<string, unknown>;

  const tools = stringList(source.tools)?.map(normalizeGovernanceTool);
  const actions = source.actions === undefined ? undefined : stringList(source.actions);
  const needsAction = tools?.some(tool => getOpsToolSpec(tool)?.delegatedAction);
  if (needsAction && source.instance_scope !== undefined) {
    return { ok: false, reason: "ops_grant_instance_scope_invalid" };
  }
  if ((source.actions !== undefined || needsAction) && (!actions?.length || !tools?.every(tool => {
    const spec = getOpsToolSpec(tool);
    return actions.every(action => spec?.delegatedRead ? action === "read" : spec?.delegatedAction?.includes(action));
  }))) {
    return { ok: false, reason: "ops_grant_tools_invalid" };
  }
  if (!tools) return { ok: false, reason: "ops_grant_tools_invalid" };
  if (tools.includes("*")) return { ok: false, reason: "ops_grant_tools_wildcard_forbidden" };

  const kinds = stringList(source.asset_kinds);
  if (!kinds) return { ok: false, reason: "ops_grant_asset_kinds_invalid" };
  for (const kind of kinds) {
    if (!isOpsAssetKind(kind)) return { ok: false, reason: "ops_grant_asset_kinds_invalid" };
  }

  let connections: string[] | undefined;
  if (source.connections !== undefined && source.connections !== null) {
    connections = stringList(source.connections);
    if (!connections) return { ok: false, reason: "ops_grant_connections_invalid" };
  } else {
    // VOPS-04 也用 `scope.connections` 表述；两种写法都接受，但缺省一律 fail-closed。
    const scope = source.scope;
    if (scope && typeof scope === "object" && !Array.isArray(scope)) {
      const scoped = (scope as Record<string, unknown>).connections;
      if (scoped !== undefined && scoped !== null) {
        connections = stringList(scoped);
        if (!connections) return { ok: false, reason: "ops_grant_connections_invalid" };
      }
    }
  }

  let instanceScope: string | undefined;
  if (source.instance_scope !== undefined && source.instance_scope !== null) {
    if (typeof source.instance_scope !== "string" || !source.instance_scope.trim()) {
      return { ok: false, reason: "ops_grant_instance_scope_invalid" };
    }
    instanceScope = source.instance_scope.trim();
  }

  let wikiKeys: string[] | undefined;
  if (source.wiki_keys !== undefined && source.wiki_keys !== null) {
    if (!Array.isArray(source.wiki_keys) || source.wiki_keys.length === 0) {
      return { ok: false, reason: "ops_grant_wiki_keys_invalid" };
    }
    const normalized = new Set<string>();
    for (const item of source.wiki_keys) {
      const key = normalizeOpsWikiKey(item);
      if (!key) return { ok: false, reason: "ops_grant_wiki_keys_invalid" };
      normalized.add(key);
    }
    wikiKeys = [...normalized].sort();
  }

  let wikiPrefixes: string[] | undefined;
  if (source.wiki_path_prefixes !== undefined && source.wiki_path_prefixes !== null) {
    if (!Array.isArray(source.wiki_path_prefixes) || source.wiki_path_prefixes.length === 0) {
      return { ok: false, reason: "ops_grant_wiki_path_prefixes_invalid" };
    }
    const normalized = new Set<string>();
    for (const item of source.wiki_path_prefixes) {
      const prefix = normalizeOpsWikiDirectoryPrefix(item);
      if (!prefix) return { ok: false, reason: "ops_grant_wiki_path_prefixes_invalid" };
      normalized.add(prefix);
    }
    wikiPrefixes = [...normalized].sort();
  }

  let allowedTargetRoles: string[] | undefined;
  if (source.allowed_target_roles !== undefined && source.allowed_target_roles !== null) {
    const roles = normalizeOpsTargetRoles(source.allowed_target_roles);
    if (!roles) return { ok: false, reason: "ops_grant_allowed_target_roles_invalid" };
    allowedTargetRoles = roles;
  }

  const initial = normalizeWikiInitialReaders(source.wiki_initial_readers);
  if (source.wiki_initial_readers !== undefined && (!initial || !tools.includes("gov_wiki_content_apply")
    || !kinds.includes("wiki") || !(wikiKeys || wikiPrefixes))) {
    return { ok: false, reason: "ops_grant_wiki_initial_readers_invalid" };
  }
  return {
    ok: true,
    value: {
      ...(initial ? { wiki_initial_readers: initial } : {}),
      tools,
      asset_kinds: kinds as OpsAssetKind[],
      ...(actions ? { actions } : {}),
      ...(connections ? { connections } : {}),
      ...(instanceScope ? { instance_scope: instanceScope } : {}),
      ...(wikiKeys ? { wiki_keys: wikiKeys } : {}),
      ...(wikiPrefixes ? { wiki_path_prefixes: wikiPrefixes } : {}),
      ...(allowedTargetRoles ? { allowed_target_roles: allowedTargetRoles } : {})
    }
  };
}

/** access.yaml 的最小结构视图——避免 import `proxy/identity.ts` 的非导出类型。 */
export interface OpsAccessRoleLike {
  allow?: { ops?: unknown } | undefined;
}

export interface OpsAccessConfigLike {
  roles?: Record<string, OpsAccessRoleLike | undefined>;
  users?: Array<{ id: string; role?: string | null; roles?: unknown; enabled?: boolean }>;
}

/**
 * 收集一个角色集合上的全部 ops grant（多角色并集）。
 *
 * ⚠️ 只读 `role.allow.ops`；旧式 `user.allow` 直配不产生任何 ops 授权。
 */
export function collectOpsGrants(
  config: OpsAccessConfigLike | undefined,
  roleIds: readonly string[]
): OpsGrant[] {
  const grants: OpsGrant[] = [];
  if (!config?.roles) return grants;
  for (const roleId of roleIds) {
    const raw = config.roles[roleId]?.allow?.ops;
    if (!Array.isArray(raw)) continue;
    for (const item of raw) {
      const normalized = normalizeOpsGrant(item);
      if (!normalized.ok) continue;
      grants.push(normalized.value);
    }
  }
  return grants;
}

/** 某个用户（或角色集合）显式授予的控制面工具名集合。 */
export function opsToolsFromGrants(grants: readonly OpsGrant[]): Set<string> {
  const tools = new Set<string>();
  for (const grant of grants) {
    for (const tool of grant.tools) tools.add(tool);
  }
  return tools;
}

export type OpsGrantMismatchReason =
  | "tool_not_listed"
  | "kind_not_covered"
  | "connection_scope_absent"
  | "connection_out_of_scope"
  | "read_only_scope"
  | "wiki_scope_absent"
  | "wiki_scope_out_of_scope"
  | "access_role_scope_absent"
  | "wiki_initial_readers_stale"
  | "target_role_out_of_scope";

export interface OpsGrantMatch {
  /** 是否存在一条 grant 自身完整覆盖该对象。 */
  matched: boolean;
  /** 不匹配原因（便于排障；matched 时为空）。 */
  reasons: OpsGrantMismatchReason[];
}

export interface OpsGrantTargetOptions {
  /** Wiki key（仅 Wiki 域工具使用；缺省即 fail-closed）。 */
  wikiKey?: string;
  /** ACL 工具要授予/替换到的目标角色集合。 */
  targetRoles?: readonly string[];
}

/**
 * 逐对象完整匹配（Spec §3.2.2 规则 4）。
 *
 * @param connectionId 该对象所在的连接；非连接域工具可传空串。
 * @param options      REQ-0175 Wiki 目标 / ACL 目标角色（Wiki 工具缺省即拒绝）。
 */
export function matchOpsGrantForTarget(
  grants: readonly OpsGrant[],
  tool: OpsToolSpec,
  connectionId: string,
  options?: OpsGrantTargetOptions
): OpsGrantMatch {
  const reasons: OpsGrantMismatchReason[] = [];
  for (const grant of grants) {
    if (!grant.tools.includes(tool.name) || (tool.delegatedAction && !grant.actions?.some(action => tool.delegatedAction!.includes(action)))) {
      reasons.push("tool_not_listed");
      continue;
    }
    // Spec §3.2.2 规则 5：只读 grant 不得用于任何写类工具。
    if (grant.instance_scope === "read_only" && tool.write) {
      reasons.push("read_only_scope");
      continue;
    }
    const kindsCovered = tool.managedAssetKinds.every((kind) => grant.asset_kinds.includes(kind));
    if (!kindsCovered) {
      reasons.push("kind_not_covered");
      continue;
    }
    if (tool.connectionScoped) {
      if (!grant.connections || grant.connections.length === 0) {
        reasons.push("connection_scope_absent");
        continue;
      }
      if (!grant.connections.includes(connectionId)) {
        reasons.push("connection_out_of_scope");
        continue;
      }
    }
    if (tool.wikiScoped) {
      if (!grantHasWikiTargetScope(grant)) {
        reasons.push("wiki_scope_absent");
        continue;
      }
      if (!options?.wikiKey) {
        reasons.push("wiki_scope_absent");
        continue;
      }
      if (!grantCoversWikiKey(grant, options.wikiKey)) {
        reasons.push("wiki_scope_out_of_scope");
        continue;
      }
      if (tool.accessRoleScoped) {
        if (!grant.allowed_target_roles || grant.allowed_target_roles.length === 0) {
          reasons.push("access_role_scope_absent");
          continue;
        }
        // `undefined` = caller did not declare the target roles at all (fail-closed).
        // An explicit empty list is a narrowing to 无人可见: no role is granted,
        // so the cap is vacuously satisfied.
        if (options.targetRoles === undefined) {
          reasons.push("access_role_scope_absent");
          continue;
        }
        const normalizedRoles = options.targetRoles.map((role) => role.normalize("NFC"));
        if (!normalizedRoles.every((role) => grant.allowed_target_roles!.includes(role))) {
          reasons.push("target_role_out_of_scope");
          continue;
        }
      }
    }
    return { matched: true, reasons: [] };
  }
  return { matched: false, reasons };
}

/**
 * 一次调用对一组对象的授权裁决（逐对象保存结果，Spec §6.1 步骤 7）。
 */
export interface OpsAuthorizationDecision {
  ok: boolean;
  /** 未获授权的对象 → 不匹配原因。 */
  denied: Array<{ targetId: string; reasons: OpsGrantMismatchReason[] }>;
}

/** 拒绝多条匹配的预设，即使两条当前恰好批准相同受众。 */
export function resolveWikiInitialReaders(grants: readonly OpsGrant[], key: string) {
  const tool = getOpsToolSpec("gov_wiki_content_apply");
  if (!tool) return null;
  const matches = grants.filter(grant => grant.wiki_initial_readers &&
    matchOpsGrantForTarget([grant], tool, "", { wikiKey: key }).matched);
  const preset = matches.length === 1 ? matches[0]!.wiki_initial_readers : null;
  if (!preset?.version || !preset.approved_by || (preset.expires_at && Date.parse(preset.expires_at) <= Date.now())) return null;
  return { version: preset.version, roles: preset.roles, expires_at: preset.expires_at ?? null };
}

export interface OpsAuthorizationTarget {
  /** 仅用于正文新建，计划摘要绑定的预设须与当前权威一致。 */
  wikiInitialReaders?: string;
  id: string;
  connectionId: string;
  wikiKey?: string;
  targetRoles?: readonly string[];
}

export function authorizeOpsTargets(
  grants: readonly OpsGrant[],
  tool: OpsToolSpec,
  targets: ReadonlyArray<OpsAuthorizationTarget>
): OpsAuthorizationDecision {
  const denied: OpsAuthorizationDecision["denied"] = [];
  for (const target of targets) {
    const match = matchOpsGrantForTarget(grants, tool, target.connectionId, {
      ...(target.wikiKey === undefined ? {} : { wikiKey: target.wikiKey }),
      ...(target.targetRoles === undefined ? {} : { targetRoles: target.targetRoles })
    });
    if (!match.matched) denied.push({ targetId: target.id, reasons: match.reasons });
    else if (target.wikiInitialReaders !== undefined) {
      const preset = target.wikiKey && resolveWikiInitialReaders(grants, target.wikiKey);
      if (!preset || JSON.stringify(preset) !== target.wikiInitialReaders) {
        denied.push({ targetId: target.id, reasons: ["wiki_initial_readers_stale"] });
      }
    }
  }
  return { ok: denied.length === 0, denied };
}

/**
 * REQ-0161 §4 — Wave-1（A）两项既有控制面写工具。管理面（如 Token 的 owner 门禁）
 * 以登记表 `CONTROL_PLANE_TOOLS` 为唯一事实源核对，不在调用方各自抄写。
 */
export const WAVE_A_OPS_WRITE_TOOL_NAMES: readonly string[] = [
  "lucy_ops_connection_tables",
  "lucy_ops_source_import",
  "gov_schema_manifest_apply"
];

/** 登记表中实际存在的 Wave-1 写工具 spec（缺登记即视为无授权面，不向缺失项授权）。 */
export function waveAOpsWriteTools(): OpsToolSpec[] {
  const tools: OpsToolSpec[] = [];
  for (const name of WAVE_A_OPS_WRITE_TOOL_NAMES) {
    const spec = getOpsToolSpec(name);
    if (spec && spec.write) tools.push(spec);
  }
  return tools;
}

/**
 * REQ-0161 §5.1 — 给定角色集合的 grant 并集是否对任一 Wave-1 写工具持有**目标级**
 * 写授权。
 *
 * 对**项目实际连接**逐条 `matchOpsGrantForTarget` 精确匹配（工具、资产种类、连接
 * 须由同一条 grant 覆盖）；`connectionIds` 为 `null`（连接清单不可读）时退回由各
 * grant 自行声明的连接做同一精确匹配——此时无法用实际连接证伪，按持有写授权判定
 * （fail-closed），不回落为「全部放行」。
 */
export function hasWaveAWriteGrant(
  config: OpsAccessConfigLike | undefined,
  roleIds: readonly string[],
  connectionIds: readonly string[] | null
): boolean {
  const grants = collectOpsGrants(config, roleIds);
  if (grants.length === 0) return false;
  const declared = new Set<string>();
  for (const grant of grants) {
    for (const connection of grant.connections ?? []) declared.add(connection);
  }
  for (const tool of waveAOpsWriteTools()) {
    const candidates = tool.connectionScoped ? connectionIds ?? [...declared].sort() : [""];
    for (const connectionId of candidates) {
      if (matchOpsGrantForTarget(grants, tool, connectionId).matched) return true;
    }
  }
  return false;
}

/**
 * REQ-0161 §5.2.1 — 完整有效控制面写集合：登记表中任一 `write: true` 工具
 * （Wave-1 连接写、概念写 **与** REQ-0175 Wiki 正文/ACL 写）经同一精确 grant
 * 匹配即视为「已有写权」。仅概念只读／`write: false` 不算。供共同提交首次／
 * 扩权／失权重授谓词复用；Wave-1 专用门禁继续用 `hasWaveAWriteGrant`。
 */
export function controlPlaneWriteTools(): OpsToolSpec[] {
  const tools: OpsToolSpec[] = [];
  for (const tool of CONTROL_PLANE_TOOLS) {
    if (tool.write) tools.push(tool);
  }
  return tools;
}

/**
 * 一条 grant 是否自身构成有效的 Wiki 写范围（供无具体目标的写权谓词使用）。
 * 缺目标集 / 空 ACL 角色上限 / 列了 `*` 但未在 `allowed_target_roles` 显式给出
 * 的 grant 一律不算有效写权。
 */
function grantSatisfiesWikiWriteTool(grant: OpsGrant, tool: OpsToolSpec): boolean {
  if (!grant.tools.includes(tool.name)) return false;
  if (grant.instance_scope === "read_only" && tool.write) return false;
  if (!tool.managedAssetKinds.every((kind) => grant.asset_kinds.includes(kind))) return false;
  if (!grantHasWikiTargetScope(grant)) return false;
  const declaredKeys = [
    ...(grant.wiki_keys ?? []),
    ...(grant.wiki_path_prefixes ?? []).map((prefix) => `${prefix}/__ops_probe__.md`)
  ];
  if (declaredKeys.length === 0) return false;
  if (tool.accessRoleScoped) {
    if (!grant.allowed_target_roles || grant.allowed_target_roles.length === 0) return false;
    // 以 grant 自身声明的目标角色做完整匹配（任一角色上限即可证明存在可写目标）。
    const declaredRoles = grant.allowed_target_roles.slice(0, 1);
    return matchOpsGrantForTarget([grant], tool, "", {
      wikiKey: declaredKeys[0],
      targetRoles: declaredRoles
    }).matched;
  }
  return matchOpsGrantForTarget([grant], tool, "", { wikiKey: declaredKeys[0] }).matched;
}

export function hasEffectiveControlPlaneWriteGrant(
  config: OpsAccessConfigLike | undefined,
  roleIds: readonly string[],
  connectionIds: readonly string[] | null
): boolean {
  const grants = collectOpsGrants(config, roleIds);
  if (grants.length === 0) return false;
  const declared = new Set<string>();
  for (const grant of grants) {
    for (const connection of grant.connections ?? []) declared.add(connection);
  }
  for (const tool of controlPlaneWriteTools()) {
    if (tool.wikiScoped) {
      // REQ-0175 — Wiki 写权按「同一条 grant + 同工具 + wiki 域 + 显式目标范围」
      // 精确判定；缺目标集或空 ACL 角色上限的 grant 不构成有效写权。
      if (grants.some((grant) => grantSatisfiesWikiWriteTool(grant, tool))) return true;
      continue;
    }
    const candidates = tool.connectionScoped ? connectionIds ?? [...declared].sort() : [""];
    for (const connectionId of candidates) {
      if (matchOpsGrantForTarget(grants, tool, connectionId).matched) return true;
    }
  }
  return false;
}

// ─── REQ-0375 — 派生准备入口（单一实现） ────────────────────────────────────

/** S2 冻结名：无 legacy 别名，双 profile 同名。 */
export const CONFIG_PREPARE_TOOL_NAME = "gov_config_prepare";

/**
 * 派生可见性来源：连接域原配置工具（连接表范围 / 语义导入 / Manifest 追加 /
 * 语义只读）与 Wiki 正文写工具（须同条 grant 有精确 Wiki 目标范围）。
 */
const CONFIG_PREPARE_CONNECTION_TOOLS = [
  "lucy_ops_connection_tables",
  "lucy_ops_source_import",
  "gov_schema_manifest_apply",
  "gov_source_semantic_get"
] as const;
const CONFIG_PREPARE_WIKI_TOOL = "gov_wiki_content_apply";

/**
 * grant 是否以任一注册表名称（canonical / legacy alias / minLegacyGrant）列出某工具。
 * 兼容基础授权名与 `gov_*` 规范名（经注册表解析，不靠前缀猜测）。
 */
export function grantListsOpsTool(grant: Pick<OpsGrant, "tools">, toolName: string): boolean {
  if (grant.tools.includes(toolName)) return true;
  const resolved = resolveToolOrAlias(toolName);
  if (!resolved) return false;
  const names = new Set<string>([
    resolved.entry.canonicalName,
    ...resolved.entry.minLegacyGrant,
    ...resolved.entry.legacyAliases.map((alias) => alias.alias)
  ]);
  return grant.tools.some((tool) => names.has(tool));
}

function grantWithSpecToolName(grant: OpsGrant, specName: string): OpsGrant {
  return grant.tools.includes(specName) ? grant : { ...grant, tools: [specName] };
}

/**
 * REQ-0375 单一派生谓词（Spec「可见性与调用授权的派生谓词」）：
 *
 * 1. `gov_connection_tables_apply` / `gov_source_semantic_apply` /
 *    `gov_schema_manifest_apply` / `gov_source_semantic_get` 任一存在至少一个
 *    已配置连接的有效完整 grant（工具＋域＋连接＋非只读，复用
 *    `matchOpsGrantForTarget` 逐对象完整匹配）；
 * 2. `gov_wiki_content_apply` 存在有效 grant 且同条 grant 有精确
 *    `wiki_keys` / `wiki_path_prefixes`；
 *
 * 直接列 `gov_config_prepare` 不满足以上任一项（无授权效果）。
 * 仅拥有数据面、业务 Skill 通道或站点身份同样不满足。
 */
export function grantSupportsConfigPrepare(
  grant: OpsGrant,
  configuredConnectionIds: readonly string[]
): boolean {
  for (const toolName of CONFIG_PREPARE_CONNECTION_TOOLS) {
    const spec = getOpsToolSpec(toolName);
    if (!spec) continue;
    if (!grantListsOpsTool(grant, spec.name)) continue;
    const candidate = grantWithSpecToolName(grant, spec.name);
    for (const connectionId of configuredConnectionIds) {
      if (matchOpsGrantForTarget([candidate], spec, connectionId).matched) return true;
    }
  }
  const wikiSpec = getOpsToolSpec(CONFIG_PREPARE_WIKI_TOOL);
  if (wikiSpec && grantListsOpsTool(grant, wikiSpec.name)) {
    const declaredKeys = [
      ...(grant.wiki_keys ?? []),
      ...(grant.wiki_path_prefixes ?? []).map((prefix) => `${prefix}/__ops_probe__.md`)
    ];
    if (declaredKeys.length > 0) {
      const candidate = grantWithSpecToolName(grant, wikiSpec.name);
      for (const wikiKey of declaredKeys) {
        if (matchOpsGrantForTarget([candidate], wikiSpec, "", { wikiKey }).matched) return true;
      }
    }
  }
  return false;
}

/** 任一有效 grant 满足派生谓词 → `gov_config_prepare` 可见/可调用。 */
export function hasConfigPrepareSurface(
  grants: readonly OpsGrant[],
  configuredConnectionIds: readonly string[] | null | undefined
): boolean {
  if (grants.length === 0) return false;
  const ids = configuredConnectionIds ?? [];
  return grants.some((grant) => grantSupportsConfigPrepare(grant, ids));
}

/**
 * 该 grant 列表是否提及任一连接域控制面工具（用于角色编译决定是否读取
 * ktx.yaml `configuredConnectionIds`；兼容 canonical 规范名，不靠前缀猜测）。
 */
export function opsGrantsReferenceConfiguredConnections(grants: readonly OpsGrant[]): boolean {
  for (const grant of grants) {
    for (const tool of grant.tools) {
      const direct = getOpsToolSpec(tool);
      if (direct?.connectionScoped === true) return true;
      const resolved = resolveToolOrAlias(tool)?.entry;
      if (!resolved) continue;
      for (const name of [resolved.canonicalName, ...resolved.minLegacyGrant]) {
        if (getOpsToolSpec(name)?.connectionScoped === true) return true;
      }
    }
  }
  return false;
}
