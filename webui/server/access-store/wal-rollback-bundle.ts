/**
 * REQ-0171 T10 / Spec §4 (SC-07) — SAFE OFFLINE rollback bundle tooling.
 *
 * When the authority moved to WAL SQLite, rolling a deployment back to the
 * legacy carrier must carry the CURRENT coherent state with it:
 *
 *   - the current authoritative configuration, projected back to the exact
 *     `access.yaml` bytes the legacy build can read;
 *   - ALL `revoked_tokens` rows (revocation continuity — a rolled-back
 *     deployment must still refuse every revoked Token);
 *   - the relevant TERMINAL operation receipts (`persisted=true` and
 *     `runtimeAck=true`), kept as evidence of the last confirmed history;
 *   - exact pinned digests over every byte, sealed into `manifest.json`.
 *
 * Refusals (no partial state is ever exported or installed):
 *   - `active_guards` / `unsettled_operations`: pending narrowing guards,
 *     claimed or `persisted=true, runtimeAck=false` operations and
 *     `recovery_required` rows all block the export (the rollback gate in
 *     `wal-rollback-proof.ts` — one shared implementation, one read
 *     transaction);
 *   - `stale_digest`: the head `policy_revisions` row does not match the
 *     projected document digest or the metadata commit revision;
 *   - `unsupported_receipt`: any persisted receipt cannot be safely adopted
 *     (unparseable, revision drift, non-terminal).
 *
 * Publishing stages every file privately (`O_EXCL`, `0400`) under a
 * `.staging-*` directory, re-reads and re-verifies each digest, then
 * publishes atomically with one `rename` to a content-derived name. A
 * re-publish of the identical bundle is a verified `already_published` no-op.
 *
 * Staging, never install (SC-07 hardened after review):
 *   - A live legacy instance has NO WAL files to detect, and neither their
 *     absence nor any caller path/flag proves quiescence. This module
 *     therefore NEVER writes into an existing project tree or audit carrier;
 *     it only assembles a COMPLETE, private, freshly generated staged tree
 *     (`webui/config/access.yaml` `0400`, `.ktx-ui/audit.sqlite` `0600`,
 *     `rollback-receipts.json` `0400`, `manifest.json` `0400`).
 *   - The tree is written inside a private `.staging-*` directory under the
 *     caller's stage root, every byte is re-read and verified against a
 *     staged manifest (exact SHAs, terminal-receipts sidecar included), then
 *     published with ONE atomic `rename` to the content-derived
 *     `staged-<policyRev>-<bundleSha256>` name. A rerun returns
 *     `already_staged` ONLY after re-verifying the existing tree
 *     byte-for-byte and without any writes; anything that fails verification
 *     is refused and left exactly as found (`existing_stage_unverified`).
 *   - Before ANY `staged` / `already_staged` output, the supplied bundle is
 *     revalidated against the CURRENT authoritative source snapshot: same
 *     project lineage (`sourceDigest`), same `policyRev`/`accessCommitRev`,
 *     and exact byte SHAs of config, revocations and receipts. A bundle
 *     exported before any newer policy revision or revocation, a missing or
 *     changed source, or any pending guard / unsettled operation refuses
 *     (`stale_bundle` / `source_unverified` / `source_blocked`).
 *   - The eventual activation/switch belongs to the caller and is out of
 *     scope here: it requires the caller's own verified stopped-runtime
 *     workflow (e.g. a Docker stop proven out of band) plus a fresh rerun of
 *     this staging step immediately before the swap. This helper never
 *     launches, stops or mutates any runtime.
 */

import Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import { stableJson } from "../config-digest.js";
import { isGlobal } from "../proxy/business-catalog.js";
import { computeAccessConfigDigest } from "../proxy/acl.js";
import { parseAccessConfigText } from "../proxy/identity.js";
import { stringifySafe } from "../yaml-safe.js";
import type { RevokedTokenRecord } from "./types.js";
import { readWalAccessDocument } from "./wal-document.js";
import { openPrivateAccessReader } from "./wal-location.js";
import {
  collectWalTerminalReceipts,
  inspectWalRollbackGate,
  type WalTerminalReceipt
} from "./wal-rollback-proof.js";
import type { WalConnection } from "./wal-schema.js";

const ROLLBACK_BUNDLE_FORMAT = "wal-rollback-bundle-v1";
const TOKEN_HASH_RE = /^sha256:[0-9a-f]{64}$/;
const HEX_DIGEST_RE = /^[0-9a-f]{64}$/;
const BUNDLE_FILES = ["access.yaml", "manifest.json", "receipts.json", "revoked_tokens.json"] as const;
const STAGED_BUNDLE_FORMAT = "wal-rollback-staged-v1";
/** Legacy carrier layout inside the staged tree. Slash-form keeps manifest keys and fs paths identical on supported platforms. */
const STAGED_ACCESS_YAML_REL = "webui/config/access.yaml";
const STAGED_AUDIT_DB_REL = ".ktx-ui/audit.sqlite";
const STAGED_RECEIPTS_REL = "rollback-receipts.json";

/** Exact legacy carrier DDL (see `proxy/audit.ts`). Never `IF NOT EXISTS`-mutates an existing database. */
const LEGACY_REVOKED_TOKENS_DDL = `CREATE TABLE revoked_tokens (
  token_hash TEXT PRIMARY KEY,
  revoked_at TEXT NOT NULL,
  reason     TEXT
)`;

function sha256hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sha256Buffer(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export interface WalRollbackManifest {
  format: typeof ROLLBACK_BUNDLE_FORMAT;
  policyRev: number;
  accessCommitRev: number;
  /** Migration completion lineage: the digest of the verified legacy source this authority descends from. */
  sourceDigest: string;
  /** Head `policy_revisions.access_config_digest` the projected bytes were checked against. */
  accessConfigDigest: string;
  files: {
    "access.yaml": string;
    "revoked_tokens.json": string;
    "receipts.json": string;
  };
  counts: { revokedTokens: number; receipts: number };
  /** sha256 over the canonical manifest without this field; transitively pins every bundle byte. */
  bundleSha256: string;
}

export type WalRollbackBundleState = {
  policyRev: number;
  accessCommitRev: number;
  sourceDigest: string;
  accessConfigDigest: string;
  revokedTokens: readonly RevokedTokenRecord[];
  receipts: readonly WalTerminalReceipt[];
  files: { accessYaml: string; revokedTokensJson: string; receiptsJson: string };
  manifest: WalRollbackManifest;
};

export type WalRollbackBundleReadBlockedReason =
  | "authority_unverified"
  | "active_guards"
  | "unsettled_operations"
  | "incompatible_role_scope"
  | "stale_digest"
  | "unsupported_receipt";

export type WalRollbackBundleRead =
  | { status: "blocked"; reason: WalRollbackBundleReadBlockedReason }
  | { status: "verified"; state: WalRollbackBundleState };

function canonicalSha(manifest: Omit<WalRollbackManifest, "bundleSha256">): string {
  return sha256hex(stableJson(manifest));
}

/**
 * One read transaction over the WAL authority proving the rollback safety
 * gate AND projecting the exact coherent bundle contents. Read-only against a
 * possibly-live writer: never mutates schema, files or flags.
 */
export function readWalRollbackBundleState(conn: WalConnection): WalRollbackBundleRead {
  const failure = (reason: WalRollbackBundleReadBlockedReason): WalRollbackBundleRead => ({ status: "blocked", reason });
  if (conn.role !== "data-plane-reader" || conn.db.inTransaction) return failure("authority_unverified");
  const db = conn.db;
  try {
    return db.transaction((): WalRollbackBundleRead => {
      const gate = inspectWalRollbackGate(db);
      if (gate.status === "blocked") return { status: "blocked", reason: gate.reason };
      const receipts = collectWalTerminalReceipts(db, gate.policyRev);
      if (!receipts) return failure("unsupported_receipt");
      const revision = db.prepare(`SELECT access_commit_rev AS accessCommitRev, access_config_digest AS accessConfigDigest,
        operation_id AS operationId FROM policy_revisions WHERE policy_rev = ?`).get(gate.policyRev) as
        { accessCommitRev: number; accessConfigDigest: string; operationId: string } | undefined;
      if (!revision || revision.accessCommitRev !== gate.accessCommitRev ||
          receipts.at(-1)?.operationId !== revision.operationId) {
        return failure("stale_digest");
      }
      let raw: string;
      let configDigest: string;
      try {
        raw = stringifySafe(readWalAccessDocument(db), { lineWidth: 0 });
        configDigest = computeAccessConfigDigest(parseAccessConfigText(raw));
      } catch {
        return failure("authority_unverified");
      }
      if (configDigest !== revision.accessConfigDigest) return failure("stale_digest");
      const revokedTokens = db.prepare(`SELECT token_hash AS tokenHash, revoked_at AS revokedAt, reason
        FROM revoked_tokens ORDER BY token_hash COLLATE BINARY`).all() as RevokedTokenRecord[];
      if (revokedTokens.some((token) => !TOKEN_HASH_RE.test(token.tokenHash) ||
          typeof token.revokedAt !== "string" || token.revokedAt.length === 0 ||
          (token.reason !== null && typeof token.reason !== "string"))) {
        return failure("authority_unverified");
      }
      const receiptsPayload = receipts.map(({ operationId, policyRev, receipt }) =>
        ({ operationId, policyRev, receipt: JSON.parse(receipt) as unknown }));
      const accessYaml = raw;
      const revokedTokensJson = `${stableJson(revokedTokens)}\n`;
      const receiptsJson = `${stableJson(receiptsPayload)}\n`;
      const manifestBase: Omit<WalRollbackManifest, "bundleSha256"> = {
        format: ROLLBACK_BUNDLE_FORMAT,
        policyRev: gate.policyRev,
        accessCommitRev: gate.accessCommitRev,
        sourceDigest: gate.sourceDigest,
        accessConfigDigest: revision.accessConfigDigest,
        files: {
          "access.yaml": sha256hex(accessYaml),
          "revoked_tokens.json": sha256hex(revokedTokensJson),
          "receipts.json": sha256hex(receiptsJson)
        },
        counts: { revokedTokens: revokedTokens.length, receipts: receipts.length }
      };
      const manifest: WalRollbackManifest = { ...manifestBase, bundleSha256: canonicalSha(manifestBase) };
      return {
        status: "verified",
        state: {
          policyRev: gate.policyRev,
          accessCommitRev: gate.accessCommitRev,
          sourceDigest: gate.sourceDigest,
          accessConfigDigest: revision.accessConfigDigest,
          revokedTokens,
          receipts,
          files: { accessYaml, revokedTokensJson, receiptsJson },
          manifest
        }
      };
    })();
  } catch {
    return failure("authority_unverified");
  }
}

export type VerifiedRollbackBundle = {
  manifest: WalRollbackManifest;
  accessYaml: string;
  revokedTokens: RevokedTokenRecord[];
  receipts: readonly WalTerminalReceipt[];
  contents: Record<(typeof BUNDLE_FILES)[number], string>;
};

function err(error: unknown): string {
  return (error as NodeJS.ErrnoException)?.code ?? "unknown";
}

async function readPrivateFileBytes(file: string, expectedMode: number): Promise<Buffer | null> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (!handle) return null;
  try {
    const stats = await handle.stat();
    const uid = process.getuid?.();
    if (!stats.isFile() || stats.nlink !== 1 || (stats.mode & 0o777) !== expectedMode ||
        (uid !== undefined && stats.uid !== uid)) {
      return null;
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function readPrivateFile(file: string, expectedMode: number): Promise<string | null> {
  const bytes = await readPrivateFileBytes(file, expectedMode);
  return bytes === null ? null : bytes.toString("utf8");
}

function checkManifestShape(value: unknown): value is WalRollbackManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const manifest = value as WalRollbackManifest;
  return manifest.format === ROLLBACK_BUNDLE_FORMAT &&
    Number.isSafeInteger(manifest.policyRev) && manifest.policyRev >= 1 &&
    Number.isSafeInteger(manifest.accessCommitRev) && manifest.accessCommitRev >= 1 &&
    typeof manifest.sourceDigest === "string" && HEX_DIGEST_RE.test(manifest.sourceDigest) &&
    typeof manifest.accessConfigDigest === "string" && manifest.accessConfigDigest.length > 0 &&
    !!manifest.files && typeof manifest.files === "object" &&
    HEX_DIGEST_RE.test(manifest.files["access.yaml"]) &&
    HEX_DIGEST_RE.test(manifest.files["revoked_tokens.json"]) &&
    HEX_DIGEST_RE.test(manifest.files["receipts.json"]) &&
    !!manifest.counts && Number.isSafeInteger(manifest.counts.revokedTokens) && manifest.counts.revokedTokens >= 0 &&
    Number.isSafeInteger(manifest.counts.receipts) && manifest.counts.receipts >= 0 &&
    typeof manifest.bundleSha256 === "string" && HEX_DIGEST_RE.test(manifest.bundleSha256);
}

function adoptReceipts(value: unknown): WalTerminalReceipt[] | null {
  if (!Array.isArray(value)) return null;
  const receipts: WalTerminalReceipt[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const { operationId, policyRev, receipt } = entry as Record<string, unknown>;
    if (typeof operationId !== "string" || operationId.length === 0 ||
        !Number.isSafeInteger(policyRev) || (policyRev as number) < 1 ||
        !receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
      return null;
    }
    const contents = receipt as Record<string, unknown>;
    if (contents.operationId !== operationId || contents.policyRev !== policyRev ||
        contents.persisted !== true || contents.runtimeAck !== true) {
      return null;
    }
    receipts.push({ operationId, policyRev: policyRev as number, receipt: JSON.stringify(receipt) });
  }
  return receipts;
}

function adoptRevokedTokens(value: unknown): RevokedTokenRecord[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const tokens: RevokedTokenRecord[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const { tokenHash, revokedAt, reason } = entry as Record<string, unknown>;
    if (typeof tokenHash !== "string" || !TOKEN_HASH_RE.test(tokenHash) || seen.has(tokenHash) ||
        typeof revokedAt !== "string" || revokedAt.length === 0 ||
        (reason !== null && reason !== undefined && typeof reason !== "string")) {
      return null;
    }
    seen.add(tokenHash);
    tokens.push({ tokenHash, revokedAt, reason: (reason as string | null | undefined) ?? null });
  }
  return tokens;
}

/**
 * Re-verify a bundle directory end to end: private permissions (`0700` / every
 * file `0400`, single link, owned, no symlinks), exact file set, canonical
 * bytes, and every pinned digest including `bundleSha256`.
 */
export async function verifyWalRollbackBundle(bundleDir: string): Promise<VerifiedRollbackBundle | null> {
  const stats = await lstat(bundleDir).catch(() => null);
  const uid = process.getuid?.();
  if (!stats?.isDirectory() || (stats.mode & 0o777) !== 0o700 || (uid !== undefined && stats.uid !== uid)) return null;
  const names = (await readdir(bundleDir)).sort();
  if (names.length !== BUNDLE_FILES.length || names.some((name, index) => name !== BUNDLE_FILES[index])) return null;
  const contents = {} as Record<(typeof BUNDLE_FILES)[number], string>;
  for (const name of BUNDLE_FILES) {
    const text = await readPrivateFile(path.join(bundleDir, name), 0o400);
    if (text === null) return null;
    contents[name] = text;
  }
  let manifestRaw: unknown;
  let revokedRaw: unknown;
  let receiptsRaw: unknown;
  try {
    manifestRaw = JSON.parse(contents["manifest.json"]);
    revokedRaw = JSON.parse(contents["revoked_tokens.json"]);
    receiptsRaw = JSON.parse(contents["receipts.json"]);
  } catch {
    return null;
  }
  if (!checkManifestShape(manifestRaw)) return null;
  const manifest = manifestRaw;
  if (contents["manifest.json"] !== `${stableJson(manifest)}\n`) return null;
  if (sha256hex(contents["access.yaml"]) !== manifest.files["access.yaml"] ||
      sha256hex(contents["revoked_tokens.json"]) !== manifest.files["revoked_tokens.json"] ||
      sha256hex(contents["receipts.json"]) !== manifest.files["receipts.json"]) {
    return null;
  }
  const { bundleSha256, ...base } = manifest;
  if (canonicalSha(base) !== bundleSha256) return null;
  if (contents["revoked_tokens.json"] !== `${stableJson(revokedRaw)}\n` ||
      contents["receipts.json"] !== `${stableJson(receiptsRaw)}\n`) {
    return null;
  }
  const revokedTokens = adoptRevokedTokens(revokedRaw);
  const receipts = adoptReceipts(receiptsRaw);
  if (!revokedTokens || !receipts || revokedTokens.length !== manifest.counts.revokedTokens ||
      receipts.length !== manifest.counts.receipts) {
    return null;
  }
  const accessYaml = contents["access.yaml"];
  try {
    const config = parseAccessConfigText(accessYaml);
    if (Object.values(config.roles ?? {}).some(isGlobal)) return null;
    if (computeAccessConfigDigest(config) !== manifest.accessConfigDigest) return null;
  } catch {
    return null;
  }
  return {
    manifest,
    accessYaml,
    revokedTokens,
    receipts,
    contents: { "access.yaml": accessYaml, "manifest.json": contents["manifest.json"], "receipts.json": contents["receipts.json"], "revoked_tokens.json": contents["revoked_tokens.json"] }
  };
}

export type WalRollbackPublishOutcome =
  | { status: "published" | "already_published"; bundleDir: string; manifest: WalRollbackManifest }
  | { status: "refused"; reason: "state_not_verified" | "bundle_root_unverified" | "existing_bundle_mismatch" };

async function writePrivateReadOnlyFile(file: string, contents: string): Promise<void> {
  const handle = await open(file, "wx", 0o400);
  try {
    await handle.writeFile(contents, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  if (await readPrivateFile(file, 0o400) !== contents) throw new Error("rollback_bundle_staging_unverified");
}

/** Stage privately, re-verify against the manifest, then publish with one atomic rename. */
export async function publishWalRollbackBundle(
  bundleRoot: string,
  read: WalRollbackBundleRead
): Promise<WalRollbackPublishOutcome> {
  if (read.status !== "verified") return { status: "refused", reason: "state_not_verified" };
  const { manifest } = read.state;
  await mkdir(bundleRoot, { recursive: true, mode: 0o700 });
  const rootStats = await lstat(bundleRoot);
  const uid = process.getuid?.();
  if (!rootStats.isDirectory() || (rootStats.mode & 0o777) !== 0o700 ||
      (uid !== undefined && rootStats.uid !== uid)) {
    return { status: "refused", reason: "bundle_root_unverified" };
  }
  const bundleDir = path.join(bundleRoot, `rollback-${manifest.policyRev}-${manifest.bundleSha256}`);
  if (await lstat(bundleDir).catch(() => null)) {
    return (await verifyWalRollbackBundle(bundleDir))
      ? { status: "already_published", bundleDir, manifest }
      : { status: "refused", reason: "existing_bundle_mismatch" };
  }
  const contents: Record<(typeof BUNDLE_FILES)[number], string> = {
    "access.yaml": read.state.files.accessYaml,
    "revoked_tokens.json": read.state.files.revokedTokensJson,
    "receipts.json": read.state.files.receiptsJson,
    "manifest.json": `${stableJson(manifest)}\n`
  };
  const staging = path.join(bundleRoot, `.staging-${randomUUID()}`);
  await mkdir(staging, { mode: 0o700 });
  try {
    for (const name of BUNDLE_FILES) {
      await writePrivateReadOnlyFile(path.join(staging, name), contents[name]);
    }
    const staged = await verifyWalRollbackBundle(staging);
    if (!staged || staged.manifest.bundleSha256 !== manifest.bundleSha256) {
      throw new Error("rollback_bundle_staging_unverified");
    }
    const stagedHandle = await open(staging, "r");
    try {
      await stagedHandle.sync();
    } finally {
      await stagedHandle.close();
    }
    try {
      await rename(staging, bundleDir);
    } catch (error: unknown) {
      if (["EEXIST", "ENOTEMPTY", "ENOTDIR"].includes(err(error))) {
        // A concurrent identical publish won. Refuse to touch it unless it is
        // the byte-identical verified bundle.
        if (await verifyWalRollbackBundle(bundleDir)) {
          return { status: "already_published", bundleDir, manifest };
        }
        throw new Error("rollback_bundle_existing_mismatch");
      }
      throw error;
    }
    const rootHandle = await open(bundleRoot, "r");
    try {
      await rootHandle.sync();
    } finally {
      await rootHandle.close();
    }
    return { status: "published", bundleDir, manifest };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export interface WalRollbackStagedManifest {
  format: typeof STAGED_BUNDLE_FORMAT;
  policyRev: number;
  accessCommitRev: number;
  sourceDigest: string;
  /** Revalidated bundle root: pins every source-projected byte this tree descends from. */
  bundleSha256: string;
  /** Exact byte SHAs over every staged carrier, including the terminal-receipts sidecar. */
  files: {
    "webui/config/access.yaml": string;
    ".ktx-ui/audit.sqlite": string;
    "rollback-receipts.json": string;
  };
  counts: { revokedTokens: number; receipts: number };
  /** sha256 over the canonical manifest without this field; transitively pins every staged byte. */
  stagedTreeSha256: string;
}

export const ROLLBACK_STAGE_HANDOVER = {
  /** The caller's own verified stopped-runtime workflow (e.g. Docker stop) owns every activation/switch. */
  activation: "caller_verified_stopped_runtime",
  /** Immediately before any swap, rerun staging; on any refusal or staleness the switch must abort. */
  preSwitchProof: "rerun_stage_abort_on_refusal"
} as const;

export type WalRollbackStageRefusalReason =
  | "bundle_unverified"
  | "source_unverified"
  | "source_blocked"
  | "stale_bundle"
  | "stage_root_unverified"
  | "not_isolated"
  | "existing_stage_unverified";

export type WalRollbackStageOutcome =
  | {
      status: "staged" | "already_staged";
      stageDir: string;
      manifest: WalRollbackStagedManifest;
      handover: typeof ROLLBACK_STAGE_HANDOVER;
    }
  | { status: "refused"; reason: WalRollbackStageRefusalReason };

export type VerifiedStagedTree = {
  stageDir: string;
  manifest: WalRollbackStagedManifest;
  accessYaml: string;
  revokedTokens: RevokedTokenRecord[];
  receipts: readonly WalTerminalReceipt[];
};

async function isPrivateOwnedDirectory(root: string): Promise<boolean> {
  const stats = await lstat(root).catch(() => null);
  const uid = process.getuid?.();
  return !!stats?.isDirectory() && (stats.mode & 0o777) === 0o700 && (uid === undefined || stats.uid === uid);
}

async function syncDirectory(dir: string): Promise<void> {
  const handle = await open(dir, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function sharesPath(first: string, second: string): boolean {
  const parent = first.endsWith(path.sep) ? first : `${first}${path.sep}`;
  return second === first || second.startsWith(parent);
}

async function resolveProspectiveDirectory(dir: string): Promise<string> {
  const missing: string[] = [];
  let ancestor = dir;
  for (;;) {
    try {
      return path.join(await realpath(ancestor), ...missing.reverse());
    } catch (error: unknown) {
      const parent = path.dirname(ancestor);
      if (err(error) !== "ENOENT" || parent === ancestor) throw error;
      missing.push(path.basename(ancestor));
      ancestor = parent;
    }
  }
}

type AuditRow = { token_hash: string; revoked_at: string; reason: string | null };

function readAuditRevocations(db: Database.Database): AuditRow[] | null {
  const shape = db.prepare("SELECT name, pk FROM pragma_table_info('revoked_tokens')").all() as { name: string; pk: number }[];
  const columns = new Map(shape.map((column) => [column.name, column.pk]));
  if (columns.get("token_hash") !== 1 || !columns.has("revoked_at") || !columns.has("reason")) return null;
  const rows = db.prepare("SELECT token_hash, revoked_at, reason FROM revoked_tokens ORDER BY token_hash COLLATE BINARY").all() as AuditRow[];
  if (rows.some((row) => !TOKEN_HASH_RE.test(row.token_hash))) return null;
  return rows;
}

function checkStagedManifestShape(value: unknown): value is WalRollbackStagedManifest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const manifest = value as WalRollbackStagedManifest;
  return manifest.format === STAGED_BUNDLE_FORMAT &&
    Number.isSafeInteger(manifest.policyRev) && manifest.policyRev >= 1 &&
    Number.isSafeInteger(manifest.accessCommitRev) && manifest.accessCommitRev >= 1 &&
    typeof manifest.sourceDigest === "string" && HEX_DIGEST_RE.test(manifest.sourceDigest) &&
    typeof manifest.bundleSha256 === "string" && HEX_DIGEST_RE.test(manifest.bundleSha256) &&
    !!manifest.files && typeof manifest.files === "object" &&
    HEX_DIGEST_RE.test(manifest.files[STAGED_ACCESS_YAML_REL]) &&
    HEX_DIGEST_RE.test(manifest.files[STAGED_AUDIT_DB_REL]) &&
    HEX_DIGEST_RE.test(manifest.files[STAGED_RECEIPTS_REL]) &&
    !!manifest.counts && Number.isSafeInteger(manifest.counts.revokedTokens) && manifest.counts.revokedTokens >= 0 &&
    Number.isSafeInteger(manifest.counts.receipts) && manifest.counts.receipts >= 0 &&
    typeof manifest.stagedTreeSha256 === "string" && HEX_DIGEST_RE.test(manifest.stagedTreeSha256);
}

function sameRevocations(rows: AuditRow[], tokens: readonly RevokedTokenRecord[]): boolean {
  return rows.length === tokens.length &&
    rows.every((row, index) => row.token_hash === tokens[index]?.tokenHash &&
      row.revoked_at === tokens[index]?.revokedAt && row.reason === tokens[index]?.reason);
}

/**
 * Re-verify a staged rollback tree end to end: private owned layout with the
 * exact two-level file set, canonical manifest bytes, exact byte SHAs over
 * every carrier (config, terminal-receipts sidecar, audit SQLite) plus the
 * real `revoked_tokens` DDL and rows inside the audit carrier. When `bundle`
 * is given, additionally require byte/row equality with the revalidated
 * bundle the tree descends from. Returns `null` on ANY deviation and never
 * modifies the tree.
 */
export async function verifyWalRollbackStagedTree(
  stageDir: string,
  bundle?: VerifiedRollbackBundle
): Promise<VerifiedStagedTree | null> {
  if (!(await isPrivateOwnedDirectory(stageDir))) return null;
  const uid = process.getuid?.();
  const rootEntries = (await readdir(stageDir)).sort();
  if (JSON.stringify(rootEntries) !== JSON.stringify([".ktx-ui", "manifest.json", STAGED_RECEIPTS_REL, "webui"])) return null;
  for (const sub of ["webui", "webui/config", ".ktx-ui"]) {
    const stats = await lstat(path.join(stageDir, sub)).catch(() => null);
    if (!stats?.isDirectory() || (stats.mode & 0o777) !== 0o700 || (uid !== undefined && stats.uid !== uid)) return null;
  }
  if ((await readdir(path.join(stageDir, "webui"))).join() !== "config") return null;
  if ((await readdir(path.join(stageDir, "webui", "config"))).join() !== "access.yaml") return null;
  if ((await readdir(path.join(stageDir, ".ktx-ui"))).join() !== "audit.sqlite") return null;

  const accessYaml = await readPrivateFile(path.join(stageDir, STAGED_ACCESS_YAML_REL), 0o400);
  const receiptsJson = await readPrivateFile(path.join(stageDir, STAGED_RECEIPTS_REL), 0o400);
  const manifestJson = await readPrivateFile(path.join(stageDir, "manifest.json"), 0o400);
  const auditBytes = await readPrivateFileBytes(path.join(stageDir, STAGED_AUDIT_DB_REL), 0o600);
  if (accessYaml === null || receiptsJson === null || manifestJson === null || auditBytes === null) return null;
  let manifestRaw: unknown;
  let receiptsRaw: unknown;
  try {
    manifestRaw = JSON.parse(manifestJson);
    receiptsRaw = JSON.parse(receiptsJson);
  } catch {
    return null;
  }
  if (!checkStagedManifestShape(manifestRaw)) return null;
  const manifest = manifestRaw;
  if (manifestJson !== `${stableJson(manifest)}\n`) return null;
  if (sha256hex(accessYaml) !== manifest.files[STAGED_ACCESS_YAML_REL] ||
      sha256hex(receiptsJson) !== manifest.files[STAGED_RECEIPTS_REL] ||
      sha256Buffer(auditBytes) !== manifest.files[STAGED_AUDIT_DB_REL]) {
    return null;
  }
  const { stagedTreeSha256, ...base } = manifest;
  if (sha256hex(stableJson(base)) !== stagedTreeSha256) return null;
  const receipts = adoptReceipts(receiptsRaw);
  if (!receipts || receipts.length !== manifest.counts.receipts) return null;
  try {
    parseAccessConfigText(accessYaml);
  } catch {
    return null;
  }
  const auditDb = new Database(path.join(stageDir, STAGED_AUDIT_DB_REL), { readonly: true, fileMustExist: true, timeout: 1_000 });
  let rows: AuditRow[] | null;
  try {
    auditDb.pragma("query_only = ON");
    rows = readAuditRevocations(auditDb);
  } catch {
    rows = null;
  } finally {
    auditDb.close();
  }
  if (!rows || rows.length !== manifest.counts.revokedTokens) return null;
  const revokedTokens: RevokedTokenRecord[] =
    rows.map((row) => ({ tokenHash: row.token_hash, revokedAt: row.revoked_at, reason: row.reason }));
  if (bundle) {
    if (manifest.bundleSha256 !== bundle.manifest.bundleSha256 ||
        manifest.policyRev !== bundle.manifest.policyRev ||
        manifest.accessCommitRev !== bundle.manifest.accessCommitRev ||
        manifest.sourceDigest !== bundle.manifest.sourceDigest ||
        accessYaml !== bundle.accessYaml ||
        receiptsJson !== bundle.contents["receipts.json"] ||
        !sameRevocations(rows, bundle.revokedTokens)) {
      return null;
    }
  }
  return { stageDir, manifest, accessYaml, revokedTokens, receipts };
}

type CurrentSourceRead =
  | { status: "verified"; state: WalRollbackBundleState }
  | { status: "blocked"; reason: WalRollbackBundleReadBlockedReason }
  | { status: "unverified" };

async function readCurrentSourceState(walRoot: string): Promise<CurrentSourceRead> {
  let reader: WalConnection;
  try {
    reader = await openPrivateAccessReader(walRoot);
  } catch {
    return { status: "unverified" };
  }
  try {
    const read = readWalRollbackBundleState(reader);
    return read.status === "verified" ? { status: "verified", state: read.state } : { status: "blocked", reason: read.reason };
  } catch {
    return { status: "unverified" };
  } finally {
    try {
      await reader.close();
    } catch {
      // Close failures must never mask the revalidation outcome.
    }
  }
}

async function checkRollbackBundleSource(
  walRoot: string,
  pinned: WalRollbackManifest
): Promise<"source_unverified" | "source_blocked" | "stale_bundle" | undefined> {
  const source = await readCurrentSourceState(walRoot);
  if (source.status === "unverified") return "source_unverified";
  if (source.status === "blocked") {
    return source.reason === "active_guards" || source.reason === "unsettled_operations"
      ? "source_blocked"
      : "source_unverified";
  }
  const current = source.state;
  if (current.sourceDigest !== pinned.sourceDigest ||
      current.policyRev !== pinned.policyRev ||
      current.accessCommitRev !== pinned.accessCommitRev ||
      sha256hex(current.files.accessYaml) !== pinned.files["access.yaml"] ||
      sha256hex(current.files.revokedTokensJson) !== pinned.files["revoked_tokens.json"] ||
      sha256hex(current.files.receiptsJson) !== pinned.files["receipts.json"]) {
    return "stale_bundle";
  }
  return undefined;
}

/**
 * Stage a verified rollback bundle as a complete, private, freshly generated
 * tree. The bundle is revalidated against the CURRENT authoritative source
 * (project lineage, revisions, and exact byte SHAs of config / revocations /
 * receipts) before any stage-ready output: a source that moved on, is
 * unverifiable, or carries pending guards / unsettled operations refuses.
 * Pre-existing files are never modified: replay of an already staged tree
 * returns only after full verification and performs no writes at all; a
 * colliding unverifiable directory is refused and left untouched. This helper
 * never launches, stops or mutates any runtime — see ROLLBACK_STAGE_HANDOVER
 * for the caller-side activation contract.
 */
export async function stageWalRollbackBundle(options: {
  bundleDir: string;
  /** Project root of the live WAL authority; read-only revalidation input, never written. */
  walRoot: string;
  /** Private root under which the content-derived `staged-*` tree is created. */
  stageRoot: string;
}): Promise<WalRollbackStageOutcome> {
  const bundle = await verifyWalRollbackBundle(options.bundleDir);
  if (!bundle) return { status: "refused", reason: "bundle_unverified" };
  const pinned = bundle.manifest;
  const walRoot = path.resolve(options.walRoot);
  const walReal = await realpath(walRoot).catch(() => null);
  if (!walReal) return { status: "refused", reason: "source_unverified" };

  const sourceRefusal = await checkRollbackBundleSource(walRoot, pinned);
  if (sourceRefusal) return { status: "refused", reason: sourceRefusal };

  const stageRoot = path.resolve(options.stageRoot);
  const prospectiveStage = await resolveProspectiveDirectory(stageRoot).catch(() => null);
  if (!prospectiveStage) return { status: "refused", reason: "stage_root_unverified" };
  if (sharesPath(prospectiveStage, walReal) || sharesPath(walReal, prospectiveStage)) {
    return { status: "refused", reason: "not_isolated" };
  }
  await mkdir(stageRoot, { recursive: true, mode: 0o700 });
  if (!(await isPrivateOwnedDirectory(stageRoot))) return { status: "refused", reason: "stage_root_unverified" };
  const stageReal = await realpath(stageRoot).catch(() => null);
  if (!stageReal) return { status: "refused", reason: "stage_root_unverified" };
  if (sharesPath(stageReal, walReal) || sharesPath(walReal, stageReal)) {
    return { status: "refused", reason: "not_isolated" };
  }

  const stageDir = path.join(stageRoot, `staged-${pinned.policyRev}-${pinned.bundleSha256}`);
  if (await lstat(stageDir).catch(() => null)) {
    // Idempotent replay: return the previously staged tree only after full
    // re-verification against the (already revalidated) bundle — no writes.
    const existing = await verifyWalRollbackStagedTree(stageDir, bundle);
    if (!existing) return { status: "refused", reason: "existing_stage_unverified" };
    const replayRefusal = await checkRollbackBundleSource(walRoot, pinned);
    if (replayRefusal) return { status: "refused", reason: replayRefusal };
    return { status: "already_staged", stageDir, manifest: existing.manifest, handover: ROLLBACK_STAGE_HANDOVER };
  }

  const staging = path.join(stageRoot, `.staging-${randomUUID()}`);
  await mkdir(staging, { mode: 0o700 });
  try {
    await mkdir(path.join(staging, "webui", "config"), { recursive: true, mode: 0o700 });
    await mkdir(path.join(staging, ".ktx-ui"), { recursive: true, mode: 0o700 });
    await writePrivateReadOnlyFile(path.join(staging, STAGED_ACCESS_YAML_REL), bundle.accessYaml);
    await writePrivateReadOnlyFile(path.join(staging, STAGED_RECEIPTS_REL), bundle.contents["receipts.json"]);
    const auditDbPath = path.join(staging, STAGED_AUDIT_DB_REL);
    const created = await open(auditDbPath, "wx", 0o600);
    await created.close();
    const auditDb = new Database(auditDbPath, { timeout: 1_000 });
    try {
      auditDb.transaction(() => {
        auditDb.exec(LEGACY_REVOKED_TOKENS_DDL);
        const insert = auditDb.prepare("INSERT INTO revoked_tokens (token_hash, revoked_at, reason) VALUES (?, ?, ?)");
        for (const row of bundle.revokedTokens) insert.run(row.tokenHash, row.revokedAt, row.reason);
      }).immediate();
      const persisted = readAuditRevocations(auditDb);
      if (!persisted || !sameRevocations(persisted, bundle.revokedTokens)) {
        throw new Error("rollback_staged_audit_unverified");
      }
    } finally {
      auditDb.close();
    }

    const accessBytes = await readPrivateFile(path.join(staging, STAGED_ACCESS_YAML_REL), 0o400);
    const receiptsBytes = await readPrivateFile(path.join(staging, STAGED_RECEIPTS_REL), 0o400);
    const auditBytes = await readPrivateFileBytes(path.join(staging, STAGED_AUDIT_DB_REL), 0o600);
    if (accessBytes === null || receiptsBytes === null || auditBytes === null) {
      throw new Error("rollback_staging_unverified");
    }
    const base: Omit<WalRollbackStagedManifest, "stagedTreeSha256"> = {
      format: STAGED_BUNDLE_FORMAT,
      policyRev: pinned.policyRev,
      accessCommitRev: pinned.accessCommitRev,
      sourceDigest: pinned.sourceDigest,
      bundleSha256: pinned.bundleSha256,
      files: {
        [STAGED_ACCESS_YAML_REL]: sha256hex(accessBytes),
        [STAGED_AUDIT_DB_REL]: sha256Buffer(auditBytes),
        [STAGED_RECEIPTS_REL]: sha256hex(receiptsBytes)
      },
      counts: { revokedTokens: bundle.revokedTokens.length, receipts: bundle.receipts.length }
    };
    const manifest: WalRollbackStagedManifest = { ...base, stagedTreeSha256: sha256hex(stableJson(base)) };
    await writePrivateReadOnlyFile(path.join(staging, "manifest.json"), `${stableJson(manifest)}\n`);
    const stagedTree = await verifyWalRollbackStagedTree(staging, bundle);
    if (!stagedTree) throw new Error("rollback_staging_unverified");
    await syncDirectory(path.join(staging, "webui", "config"));
    await syncDirectory(path.join(staging, "webui"));
    await syncDirectory(path.join(staging, ".ktx-ui"));
    await syncDirectory(staging);
    // The source gate is checked again after the staged database is built.
    const latestRefusal = await checkRollbackBundleSource(walRoot, pinned);
    if (latestRefusal) return { status: "refused", reason: latestRefusal };
    try {
      await rename(staging, stageDir);
    } catch (error: unknown) {
      if (["EEXIST", "ENOTEMPTY", "ENOTDIR"].includes(err(error))) {
        // A concurrent identical stage won; adopt it only after full verification.
        const winner = await verifyWalRollbackStagedTree(stageDir, bundle);
        if (winner) {
          return { status: "already_staged", stageDir, manifest: winner.manifest, handover: ROLLBACK_STAGE_HANDOVER };
        }
        throw new Error("rollback_stage_existing_mismatch");
      }
      throw error;
    }
    await syncDirectory(stageRoot);
    return { status: "staged", stageDir, manifest, handover: ROLLBACK_STAGE_HANDOVER };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
