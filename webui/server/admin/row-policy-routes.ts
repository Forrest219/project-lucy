/**
 * Lucy v0.25 (L25-14 §3.2 / §5.3) — row-permission Admin routes (R2 preview).
 *
 * Authority: docs/specs/lucy-20261022-v2p5-row-permission-management-spec.md
 *   §3.2 (R2 最终行约束预览), §5.3 (保存前校验、预览与审计闭环), §6.1 (管理台交互),
 *   §9 (V08–V13).
 *
 * This module owns ONE endpoint:
 *
 *   POST /api/admin/roles/preview-row-policy
 *
 * The preview is read-only. It never writes configuration, never swaps the
 * committed policy in, and never takes the publish lock (a read-only preview may
 * run in parallel with a publish — spec §5.3 / D6).
 */
import type { FastifyInstance } from "fastify";
import { ROLE_ID_RE, type YamlAccessConfig } from "./access-config.js";
import { normalizeRoleForSave, validateRoleShape, type RowPolicySaveDiagnostics } from "./roles.js";
import { previewRowPolicyDraft, type RowPolicyPreviewProofOptions } from "../proxy/row-policy-preview.js";
import {
  PREVIEW_PROOF_OPERATIONS,
  proofActorFields,
  type PreviewProofOperation
} from "./row-policy-confirmation.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { resolveProjectRoot } from "../project.js";
import { trustedActorFromRequest } from "../security/request-actor.js";

interface PreviewTableInput {
  connection?: unknown;
  schema?: unknown;
  name?: unknown;
}

function normalizeTables(input: unknown): Array<{ connection: string; schema: string; name: string }> {
  if (!Array.isArray(input)) return [];
  const out: Array<{ connection: string; schema: string; name: string }> = [];
  for (const item of input as PreviewTableInput[]) {
    if (!item || typeof item !== "object") continue;
    const connection = typeof item.connection === "string" ? item.connection.trim() : "";
    const schema = typeof item.schema === "string" ? item.schema.trim() : "";
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!connection || !schema || !name) continue;
    out.push({ connection, schema, name });
  }
  return out;
}

/**
 * Register the row-permission Admin routes.
 *
 * Wiring (owned by the parent session, `webui/server/index.ts`):
 *
 *   import { registerRowPolicyRoutes } from "./admin/row-policy-routes.js";
 *   registerRowPolicyRoutes(app);
 */
export type RowPolicyAuthorityLookup = () => Promise<{
  config: YamlAccessConfig;
  raw: string;
  version: string;
} | null>;

export function registerRowPolicyRoutes(app: FastifyInstance, readAuthority?: RowPolicyAuthorityLookup): void {
  // POST /api/admin/roles/preview-row-policy — final row constraints before saving.
  app.post<{
    Body: {
      roleId?: string;
      /** The candidate Role (draft). When absent the committed Role is previewed. */
      role?: unknown;
      /** Candidate is the configuration with this Role removed. */
      removeRole?: boolean;
      tables?: PreviewTableInput[];
      /**
       * REQ-0172 (B-1): the intended write operation. When present and the
       * preview fully succeeds, the confirmation carries a `previewProof`.
       * Absent → the legacy confirmation object (dry previews stay unchanged).
       */
      operation?: unknown;
      /** Required exactly for `operation: "role.copy"`: the source Role id. */
      copySourceRoleId?: unknown;
    };
  }>("/api/admin/roles/preview-row-policy", async (request, reply) => {
    const body = request.body ?? {};
    const roleId = typeof body.roleId === "string" ? body.roleId.trim() : "";
    if (!roleId) {
      return reply.status(400).send({
        ok: false,
        error: { code: "BAD_REQUEST", message: "roleId is required" }
      });
    }
    if (!ROLE_ID_RE.test(roleId)) {
      return reply.status(400).send({
        ok: false,
        error: { code: "INVALID_ROLE_ID", message: "roleId must match ^[A-Za-z0-9_-]{1,64}$" }
      });
    }
    const removeRole = body.removeRole === true;
    const tables = normalizeTables(body.tables);
    if (tables.length === 0 && !removeRole) {
      return reply.status(400).send({
        ok: false,
        error: { code: "BAD_REQUEST", message: "tables must contain at least one table identity" }
      });
    }

    const authority = readAuthority ? await readAuthority().catch(() => null) : null;
    if (readAuthority && !authority) {
      return reply.status(503).send({
        ok: false, error: { code: "ACCESS_AUTHORITY_UNAVAILABLE", message: "访问配置暂不可用，请稍后重试。" }
      });
    }
    let role: unknown;
    // REQ-0172 SC-02 — 内联谓词计数诊断随预览成功响应返回（可选项，无内联
    // 谓词或删除候选时不出现）；计数只覆盖目标角色内联序列化，不含谓词值。
    let rowPolicyDiagnostics: RowPolicySaveDiagnostics | undefined;
    if (!removeRole && body.role !== undefined && body.role !== null) {
      const shape = validateRoleShape(body.role);
      if (!shape.ok) {
        return reply.status(400).send({
          ok: false,
          error: { code: "INVALID_ROLE", message: shape.reason }
        });
      }
      // Spec §14.2.1 — the preview and the save must build the SAME candidate.
      // The draft is therefore normalized exactly the way the write path
      // normalizes it, so the candidate digests can match.
      const normalized = await normalizeRoleForSave(roleId, shape.value, authority ? { accessConfig: authority.config } : undefined);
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
      role = normalized.value;
      if (normalized.rowPolicyDiagnostics) {
        rowPolicyDiagnostics = normalized.rowPolicyDiagnostics;
      }
    }

    let proof: RowPolicyPreviewProofOptions | undefined;
    if (body.operation !== undefined && body.operation !== null) {
      if (typeof body.operation !== "string" || !(PREVIEW_PROOF_OPERATIONS as readonly string[]).includes(body.operation)) {
        return reply.status(400).send({
          ok: false,
          error: {
            code: "INVALID_PREVIEW_OPERATION",
            message: `operation must be one of ${PREVIEW_PROOF_OPERATIONS.join(", ")}`
          }
        });
      }
      const operation = body.operation as PreviewProofOperation;
      if ((operation === "role.delete") !== removeRole) {
        return reply.status(400).send({
          ok: false,
          error: {
            code: "INVALID_PREVIEW_OPERATION",
            message: "removeRole previews must use operation \"role.delete\"; other operations preview a Role write"
          }
        });
      }
      const copySourceRoleId = typeof body.copySourceRoleId === "string" ? body.copySourceRoleId.trim() : "";
      if (operation === "role.copy" ? !copySourceRoleId : copySourceRoleId !== "") {
        return reply.status(400).send({
          ok: false,
          error: {
            code: "INVALID_PREVIEW_OPERATION",
            message: "copySourceRoleId is required exactly for operation \"role.copy\""
          }
        });
      }
      proof = {
        operation,
        ...(copySourceRoleId ? { copySourceRoleId } : {}),
        projectId: await resolveProjectRoot(),
        ...proofActorFields(trustedActorFromRequest(request))
      };
    }

    const outcome = await previewRowPolicyDraft({
      roleId, role, removeRole, tables, proof,
      authorityBaseline: authority ? { config: parseAccessConfigText(authority.raw), version: authority.version } : undefined
    });
    return {
      ok: true,
      data: {
        /** False when at least one table could not be previewed. */
        ok: outcome.ok,
        /** Digest of the in-memory candidate the preview was computed from. */
        candidateDigest: outcome.candidateDigest,
        /** The policy version the preview was based on. */
        basePolicyVersion: outcome.basePolicyVersion,
        /**
         * The save confirmation. Present ONLY when every affected table produced
         * its final row constraints (spec §14.2.1). A failed table is reported
         * as a diagnostic and never as material a save could accept.
         */
        confirmation: outcome.confirmation,
        ...(rowPolicyDiagnostics ? { rowPolicyDiagnostics } : {}),
        tables: outcome.tables.map((table) => ({
          requested: table.requested,
          tableKey: table.tableKey,
          catalog: table.catalog,
          preview: table.preview,
          error: table.error
        }))
      }
    };
  });
}
