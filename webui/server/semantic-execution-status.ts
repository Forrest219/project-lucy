/**
 * REQ-0149 D2 — read-only diagnostic view of the semantic execution gate.
 *
 * The gate file only stores `{releaseId, armedAt}`. Every other field is
 * derived from the release record, the reload state and the on-disk digest; the
 * API must never pretend a field exists in the gate file when it does not.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "yaml";
import { readReloadState } from "./admin/mcp-runtime-reload.js";
import { readKtxYamlDigest } from "./mcp-runtime-state.js";
import { readSemanticAssetRelease } from "./semantic-assets.js";
import { readStaleFileStrict } from "./semantic-execution-settle.js";
import { findManifestOverlayField } from "./semantic-manifest-guard.js";

export type SemanticExecutionReasonCode =
  | "manifest_measure_unsupported"
  | "reload_unverified"
  | "ktx_config_digest_lag"
  | "retry_failed"
  | "stale_clear_failed"
  | "stale_store_unreadable"
  | "unknown";

export type SemanticExecutionStatusItem = {
  sourceKey: string;
  sourceName: string;
  connection: string;
  releaseId: string;
  markedAt: string;
  reasonCode: SemanticExecutionReasonCode;
  manifestViolation: boolean;
  expectedDigest: string | null;
  ktxActualDigest: string | null;
  ktxVerifiedAt: string | null;
  lastRetryAt: string | null;
  lastRetryError: string | null;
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

function splitSourceKey(sourceKey: string): { connection: string; sourceName: string } {
  const separator = sourceKey.indexOf("/");
  if (separator <= 0) return { connection: "", sourceName: sourceKey };
  return { connection: sourceKey.slice(0, separator), sourceName: sourceKey.slice(separator + 1) };
}

export async function checkManifestHasOverlayFields(
  projectRoot: string,
  connection: string,
  sourceName: string
): Promise<boolean> {
  if (!connection) return false;
  const schemaDir = path.resolve(projectRoot, "semantic-layer", connection, "_schema");
  let files: string[];
  try {
    files = await readdir(schemaDir);
  } catch {
    return false;
  }
  for (const file of files) {
    if (!file.endsWith(".yaml") && !file.endsWith(".yml")) continue;
    try {
      const parsed = parse(await readFile(path.join(schemaDir, file), "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const tables = parsed.tables;
      const source = tables && typeof tables === "object" && !Array.isArray(tables)
        ? tables[sourceName]
        : undefined;
      // The shared checker returns the first violation. Scope its table scan
      // to this source while preserving root-level fields that apply to all
      // sources, so another invalid table cannot hide this source's violation.
      if (findManifestOverlayField({ ...parsed, tables: { [sourceName]: source } })) return true;
    } catch {
      // A broken manifest is not evidence of a manifest measure; the publish
      // path will surface the parse error separately.
    }
  }
  return false;
}

export async function getSemanticExecutionStatus(
  projectRoot: string
): Promise<SemanticExecutionStatus> {
  const stale = await readStaleFileStrict(projectRoot);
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

  const items: SemanticExecutionStatusItem[] = [];
  for (const [sourceKey, source] of Object.entries(stale.sources)) {
    const { connection, sourceName } = splitSourceKey(sourceKey);
    const release = await readSemanticAssetRelease(projectRoot, source.releaseId).catch(() => null);
    const execution = release?.semanticExecution;
    const manifestViolation = await checkManifestHasOverlayFields(projectRoot, connection, sourceName);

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
      expectedDigest: diskDigest || null,
      ktxActualDigest: actualDigest,
      ktxVerifiedAt: verifiedAt,
      lastRetryAt: execution?.lastAttemptAt ?? null,
      lastRetryError: execution?.detail ?? null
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
