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
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import { ROLE_ID_RE, readAccessYamlVersion, type YamlAccessConfig } from "./access-config.js";
import { normalizeRoleForSave, validateRoleShape, type RowPolicySaveDiagnostics } from "./roles.js";
import {
  createRowPolicyPreviewWindow,
  previewRowPolicyDraft,
  resolveAuthorityProofForPreviewMint,
  roleObjectVersionForProof,
  RowPolicyPreviewAbortedError,
  type RowPolicyPreviewOutcome,
  type RowPolicyPreviewProofOptions
} from "../proxy/row-policy-preview.js";
import {
  PREVIEW_PROOF_OPERATIONS,
  proofActorFields,
  sharedPreviewProofLifecycle,
  type PreviewProofObjectRef,
  type PreviewProofOperation,
  type RowPolicyPreviewConfirmation
} from "./row-policy-confirmation.js";
import { computeCandidateDigest, sha256Hex } from "../config-digest.js";
import { getAccessConfig, parseAccessConfigText, resolveAccessConfigPath, type AccessConfig } from "../proxy/identity.js";
import {
  interactiveSingleFlight,
  replyInteractiveHeavyFailure,
  startRequestBudget
} from "../runtime/interactive-heavy.js";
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
export type RowPolicyAuthorityLookup = (() => Promise<{
  config: YamlAccessConfig;
  raw: string;
  version: string;
} | null>) & {
  /**
   * REQ-0213 — optional lightweight authority version probe (no document
   * rebuild / parse). Lets the route key and admit a request BEFORE the heavy
   * `readAuthority()` runs. `null` = authority unavailable.
   */
  peekVersion?: () => Promise<string | null>;
};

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
      ...(rowPolicyDiagnostics ? { rowPolicyDiagnostics } : {})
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

/** REQ-0213 SC-04 — what ONE shared preview computation hands every subscriber. */
type SharedPreviewResult =
  | { kind: "reject"; status: number; body: unknown }
  | {
      kind: "ok";
      outcome: RowPolicyPreviewOutcome;
      rowPolicyDiagnostics?: RowPolicySaveDiagnostics;
      /** Present only when the request asked for a proof and a baseline was bound. */
      proofBaseline?: AccessConfig;
    };

/**
 * REQ-0213 SC-04 — mint the previewProof for ONE subscriber of a shared
 * computation. Same binding rules as the mint inside `previewRowPolicyDraft`
 * (object-existence per operation, degrade to a proof-less confirmation on any
 * failure), but executed per request so the proof is signed for THIS actor.
 */
async function mintSubscriberPreviewProof(
  confirmation: RowPolicyPreviewConfirmation,
  roleId: string,
  baseline: AccessConfig,
  proof: RowPolicyPreviewProofOptions
): Promise<RowPolicyPreviewConfirmation> {
  const targetVersion = roleObjectVersionForProof(baseline, roleId) ?? null;
  const source: PreviewProofObjectRef | null =
    proof.operation === "role.copy" && typeof proof.copySourceRoleId === "string" && proof.copySourceRoleId
      ? (() => {
          const version = roleObjectVersionForProof(baseline, proof.copySourceRoleId!);
          return version ? { roleId: proof.copySourceRoleId!, version } : null;
        })()
      : null;
  const binds =
    proof.operation === "role.create"
      ? targetVersion === null
      : proof.operation === "role.copy"
        ? targetVersion === null && source !== null
        : targetVersion !== null;
  if (!binds) return confirmation;
  try {
    const authorityProof = await resolveAuthorityProofForPreviewMint(proof);
    const issue = sharedPreviewProofLifecycle.mint({
      projectId: proof.projectId,
      actorAccountId: proof.actorAccountId,
      actorIdentityId: proof.actorIdentityId,
      operation: proof.operation,
      target: { roleId, version: targetVersion },
      source,
      candidateDigest: confirmation.candidateDigest,
      baseAccessVersion: confirmation.baseAccessVersion,
      basePolicyVersion: confirmation.basePolicyVersion,
      compileInputsDigest: confirmation.compileInputsDigest,
      impactDigest: confirmation.impactDigest,
      affectedTables: confirmation.affectedTables,
      affectedAgentIds: confirmation.affectedAgentIds,
      authorityProof
    });
    return { ...confirmation, previewProof: issue.previewProof };
  } catch {
    // Degrade: the save takes the legacy strict recompute path.
    return confirmation;
  }
}

/**
 * REQ-0213 — legacy (no `readAuthority`) baseline captured ONCE when the flight
 * key is built: a content-hash key (no YAML parse) plus the text it came from,
 * so the shared computation parses the very snapshot the key names.
 */
interface LegacyBaselineCapture {
  /** Flight-key component: content hash + CAS version. */
  keyVersion: string;
  /** The access version the preview confirmation binds (save-side CAS). */
  casVersion: string;
  parse: () => AccessConfig;
}

async function captureLegacyBaseline(): Promise<LegacyBaselineCapture> {
  const raw = await readFile(await resolveAccessConfigPath(), "utf8").catch(() => undefined);
  if (raw !== undefined) {
    const digest = sha256Hex(raw);
    const casVersion = await readAccessYamlVersion(await resolveProjectRoot())
      .then((current) => current.version)
      .catch(() => `sha-${digest.slice(0, 16)}`);
    return { keyVersion: `${digest}:${casVersion}`, casVersion, parse: () => parseAccessConfigText(raw) };
  }
  // No file (in-memory profile): bind the cached object by digest.
  const config = await getAccessConfig();
  const digest = `mem-${computeCandidateDigest(config)}`;
  return { keyVersion: digest, casVersion: digest, parse: () => config };
}

/** Rejects with `signal.reason` as soon as the budget / client-gone chain aborts. */
function raceBudget<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void promise.catch(() => undefined);
    return Promise.reject(signal.reason);
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { signal.removeEventListener("abort", onAbort); reject(error); }
    );
  });
}

export type RowPolicyRoutesOptions = Readonly<{
  /** REQ-0213 SC-02 — request budget override (tests only; default 25 s). */
  requestBudgetMs?: number;
}>;

export function registerRowPolicyRoutes(
  app: FastifyInstance,
  readAuthority?: RowPolicyAuthorityLookup,
  options?: RowPolicyRoutesOptions
): void {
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

    // REQ-0213 SC-02/03/04 — everything from the authority read to the preview
    // walk is ONE shared computation per key (operator, Role, draft digest,
    // mode, table set, baseline version), run only after the interactive-lane
    // permit. Identity-bound output (the previewProof) is minted per subscriber
    // below, never shared. The budget / client-gone chain starts first so even
    // the key probes below sit inside the request deadline.
    const actor = trustedActorFromRequest(request);
    const requestId = String(request.id);
    const budget = startRequestBudget(options?.requestBudgetMs);
    let clientGone = false;
    // REQ-0172 Day-0 — the preview is read-only and the impact surface can be
    // large (thousands of tables × hundreds of Agents). Two cooperating
    // protections keep ONE legitimate editor preview inside the control-plane
    // process budget:
    // 1) a cooperative abort probe so a superseded / disconnected request — or
    //    one past its request budget (REQ-0213) — stops fanning out instead of
    //    finishing a result nobody will read. Client-gone and deadline share
    //    ONE AbortSignal chain;
    reply.raw.on("close", () => {
      if (!reply.raw.writableEnded) {
        clientGone = true;
        budget.abortClientGone();
      }
    });
    const authorityUnavailable = () => reply.status(503).send({
      ok: false, error: { code: "ACCESS_AUTHORITY_UNAVAILABLE", message: "访问配置暂不可用，请稍后重试。" }
    });

    // Lightweight baseline identity for the flight key (never the heavy read).
    // Assigned inside the budgeted try below; read lazily by the computation.
    let baselineVersion: string | null = null;
    let legacyBaseline: LegacyBaselineCapture | undefined;

    const computeSharedPreview = async (flightSignal: AbortSignal): Promise<SharedPreviewResult> => {
      // The ONE heavy authority read, after the lane permit and cooperative on
      // both sides (a rejected / aborted request never pays for it).
      if (flightSignal.aborted) throw flightSignal.reason;
      const authority = readAuthority ? await readAuthority().catch(() => null) : null;
      if (flightSignal.aborted) throw flightSignal.reason;
      if (readAuthority && !authority) {
        return {
          kind: "reject",
          status: 503,
          body: { ok: false, error: { code: "ACCESS_AUTHORITY_UNAVAILABLE", message: "访问配置暂不可用，请稍后重试。" } }
        };
      }
      // Legacy profile: parse the access text captured when the key was built,
      // so key, normalization and preview all see the SAME snapshot.
      const legacy = authority || !legacyBaseline
        ? undefined
        : { config: legacyBaseline.parse(), version: legacyBaseline.casVersion };
      let role: unknown;
      // REQ-0172 SC-02 — 内联谓词计数诊断随预览成功响应返回（可选项，无内联
      // 谓词或删除候选时不出现）；计数只覆盖目标角色内联序列化，不含谓词值。
      let rowPolicyDiagnostics: RowPolicySaveDiagnostics | undefined;
      // REQ-0172 W2a follow-up — ONE request-scoped preview window per shared
      // computation. Sharing THIS window's roleCompileMemo with the
      // normalization and the window itself with the preview makes them one
      // phase. Pure allocation with no I/O. The window is flight-local — never
      // shared across keys, write phases or actor identities — and disposed
      // when the computation ends.
      const previewWindow = createRowPolicyPreviewWindow();
      try {
        if (!removeRole && body.role !== undefined && body.role !== null) {
          const shape = validateRoleShape(body.role);
          if (!shape.ok) {
            return { kind: "reject", status: 400, body: { ok: false, error: { code: "INVALID_ROLE", message: shape.reason } } };
          }
          // Spec §14.2.1 — the preview and the save must build the SAME candidate.
          // The draft is therefore normalized exactly the way the write path
          // normalizes it, so the candidate digests can match.
          const normalized = await normalizeRoleForSave(roleId, shape.value, authority ? { accessConfig: authority.config } : legacy ? { accessConfig: legacy.config as unknown as YamlAccessConfig } : undefined, previewWindow.roleCompileMemo);
          if (!normalized.ok) {
            return {
              kind: "reject",
              status: normalized.status,
              body: {
                ok: false,
                error: {
                  code: normalized.code,
                  message: normalized.message,
                  ...(normalized.detail ? { detail: normalized.detail } : {})
                }
              }
            };
          }
          role = normalized.value;
          if (normalized.rowPolicyDiagnostics) {
            rowPolicyDiagnostics = normalized.rowPolicyDiagnostics;
          }
        }

        let wantsProof = false;
        if (body.operation !== undefined && body.operation !== null) {
          const invalidOperation = (message: string): SharedPreviewResult => ({
            kind: "reject",
            status: 400,
            body: { ok: false, error: { code: "INVALID_PREVIEW_OPERATION", message } }
          });
          if (typeof body.operation !== "string" || !(PREVIEW_PROOF_OPERATIONS as readonly string[]).includes(body.operation)) {
            return invalidOperation(`operation must be one of ${PREVIEW_PROOF_OPERATIONS.join(", ")}`);
          }
          const operation = body.operation as PreviewProofOperation;
          if ((operation === "role.delete") !== removeRole) {
            return invalidOperation("removeRole previews must use operation \"role.delete\"; other operations preview a Role write");
          }
          const copySourceRoleId = typeof body.copySourceRoleId === "string" ? body.copySourceRoleId.trim() : "";
          if (operation === "role.copy" ? !copySourceRoleId : copySourceRoleId !== "") {
            return invalidOperation("copySourceRoleId is required exactly for operation \"role.copy\"");
          }
          wantsProof = true;
        }

        // The computation never mints: previewRowPolicyDraft runs WITHOUT a
        // proof and each subscriber mints its own below. A proof needs the
        // baseline config the preview ran against.
        const baseline: { config: AccessConfig; version: string } | undefined = authority
          ? { config: parseAccessConfigText(authority.raw), version: authority.version }
          : legacy;
        const outcome = await previewRowPolicyDraft({
          roleId, role, removeRole, tables,
          confirmationOnly,
          requestedOnly,
          authorityBaseline: baseline,
          window: previewWindow,
          clientGone: () => flightSignal.aborted
        });
        return {
          kind: "ok",
          outcome,
          ...(rowPolicyDiagnostics ? { rowPolicyDiagnostics } : {}),
          ...(wantsProof && baseline ? { proofBaseline: baseline.config } : {})
        };
      } finally {
        // REQ-0172 H-01 — release all phase-owned parsed manifests and field Sets
        // before streaming the response body (or on early exit / abort).
        previewWindow.dispose();
      }
    };

    let shared: SharedPreviewResult;
    try {
      // Key probes race the request budget too (SC-02): a stuck probe answers
      // 408 on time instead of hanging until the gateway gives up.
      if (readAuthority?.peekVersion) {
        baselineVersion = await raceBudget(readAuthority.peekVersion().catch(() => null), budget.signal);
        if (baselineVersion === null) return authorityUnavailable();
      } else if (!readAuthority) {
        legacyBaseline = await raceBudget(captureLegacyBaseline().catch(() => undefined), budget.signal);
        baselineVersion = legacyBaseline?.keyVersion ?? null;
      }
      const flightKey = `row-policy-preview:${computeCandidateDigest({
        actor: proofActorFields(actor),
        roleId,
        role: body.role ?? null,
        removeRole,
        operation: body.operation ?? null,
        copySourceRoleId: body.copySourceRoleId ?? null,
        confirmationOnly,
        requestedOnly,
        tables,
        baselineVersion
      })}`;
      shared = await interactiveSingleFlight.run(flightKey, budget.signal, (flightSignal) =>
        computeSharedPreview(flightSignal)
      );
    } catch (error) {
      const mapped = replyInteractiveHeavyFailure(reply, requestId, error);
      if (mapped) return mapped;
      // The requesting client is gone: nothing to deliver and nowhere to
      // deliver it to. No write, no intent — just release the phase.
      if (error instanceof RowPolicyPreviewAbortedError || clientGone) return reply;
      throw error;
    } finally {
      // Every exit from the budgeted span (early 503, 408, 429, success) clears the timer.
      budget.dispose();
    }
    if (shared.kind === "reject") return reply.status(shared.status).send(shared.body);

    let outcome = shared.outcome;
    const rowPolicyDiagnostics = shared.rowPolicyDiagnostics;
    if (shared.proofBaseline && outcome.confirmation) {
      const proof: RowPolicyPreviewProofOptions = {
        operation: body.operation as PreviewProofOperation,
        ...(typeof body.copySourceRoleId === "string" && body.copySourceRoleId.trim()
          ? { copySourceRoleId: body.copySourceRoleId.trim() }
          : {}),
        projectId: await resolveProjectRoot(),
        ...proofActorFields(actor)
      };
      outcome = {
        ...outcome,
        confirmation: await mintSubscriberPreviewProof(outcome.confirmation, roleId, shared.proofBaseline, proof)
      };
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
