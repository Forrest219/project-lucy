/**
 * REQ-0130 — 行权限配置任务向导编排 API.
 *
 * Authority: docs/specs/lucy-20261128-row-policy-setup-wizard-spec.md v1.0
 *   POST /api/admin/row-policy/setup-wizard (dryRun-first)
 *   GET  /api/admin/row-policy/value-candidates
 *
 * Orchestrates existing Role create + Agent patch (inject) so gates /
 * confirmation / concurrent-edit contracts stay shared. Confirmation is
 * consumed only on Role create; Agent PATCH does not re-consume it.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ROLE_ID_RE, readAccessYaml } from "./access-config.js";
import { normalizeRoleForSave, roleCarriesRowPolicy } from "./roles.js";
import { parseAccessConfigTextAsync } from "../proxy/identity.js";
import type { RowPolicyAuthorityLookup } from "./row-policy-routes.js";
import { previewRowPolicyDraft } from "../proxy/row-policy-preview.js";
import { proofActorFields } from "./row-policy-confirmation.js";
import { resolveProjectRoot } from "../project.js";
import { recordConfigChange } from "./audit.js";
import { auditActorFields, trustedActorFromRequest } from "../security/request-actor.js";
import { requireOwnerForOps } from "../auth/guard.js";
import { rolesTouchControlPlane, type YamlRole } from "./agents.js";

export const SETUP_WIZARD_AUDIT_ACTION = "row_policy_setup_wizard";

export const SETUP_WIZARD_DEFAULT_TOOLS = [
  "lucy_catalog",
  "lucy_query",
  "lucy_explain_query",
  "lucy_begin_question",
  "lucy_continue_question"
] as const;

const VALUE_CANDIDATE_LIMIT = 500;
const VALUE_CANDIDATE_TIMEOUT_MS = 5_000;

type PredicateIn = {
  field?: unknown;
  op?: unknown;
  value?: unknown;
  values?: unknown;
};

export function sanitizeSetupWizardRoleId(agentId: string, sourceName: string): string {
  let base = `rp_${agentId}_${sourceName}`
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  if (!base.startsWith("rp_")) base = `rp_${base}`;
  if (base.length > 64) base = base.slice(0, 64).replace(/_+$/g, "");
  if (!ROLE_ID_RE.test(base)) {
    base = `rp_${Date.now()}`.slice(0, 64);
  }
  return base;
}

export function allocateSetupWizardRoleId(
  preferred: string | undefined,
  agentId: string,
  sourceName: string,
  existingRoleIds: Set<string>
): { roleId: string; conflict: boolean } {
  const seed = preferred?.trim()
    ? preferred.trim()
    : sanitizeSetupWizardRoleId(agentId, sourceName);
  if (!ROLE_ID_RE.test(seed)) {
    return { roleId: seed, conflict: true };
  }
  if (!existingRoleIds.has(seed)) return { roleId: seed, conflict: false };
  for (let i = 2; i < 100; i += 1) {
    const suffix = `_${i}`;
    const trimmed = seed.slice(0, Math.max(1, 64 - suffix.length));
    const candidate = `${trimmed}${suffix}`;
    if (ROLE_ID_RE.test(candidate) && !existingRoleIds.has(candidate)) {
      return { roleId: candidate, conflict: true };
    }
  }
  return { roleId: seed, conflict: true };
}

function normalizePredicates(raw: unknown): Array<{ field: string; op: "eq" | "in"; value?: string; values?: string[] }> | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Array<{ field: string; op: "eq" | "in"; value?: string; values?: string[] }> = [];
  for (const item of raw as PredicateIn[]) {
    if (!item || typeof item !== "object") return null;
    const field = typeof item.field === "string" ? item.field.trim() : "";
    if (!field) return null;
    if (item.op === "eq") {
      const value =
        typeof item.value === "string" || typeof item.value === "number" || typeof item.value === "boolean"
          ? String(item.value)
          : Array.isArray(item.value)
            ? String(item.value[0] ?? "")
            : "";
      if (!value) return null;
      out.push({ field, op: "eq", value });
      continue;
    }
    if (item.op === "in") {
      const values = Array.isArray(item.values)
        ? item.values.map((v) => String(v).trim()).filter(Boolean)
        : Array.isArray(item.value)
          ? item.value.map((v) => String(v).trim()).filter(Boolean)
          : typeof item.value === "string"
            ? item.value.split(",").map((v) => v.trim()).filter(Boolean)
            : [];
      if (values.length === 0) return null;
      out.push({ field, op: "in", values });
      continue;
    }
    return null;
  }
  return out;
}

export function buildSetupWizardRole(input: {
  connectionId: string;
  schema: string;
  sourceName: string;
  predicates: Array<{ field: string; op: "eq" | "in"; value?: string; values?: string[] }>;
  agentId: string;
}): YamlRole {
  return {
    description: `行权限向导：${input.agentId} → ${input.connectionId}/${input.schema}/${input.sourceName}`,
    permission_model_version: 2,
    allow: {
      connections: [input.connectionId],
      tableSelectors: [
        {
          connection: input.connectionId,
          schema: input.schema,
          names: [input.sourceName],
          row_access: "scoped",
          row_policy: { predicates: input.predicates }
        }
      ],
      tools: [...SETUP_WIZARD_DEFAULT_TOOLS]
    }
  } as YamlRole;
}

function forwardHeaders(request: FastifyRequest): Record<string, string> {
  const headers: Record<string, string> = {};
  const cookie = request.headers.cookie;
  if (typeof cookie === "string") headers.cookie = cookie;
  const authorization = request.headers.authorization;
  if (typeof authorization === "string") headers.authorization = authorization;
  const csrf = request.headers["x-csrf-token"];
  if (typeof csrf === "string") headers["x-csrf-token"] = csrf;
  return headers;
}

export function registerRowPolicySetupWizardRoutes(app: FastifyInstance, readAuthority?: RowPolicyAuthorityLookup): void {
  app.get<{
    Querystring: {
      connectionId?: string;
      schema?: string;
      sourceName?: string;
      field?: string;
    };
  }>("/api/admin/row-policy/value-candidates", async (request, reply) => {
    const connectionId = String(request.query.connectionId ?? "").trim();
    const schema = String(request.query.schema ?? "").trim();
    const sourceName = String(request.query.sourceName ?? "").trim();
    const field = String(request.query.field ?? "").trim();
    if (!connectionId || !schema || !sourceName || !field) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "BAD_REQUEST",
          message: "connectionId、schema、sourceName、field 均为必填"
        }
      });
    }
    // Best-effort distinct is not wired to a shared DB probe in this slice.
    // Fail open with an honest unavailable so the wizard can hand-type values (SC-08／SC-17).
    void VALUE_CANDIDATE_LIMIT;
    void VALUE_CANDIDATE_TIMEOUT_MS;
    return {
      ok: true,
      data: {
        unavailable: true,
        reason: "value_candidates_unavailable",
        message: "候选暂不可用，请手填",
        values: [] as string[],
        limit: VALUE_CANDIDATE_LIMIT
      }
    };
  });

  app.post<{
    Body: {
      dryRun?: boolean;
      agentId?: string;
      connectionId?: string;
      schema?: string;
      sourceName?: string;
      roleId?: string;
      predicates?: unknown;
      replaceRoles?: unknown;
      rowPolicyConfirmation?: unknown;
    };
  }>("/api/admin/row-policy/setup-wizard", async (request, reply) => {
    const dryRun = request.body?.dryRun !== false;
    const agentId = typeof request.body?.agentId === "string" ? request.body.agentId.trim() : "";
    const connectionId =
      typeof request.body?.connectionId === "string" ? request.body.connectionId.trim() : "";
    const schema = typeof request.body?.schema === "string" ? request.body.schema.trim() : "";
    const sourceName =
      typeof request.body?.sourceName === "string" ? request.body.sourceName.trim() : "";
    if (!agentId || !connectionId || !schema || !sourceName) {
      return reply.status(400).send({
        ok: false,
        error: { code: "BAD_REQUEST", message: "agentId、connectionId、schema、sourceName 均为必填" }
      });
    }
    const predicates = normalizePredicates(request.body?.predicates);
    if (!predicates) {
      return reply.status(400).send({
        ok: false,
        error: { code: "BAD_REQUEST", message: "predicates 必须为非空的等于／属于条件列表" }
      });
    }

    const projectRoot = await resolveProjectRoot();
    const authority = readAuthority ? await readAuthority().catch(() => null) : null;
    if (readAuthority && !authority) {
      return reply.status(503).send({
        ok: false, error: { code: "ACCESS_AUTHORITY_UNAVAILABLE", message: "访问配置暂不可用，请稍后重试。" }
      });
    }
    const { config } = authority ?? await readAccessYaml(projectRoot);
    const agent = (config.users ?? []).find((user) => user.id === agentId);
    if (!agent) {
      return reply.status(400).send({
        ok: false,
        error: { code: "AGENT_NOT_FOUND", message: `找不到 Agent：${agentId}` }
      });
    }
    const legacyRole =
      typeof (agent as { role?: unknown }).role === "string"
        ? String((agent as { role?: string }).role)
        : "";
    const rolesBefore = Array.isArray(agent.roles)
      ? agent.roles.map((id) => String(id))
      : legacyRole
        ? [legacyRole]
        : [];

    const existingIds = new Set(Object.keys(config.roles ?? {}));
    const preferredRoleId =
      typeof request.body?.roleId === "string" ? request.body.roleId.trim() : "";
    // Explicit override: never silently skip-if-exists onto an alternate id (SC-15).
    if (preferredRoleId) {
      if (!ROLE_ID_RE.test(preferredRoleId)) {
        return reply.status(400).send({
          ok: false,
          error: {
            code: "INVALID_ROLE_ID",
            message: "roleId must match ^[A-Za-z0-9_-]{1,64}$"
          }
        });
      }
      if (existingIds.has(preferredRoleId)) {
        return reply.status(409).send({
          ok: false,
          error: { code: "ROLE_ID_TAKEN", message: `role '${preferredRoleId}' already exists` }
        });
      }
    }
    const allocated = preferredRoleId
      ? { roleId: preferredRoleId, conflict: false }
      : allocateSetupWizardRoleId(undefined, agentId, sourceName, existingIds);
    if (!ROLE_ID_RE.test(allocated.roleId)) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "INVALID_ROLE_ID",
          message: "roleId must match ^[A-Za-z0-9_-]{1,64}$"
        }
      });
    }

    const roleDraft = buildSetupWizardRole({
      connectionId,
      schema,
      sourceName,
      predicates,
      agentId
    });
    const normalized = await normalizeRoleForSave(allocated.roleId, roleDraft, authority ? { accessConfig: authority.config } : undefined);
    if (!normalized.ok) {
      return reply.status(normalized.status).send({
        ok: false,
        error: {
          code: normalized.code,
          message: normalized.message,
          ...(normalized.detail ? { detail: normalized.detail } : {})
        }
      });
    }
    if (!roleCarriesRowPolicy(normalized.value)) {
      return reply.status(400).send({
        ok: false,
        error: { code: "INVALID_ROLE", message: "向导角色必须携带 scoped 行策略" }
      });
    }

    const preview = await previewRowPolicyDraft({
      roleId: allocated.roleId,
      role: normalized.value,
      authorityBaseline: authority ? { config: await parseAccessConfigTextAsync(authority.raw), version: authority.version } : undefined,
      tables: [{ connection: connectionId, schema, name: sourceName }],
      // REQ-0172 (B-1): the wizard signs for the SAME operation it forwards
      // verbatim into POST /api/admin/roles (role.create) at apply time.
      proof: {
        operation: "role.create",
        projectId: projectRoot,
        ...proofActorFields(trustedActorFromRequest(request))
      }
    });

    const rawConstraints = (agent as { constraints?: unknown }).constraints;
    const hasPersonalConstraints = (() => {
      if (!rawConstraints || typeof rawConstraints !== "object") return false;
      if (Array.isArray(rawConstraints)) return rawConstraints.length > 0;
      const sources = (rawConstraints as { sources?: unknown }).sources;
      if (Array.isArray(sources)) return sources.length > 0;
      return Object.keys(rawConstraints as Record<string, unknown>).length > 0;
    })();

    const previewPayload = {
      roleId: allocated.roleId,
      roleIdConflict: allocated.conflict,
      role: normalized.value,
      // REQ-0172 SC-02 — 与正式写入口同一规范化候选的内联计数诊断（可选字段）。
      ...(normalized.rowPolicyDiagnostics ? { rowPolicyDiagnostics: normalized.rowPolicyDiagnostics } : {}),
      agentId,
      agentRolesBefore: rolesBefore,
      agentRolesAfter: [allocated.roleId],
      toolsDefault: [...SETUP_WIZARD_DEFAULT_TOOLS],
      confirmation: preview.confirmation ?? null,
      previewOk: preview.ok,
      candidateDigest: preview.candidateDigest,
      basePolicyVersion: preview.basePolicyVersion,
      tables: preview.tables,
      constraintsDisclosure: hasPersonalConstraints,
      constraints: hasPersonalConstraints ? rawConstraints : undefined,
      replaceRolesRequired: true,
      auditAction: SETUP_WIZARD_AUDIT_ACTION
    };

    if (dryRun) {
      return { ok: true, data: { dryRun: true, ...previewPayload } };
    }

    if (request.body?.replaceRoles !== true) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "REPLACE_ROLES_REQUIRED",
          message: "正式落库必须带 replaceRoles: true"
        }
      });
    }
    if (!request.body?.rowPolicyConfirmation) {
      return reply.status(409).send({
        ok: false,
        error: {
          code: "ROW_POLICY_PREVIEW_REQUIRED",
          message: "最终行约束预览确认缺失或已失效",
          detail: { reason: "missing" }
        }
      });
    }

    // SC-16 — owner 门在任何写盘之前：ops-touching／已委托 Agent 的角色替换须 owner。
    const agentDelegated =
      typeof (agent as { delegated_from?: unknown }).delegated_from === "string" &&
      Boolean((agent as { delegated_from?: string }).delegated_from);
    if (rolesTouchControlPlane(config.roles, rolesBefore) || agentDelegated) {
      if (
        !(await requireOwnerForOps(
          request,
          reply as FastifyReply,
          "仅所有者可变更影响控制面可达范围的角色"
        ))
      ) {
        return;
      }
    }

    const headers = forwardHeaders(request);

    const roleCreate = await app.inject({
      method: "POST",
      url: "/api/admin/roles",
      headers,
      payload: {
        dryRun: false,
        roleId: allocated.roleId,
        role: normalized.value,
        rowPolicyConfirmation: request.body.rowPolicyConfirmation
      }
    });
    if (roleCreate.statusCode >= 400) {
      return reply.status(roleCreate.statusCode).send(roleCreate.json());
    }

    const agentPatch = await app.inject({
      method: "PATCH",
      url: `/api/admin/agents/${encodeURIComponent(agentId)}`,
      headers,
      payload: {
        dryRun: false,
        patch: { roles: [allocated.roleId] }
      }
    });

    if (agentPatch.statusCode >= 400) {
      const deleteAttempt = await app.inject({
        method: "DELETE",
        url: `/api/admin/roles/${encodeURIComponent(allocated.roleId)}`,
        headers,
        payload: { dryRun: false }
      });
      return reply.status(agentPatch.statusCode).send({
        ok: false,
        partial: true,
        error: {
          code: "SETUP_WIZARD_PARTIAL",
          message: "专用 Role 已创建，但更新 Agent 角色失败",
          detail: {
            roleId: allocated.roleId,
            failedStep: "agent_roles",
            agentError: agentPatch.json(),
            compensate: {
              deletedRole: deleteAttempt.statusCode < 400,
              deleteStatus: deleteAttempt.statusCode,
              deleteBody: deleteAttempt.json()
            }
          }
        }
      });
    }

    const actor = trustedActorFromRequest(request);
    try {
      await recordConfigChange({
        ...auditActorFields(actor),
        filePath: "access.yaml",
        changeType: SETUP_WIZARD_AUDIT_ACTION,
        operation: SETUP_WIZARD_AUDIT_ACTION,
        targetId: allocated.roleId,
        writeStatus: "committed",
        newSummary: {
          agentId,
          roleId: allocated.roleId,
          connectionId,
          schema,
          sourceName
        }
      });
    } catch {
      // Audit must not undo a successful write; SC-18 still prefers best-effort record.
    }

    return {
      ok: true,
      data: {
        dryRun: false,
        written: true,
        roleId: allocated.roleId,
        ...(normalized.rowPolicyDiagnostics ? { rowPolicyDiagnostics: normalized.rowPolicyDiagnostics } : {}),
        roleHref: `/admin/roles/${encodeURIComponent(allocated.roleId)}`,
        agentId,
        agentRolesBefore: rolesBefore,
        agentRolesAfter: [allocated.roleId],
        deepLinks: {
          role: `/admin/roles/${encodeURIComponent(allocated.roleId)}`,
          authorizationSummary: `/admin/authorization-summary?kind=agent&id=${encodeURIComponent(agentId)}`,
          rowPolicyView: `/admin/row-policies?connectionId=${encodeURIComponent(connectionId)}&schema=${encodeURIComponent(schema)}&sourceName=${encodeURIComponent(sourceName)}`
        },
        action: SETUP_WIZARD_AUDIT_ACTION
      }
    };
  });
}
