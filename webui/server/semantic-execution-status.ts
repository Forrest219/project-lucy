import { managedExecution } from "./semantic-execution-root.js";
/**
 * REQ-0149 D2 + REQ-0292 — read-only diagnostic view of the semantic execution gate.
 *
 * Every derived field is labelled with its source: the gate file now records
 * the waiting semantic digest / generation (REQ-0292) while everything else is
 * derived from the release record, the reload state and the on-disk digest.
 * `expectedDigest` / `runtimeDigest` are `ktx.yaml` byte digests and do NOT
 * cover `semantic-layer/**`; `waitingDigest` is a semantic definitions digest.
 * The API must never pretend a field exists in the gate file when it does not.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { readReloadState } from "./admin/mcp-runtime-reload.js";
import { readKtxYamlDigest } from "./mcp-runtime-state.js";
import { readSemanticAssetRelease } from "./semantic-assets.js";
import { readStaleFileStrict } from "./semantic-execution-settle.js";
import {
  findManifestOverlayField,
  type ManifestOverlayViolation
} from "./semantic-manifest-guard.js";

export type SemanticExecutionReasonCode =
  | "manifest_measure_unsupported"
  | "reload_unverified"
  | "ktx_config_digest_lag"
  | "retry_failed"
  | "stale_clear_failed"
  | "stale_store_unreadable"
  | "unknown";

export type SemanticSuggestedAction =
  | "migrate_manifest_to_overlay"
  | "run_publish_or_reindex"
  | "run_reload"
  | "retry_semantic_execution"
  | "inspect_integrity_error"
  | "force_clear_with_reason"
  | "none";

export type SemanticDigestScope = {
  waitingDigest: "semantic_definitions_sha256";
  runtimeDigest: "ktx_yaml_sha256";
  expectedDigest: "ktx_yaml_sha256";
};

export type SemanticExecutionReleaseContext = {
  releaseId: string;
  semanticExecutionStatus: string | null;
  reloadRequestId: string | null;
  windowStartedAt: string | null;
  windowFinishedAt: string | null;
  lastRetryAt: string | null;
  lastRetryError: string | null;
};

export type SemanticExecutionReloadState = {
  activation: string | null;
  state: string | null;
  requestId: string | null;
  finishedAt: string | null;
};

export type SemanticExecutionStatusItem = {
  sourceKey: string;
  sourceName: string;
  connection: string;
  releaseId: string;
  markedAt: string;
  reasonCode: SemanticExecutionReasonCode;
  manifestViolation: boolean;
  /** REQ-0292 — first manifest violation (table/key only, never a path). */
  manifestViolationDetail: ManifestOverlayViolation | null;
  expectedDigest: string | null;
  ktxActualDigest: string | null;
  ktxVerifiedAt: string | null;
  lastRetryAt: string | null;
  lastRetryError: string | null;
  /** REQ-0292 — semantic digest the gated source is waiting for (null for legacy entries). */
  waitingDigest: string | null;
  /** REQ-0292 — generation id the gated source is waiting for (null for legacy entries). */
  waitingGeneration: string | null;
  /** REQ-0292 — verified `ktx.yaml` digest of the execution layer; null when not verified. */
  runtimeDigest: string | null;
  digestScope: SemanticDigestScope;
  releaseContext: SemanticExecutionReleaseContext;
  reloadState: SemanticExecutionReloadState;
  blockedCause: { reasonCode: SemanticExecutionReasonCode; message: string };
  suggestedAction: SemanticSuggestedAction;
};

export type SemanticExecutionStatus = {
  summary: {
    staleCount: number | null;
    degraded: boolean;
    reason?: SemanticExecutionReasonCode;
    usingLastKnownSnapshot?: boolean;
  };
  staleSources: SemanticExecutionStatusItem[];
};

const DIGEST_SCOPE: SemanticDigestScope = Object.freeze({
  waitingDigest: "semantic_definitions_sha256",
  runtimeDigest: "ktx_yaml_sha256",
  expectedDigest: "ktx_yaml_sha256"
});

const BLOCKED_CAUSE_MESSAGE: Record<SemanticExecutionReasonCode, string> = {
  manifest_measure_unsupported:
    "Schema Manifest 中发现业务语义字段（measures/segments/grain）；业务语义必须写在独立 semantic-layer/<connection>/<source>.yaml 覆盖文件中。",
  reload_unverified: "执行层重载状态未通过核验（verification.state 不是 verified）。",
  ktx_config_digest_lag: "磁盘 ktx.yaml 摘要与执行层已核验摘要不一致。",
  retry_failed: "对应 release 的最近一次语义执行装载失败，详情见 lastRetryError。",
  stale_clear_failed: "对应 release 已确认装载，但门禁记录仍然存在。",
  stale_store_unreadable: "门禁文件不可读或结构非法，已按失败关闭处理。",
  unknown: "原因未归类：请检查门禁记录与对应 release 是否完整。"
};

function suggestedActionFor(reasonCode: SemanticExecutionReasonCode): SemanticSuggestedAction {
  switch (reasonCode) {
    case "manifest_measure_unsupported":
      return "migrate_manifest_to_overlay";
    case "reload_unverified":
    case "ktx_config_digest_lag":
      return "run_reload";
    case "retry_failed":
    case "stale_clear_failed":
      return "retry_semantic_execution";
    case "stale_store_unreadable":
    case "unknown":
    default:
      return "inspect_integrity_error";
  }
}

function splitSourceKey(sourceKey: string): { connection: string; sourceName: string } {
  const separator = sourceKey.indexOf("/");
  if (separator <= 0) return { connection: "", sourceName: sourceKey };
  return { connection: sourceKey.slice(0, separator), sourceName: sourceKey.slice(separator + 1) };
}

/**
 * REQ-0292 — first Manifest overlay-field violation for this source, with the
 * hit table/key (no path). Scoped to this source while preserving root-level
 * fields that apply to all sources.
 */
export async function findManifestOverlayViolation(
  projectRoot: string,
  connection: string,
  sourceName: string
): Promise<ManifestOverlayViolation | null> {
  if (!connection) return null;
  const schemaDir = path.resolve(projectRoot, "semantic-layer", connection, "_schema");
  let files: string[];
  try {
    files = await readdir(schemaDir);
  } catch {
    return null;
  }
  for (const file of files) {
    if (!file.endsWith(".yaml") && !file.endsWith(".yml")) continue;
    try {
      const parsed = parse(await readFile(path.join(schemaDir, file), "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const tables = (parsed as Record<string, unknown>).tables;
      const source = tables && typeof tables === "object" && !Array.isArray(tables)
        ? (tables as Record<string, unknown>)[sourceName]
        : undefined;
      const violation = findManifestOverlayField({
        ...(parsed as Record<string, unknown>),
        tables: { [sourceName]: source }
      });
      if (violation) return violation;
    } catch {
      // A broken manifest is not evidence of a manifest measure; the publish
      // path will surface the parse error separately.
    }
  }
  return null;
}

export async function checkManifestHasOverlayFields(
  projectRoot: string,
  connection: string,
  sourceName: string
): Promise<boolean> {
  return (await findManifestOverlayViolation(projectRoot, connection, sourceName)) !== null;
}

export async function getSemanticExecutionStatus(
  projectRoot: string
): Promise<SemanticExecutionStatus> {
  const stale = managedExecution()
    ? await (await import("./semantic-execution-recover.js")).recoveryObligations(projectRoot)
    : await readStaleFileStrict(projectRoot);
  if (stale.unreadable) {
    return {
      summary: {
        staleCount: null,
        degraded: true,
        reason: "stale_store_unreadable",
        usingLastKnownSnapshot: stale.hasLastKnownSnapshot
      },
      staleSources: []
    };
  }

  const [ktxState, diskDigest] = await Promise.all([
    readReloadState(projectRoot).catch(() => null),
    readKtxYamlDigest(projectRoot).catch(() => "")
  ]);
  const verified = ktxState?.verification.state === "verified";
  const actualDigest = verified ? (ktxState?.verification.digest ?? null) : null;
  const verifiedAt = verified ? (ktxState?.verification.checkedAt ?? null) : null;
  const reloadState: SemanticExecutionReloadState = {
    activation: ktxState?.activation ?? null,
    state: ktxState?.reload.state ?? null,
    requestId: ktxState?.reload.requestId ?? null,
    finishedAt: ktxState?.reload.finishedAt ?? null
  };

  const items: SemanticExecutionStatusItem[] = [];
  for (const [sourceKey, source] of Object.entries(stale.sources)) {
    const { connection, sourceName } = splitSourceKey(sourceKey);
    const release = await readSemanticAssetRelease(projectRoot, source.releaseId).catch(() => null);
    const execution = release?.semanticExecution;
    const manifestViolationDetail = await findManifestOverlayViolation(
      projectRoot,
      connection,
      sourceName
    );
    const manifestViolation = manifestViolationDetail !== null;

    let reasonCode: SemanticExecutionReasonCode;
    if (manifestViolation) reasonCode = "manifest_measure_unsupported";
    else if (!verified) reasonCode = "reload_unverified";
    else if (diskDigest && actualDigest !== diskDigest) reasonCode = "ktx_config_digest_lag";
    else if (release?.semanticExecutionStatus === "failed" && execution?.detail) reasonCode = "retry_failed";
    else if (release?.semanticExecutionStatus === "confirmed") reasonCode = "stale_clear_failed";
    else reasonCode = "unknown";

    items.push({
      sourceKey,
      sourceName,
      connection,
      releaseId: source.releaseId,
      markedAt: source.armedAt,
      reasonCode,
      manifestViolation,
      manifestViolationDetail,
      expectedDigest: diskDigest || null,
      ktxActualDigest: actualDigest,
      ktxVerifiedAt: verifiedAt,
      lastRetryAt: execution?.lastAttemptAt ?? null,
      lastRetryError: execution?.detail ?? null,
      waitingDigest: source.waitingDigest ?? null,
      waitingGeneration: source.waitingGeneration ?? null,
      runtimeDigest: actualDigest,
      digestScope: DIGEST_SCOPE,
      releaseContext: {
        releaseId: source.releaseId,
        semanticExecutionStatus: release?.semanticExecutionStatus ?? null,
        reloadRequestId: execution?.reloadRequestId ?? null,
        windowStartedAt: execution?.windowStartedAt ?? null,
        windowFinishedAt: execution?.windowFinishedAt ?? null,
        lastRetryAt: execution?.lastAttemptAt ?? null,
        lastRetryError: execution?.detail ?? null
      },
      reloadState,
      blockedCause: {
        reasonCode,
        message: BLOCKED_CAUSE_MESSAGE[reasonCode]
      },
      suggestedAction: suggestedActionFor(reasonCode)
    });
  }

  return {
    summary: {
      staleCount: items.length,
      degraded: false,
      usingLastKnownSnapshot: false
    },
    staleSources: items
  };
}
