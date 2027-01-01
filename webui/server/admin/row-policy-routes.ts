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
import { Readable } from "node:stream";
import { ROLE_ID_RE, type YamlAccessConfig } from "./access-config.js";
import { normalizeRoleForSave, validateRoleShape, type RowPolicySaveDiagnostics } from "./roles.js";
import {
  createRowPolicyPreviewWindow,
  previewRowPolicyDraft,
  RowPolicyPreviewAbortedError,
  type RowPolicyPreviewOutcome,
  type RowPolicyPreviewProofOptions,
  type RowPolicyPreviewTableOutcome
} from "../proxy/row-policy-preview.js";
import {
  PREVIEW_PROOF_OPERATIONS,
  proofActorFields,
  type PreviewProofOperation
} from "./row-policy-confirmation.js";
import { parseAccessConfigTextAsync } from "../proxy/identity.js";
import { resolveProjectRoot } from "../project.js";
import { trustedActorFromRequest } from "../security/request-actor.js";

interface PreviewTableInput {
  connection?: unknown;
  schema?: unknown;
  name?: unknown;
}

function rowPolicyRejectReason(message: string): string | null {
  const match = message.match(/\b(row_policy_[a-z0-9_]+)\b/);
  return match ? match[1]! : null;
}

function previewOutcomeForRowPolicyReject(
  tables: Array<{ connection: string; schema: string; name: string }>,
  confirmationOnly: boolean,
  code: string,
  message: string
): RowPolicyPreviewOutcome {
  const reason = rowPolicyRejectReason(message) ?? code;
  const error = { code, message, reason };
  const tableOutcomes: RowPolicyPreviewTableOutcome[] = confirmationOnly
    ? []
    : tables.map((table) => ({
        tableKey: { connectionId: table.connection, schema: table.schema, sourceName: table.name },
        requested: table,
        catalog: { status: "loaded", catalogLoaded: true },
        error
      }));
  const first = tables[0] ?? { connection: "", schema: "", name: "" };
  return {
    ok: false,
    candidateDigest: "",
    basePolicyVersion: "",
    ...(confirmationOnly
      ? { failure: { table: first, error } }
      : {}),
    disabledSkippedCount: 0,
    disabledSkippedAgents: [],
    tables: tableOutcomes
  };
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

/**
 * REQ-0172 Day-0 — incremental payload assembly for the preview response.
 *
 * Yields the SAME JSON bytes the historical `return { ok: true, data: {...} }`
 * produced (same `JSON.stringify` per part, same property order, same omission
 * of `undefined` fields), but one table at a time, so a wide impact surface
 * (thousands of tables × reachable Agents) never requires a single in-memory
 * response string dwarfing the retained working set. Exported for the
 * byte-equality regression test — the contract here is the byte stream.
 */
export async function* serializeRowPolicyPreviewSuccessBody(
  outcome: RowPolicyPreviewOutcome,
  rowPolicyDiagnostics?: RowPolicySaveDiagnostics,
  clientGone?: () => boolean
): AsyncGenerator<string> {
  const headJson = JSON.stringify({
    ok: true,
    data: {
      /** False when at least one table could not be previewed. */
      ok: outcome.ok,
      /** Digest of the in-memory candidate the preview was computed from. */
      candidateDigest: outcome.candidateDigest,
      /** The policy version the preview was based on; a changed baseline needs a fresh preview. */
      basePolicyVersion: outcome.basePolicyVersion,
      /**
       * The save confirmation. Present ONLY when every affected table produced
       * its final row constraints (spec §14.2.1). A failed table is reported
       * as a diagnostic and never as material a save could accept.
       */
      confirmation: outcome.confirmation,
      /**
       * Confirmation-only mode: the first confirming-rejecting table — the
       * same snapshot the strict recompute reports. Absent in display mode /
       * fully successful previews.
       */
      ...(outcome.failure ? { failure: outcome.failure } : {}),
      ...(rowPolicyDiagnostics ? { rowPolicyDiagnostics } : {}),
      disabledSkippedCount: outcome.disabledSkippedCount,
      disabledSkippedAgents: outcome.disabledSkippedAgents
    }
  });
  // Strip the closing `}}` of {"ok":true,"data":{...}} so the tables array can
  // be appended INSIDE `data`, then close array + data + envelope.
  yield headJson.slice(0, -2);
  yield ',"tables":[';
  for (let index = 0; index < outcome.tables.length; index += 1) {
    if (clientGone?.()) return;
    const table = outcome.tables[index]!;
    if (index > 0) yield ",";
    yield JSON.stringify({
      requested: table.requested,
      tableKey: table.tableKey,
      catalog: table.catalog,
      preview: table.preview,
      error: table.error
    });
  }
  yield "]}}";
}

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
      /**
       * Confirmation-only mode (opt-in): the SAME complete preview runs, but
       * the per-table display outcomes are not retained server-side and the
       * response carries `tables: []` (plus a first-rejection `failure`
       * summary when the preview does not fully succeed). Only consumers that
       * need nothing but `ok` / `confirmation` (the Role detail page) set
       * this; the default stays the historical full JSON.
       */
      confirmationOnly?: unknown;
      /**
       * Display scope. When true, catalog and traverse only `tables` and do
       * not mint a confirmation. Ignored when `confirmationOnly` is set.
       */
      requestedOnly?: unknown;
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
    const confirmationOnly = body.confirmationOnly === true;
    const requestedOnly = body.requestedOnly === true;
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
    // REQ-0172 W2a follow-up — ONE request-scoped preview window per validated
    // preview HTTP request. Historically the session opened a SECOND window, so
    // the normalization compile below and the session's candidate compile ran
    // in two successive windows (the same candidate compiled twice, the first
    // window's reads and allocation thrown away). Sharing THIS window's
    // roleCompileMemo with the normalization and the window itself with the
    // preview makes them one phase. Pure allocation with no I/O: every
    // validation / rejection order below stays exactly as before. The window is
    // request-local — never shared across requests, write phases or actor
    // identities — and dropped when the request ends.
    const previewWindow = createRowPolicyPreviewWindow();
    let clientGone = false;
    let outcome: RowPolicyPreviewOutcome;
    try {
      if (!removeRole && body.role !== undefined && body.role !== null) {
        const shape = validateRoleShape(body.role, {
          denyTools: authority?.config?.defaults?.deny_tools
        });
        if (!shape.ok) {
          if (rowPolicyRejectReason(shape.reason)) {
            outcome = previewOutcomeForRowPolicyReject(tables, confirmationOnly, "INVALID_ROLE", shape.reason);
            reply.type("application/json; charset=utf-8");
            return reply.send(Readable.from(serializeRowPolicyPreviewSuccessBody(outcome, undefined, () => clientGone), { objectMode: false }));
          }
          return reply.status(400).send({
            ok: false,
            error: { code: "INVALID_ROLE", message: shape.reason }
          });
        }
        // Spec §14.2.1 — the preview and the save must build the SAME candidate.
        // The draft is therefore normalized exactly the way the write path
        // normalizes it, so the candidate digests can match.
        const normalized = await normalizeRoleForSave(roleId, shape.value, authority ? { accessConfig: authority.config } : undefined, previewWindow.roleCompileMemo);
        if (!normalized.ok) {
          // REQ-0273 E4: a SQL / v2 reject is a preview diagnostic, not a catalog
          // outage. Save still fail-closes with 400; the editor must see the
          // stable `row_policy_*` reason on the table card.
          if (rowPolicyRejectReason(normalized.message)) {
            outcome = previewOutcomeForRowPolicyReject(tables, confirmationOnly, normalized.code, normalized.message);
            reply.type("application/json; charset=utf-8");
            return reply.send(Readable.from(serializeRowPolicyPreviewSuccessBody(outcome, undefined, () => clientGone), { objectMode: false }));
          }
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

      // REQ-0172 Day-0 — the preview is read-only and the impact surface can be
      // large (thousands of tables × hundreds of Agents). Two cooperating
      // protections keep ONE legitimate editor preview inside the control-plane
      // process budget:
      // 1) a cooperative abort probe so a superseded / disconnected request stops
      //    fanning out instead of finishing a result nobody will read;
      reply.raw.on("close", () => {
        if (!reply.raw.writableEnded) clientGone = true;
      });
      try {
        outcome = await previewRowPolicyDraft({
          roleId, role, removeRole, tables, proof,
          confirmationOnly,
          requestedOnly,
          authorityBaseline: authority ? { config: await parseAccessConfigTextAsync(authority.raw), version: authority.version } : undefined,
          window: previewWindow,
          clientGone: () => clientGone
        });
      } catch (error) {
        // The requesting client is gone: nothing to deliver and nowhere to
        // deliver it to. No write, no intent — just release the phase.
        if (error instanceof RowPolicyPreviewAbortedError || clientGone) return reply;
        throw error;
      }
    } finally {
      // REQ-0172 H-01 — release all phase-owned parsed manifests and field Sets
      // before streaming the response body (or on early exit / client abort).
      previewWindow.dispose();
    }
    // 2) incremental payload assembly: the SAME JSON bytes as
    //    `reply.send({...})` (same `JSON.stringify` per part, same property
    //    order, same omission of undefined fields), serialized per table into a
    //    backpressured stream instead of one giant in-memory string. Wide
    //    surfaces (tables × reachable Agents) no longer require the response
    //    buffer to dwarf the retained working set.
    reply.type("application/json; charset=utf-8");
    return reply.send(Readable.from(serializeRowPolicyPreviewSuccessBody(outcome, rowPolicyDiagnostics, () => clientGone), { objectMode: false }));
  });
}
