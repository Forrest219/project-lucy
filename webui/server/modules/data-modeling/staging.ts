/**
 * REQ-0249 (I2) — Controlled Publish Staging, Lineage ACL Prefill & Anti-Laundering Approval.
 *
 * Strictly async file I/O (`node:fs/promises` only; zero `*Sync` calls).
 * Default fail-closed: staged views, overlays, and wiki drafts live in an isolated
 * staging directory (`.ktx-ui/data-modeling-staging/`) and NEVER touch live
 * `enabled_tables` or `access.yaml` until an administrator explicitly approves.
 *
 * Customer-visible messages never hardcode external engine codenames; wire schema
 * compatibility with `moz-to-lucy.publish.v1` (SPEC-005) is preserved.
 */

import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { isMap, parse as parseYaml, parseDocument, stringify } from "yaml";
import type { ConfigChangeInput } from "../../admin/audit.js";
import type { AccessConfigWithTemplates } from "../../admin/row-policy-templates.js";
import { getOpsDatabase, loadOperationRow, operationKey, planDigestOf, upsertOperationRow, finalizeOperationRow } from "../../ops/ops-idempotency.js";
import { withOpsWriteLocks, withKtxYamlWriteLockTimeout, opsLockFailureCode } from "../../ops/ops-locks.js";
import { normalizeOpsIdempotencyKey } from "../../ops/ops-tools.js";
import { resolveProjectRoot } from "../../project.js";
import { checkToolChannelOnly } from "../../proxy/acl.js";
import type { Identity } from "../../proxy/identity.js";
import {
  DATA_MODELING_PUBLISHER_GRANT,
  GOV_STAGING_SUBMIT_TOOL,
  PUBLISH_SCHEMA_VERSION,
  isDataModelingEnabled,
  type DataModelingConfigOptions
} from "./config.js";
import { scanHandoffForForbiddenSecrets } from "./handoff.js";
import {
  isManagedBatchConsumptionEnabled,
  stageManagedSubmission,
  ManagedBatchStagedRecord,
  ManagedFailure,
  ManagedStagedCommit,
  StageManagedSubmissionOutcome
} from "./managed-batch-consumption.js";
import { validateManagedRequest } from "./managed-batch.js";
import {
  MANAGED_BATCH_APPROVAL_BARRIER_CODE,
  createStagingManagedBase,
  getManagedBatchStagedRecord,
  hasManagedBatchMarker,
  isManagedBatchStagedRecord,
  utcSecondStamp,
  type ManagedBatchSubmissionContext,
  type ManagedBatchSubmitWiring
} from "./managed-batch-wiring.js";

export const STAGING_DIR_REL = ".ktx-ui/data-modeling-staging";

const ALLOWED_ROW_POLICY_PRESERVATION = new Set(["PASS", "SKIPPED"]);
const KTX_OVERLAY_KNOWN_KEYS = new Set([
  "name",
  "table",
  "source",
  "schema",
  "connection",
  "description",
  "descriptions",
  "grain",
  "columns",
  "fields",
  "dimensions",
  "measures",
  "metrics",
  "joins",
  "filters",
  "synonyms",
  "tags",
  "notes",
  "metadata",
  "business_rules"
]);

export interface PublishV1Waiver {
  reason: string;
  approved_by: string;
  approved_at: string;
  [key: string]: unknown;
}

export interface PublishV1RowPolicyInheritance {
  requires_row_policy: boolean;
  preserved_keys: string[];
  inherited_from_tables: string[];
  waiver?: PublishV1Waiver | null;
}

// A waiver can describe just one upstream table. Keep active keys from the
// other tables authoritative, including for records written by older engines.
export function requiresRowPolicyGate(inheritance: PublishV1RowPolicyInheritance): boolean {
  return inheritance.requires_row_policy || inheritance.preserved_keys.length > 0;
}

export interface PublishV1View {
  name: string;
  grain: string[];
  description?: string;
  overlay_file: string;
  upstream_lineage: string[];
  row_policy_inheritance: PublishV1RowPolicyInheritance;
  [key: string]: unknown;
}

export type PublishV1Product = {
  id: string;
  name: string;
  owner?: string;
  handoff_id?: string | null;
  schedule_cron?: string;
  freshness_sla?: Record<string, unknown> | string | null;
  [key: string]: unknown;
} & (
  | { git_sha: string; revision_id?: never }
  | { revision_id: string; git_sha?: never }
);

export interface PublishV1TargetStorage {
  engine: string;
  schema: string;
  views: PublishV1View[];
  [key: string]: unknown;
}

export interface PublishV1WikiFile {
  path: string;
  title: string;
  content?: string;
  [key: string]: unknown;
}

export interface PublishV1EvidenceSummary {
  check_result: string;
  checked_at?: string;
  row_policy_preservation: string;
  zero_leak: string;
  [key: string]: unknown;
}

export interface PublishV1Payload {
  schema_version: typeof PUBLISH_SCHEMA_VERSION;
  publish_id: string;
  idempotency_key: string;
  exported_at: string;
  product: PublishV1Product;
  target_storage: PublishV1TargetStorage;
  wiki_files?: PublishV1WikiFile[];
  evidence_summary: PublishV1EvidenceSummary;
  [key: string]: unknown;
}

export type StagedBatchStatus = "staged" | "approved_published" | "rejected";

export interface StagedBatchSettlement {
  publishedTables: string[];
  reloaded: boolean;
  settledAt: string;
  releaseId?: string;
}

export interface StagedBatchRecord {
  batchId: string;
  idempotencyKey: string;
  publishId: string;
  status: StagedBatchStatus;
  createdAt: string;
  updatedAt: string;
  submittedBy: string;
  submittedActorRole: typeof DATA_MODELING_PUBLISHER_GRANT;
  approvedBy?: string;
  approvedRoles?: string[];
  approvedAt?: string;
  waiverConfirmed?: boolean;
  waiverReason?: string;
  bundle: PublishV1Payload;
  stagedOverlayPaths: Record<string, string>;
  stagedWikiPaths: Record<string, string>;
  overlayContents: Record<string, string>;
  wikiContents: Record<string, string>;
  settlement?: StagedBatchSettlement;
  submissionAuditPending?: boolean;
  approvalInFlight?: { actor: string; startedAt: string };
  approvalAuditPending?: { requestId?: string; sessionId?: string | null };
  /** REQ-0344 — managed-batch receipt/state metadata; absent on legacy batches. */
  managedBatch?: ManagedBatchStagedRecord;
}

export interface StagingIndexDocument {
  version: 1;
  byIdempotencyKey: Record<string, string>;
  batchIds: string[];
}

export interface StagingStore {
  findByIdempotencyKey(key: string): Promise<StagedBatchRecord | null>;
  getBatch(batchId: string): Promise<StagedBatchRecord | null>;
  listBatches(): Promise<StagedBatchRecord[]>;
  saveNewBatch(record: StagedBatchRecord): Promise<StagedBatchRecord>;
  updateBatch(record: StagedBatchRecord): Promise<StagedBatchRecord>;
}

export function govStagingSubmitToolDescriptor(): Record<string, unknown> {
  return {
    name: GOV_STAGING_SUBMIT_TOOL,
    description:
      "Idempotently submit an external data-modeling publish bundle (publish.v1) with semantic overlay and Wiki drafts into the fail-closed staging queue for administrator review.",
    inputSchema: {
      type: "object",
      required: ["bundle", "overlays"],
      properties: {
        bundle: {
          type: "object",
          description: "Publish bundle conforming to publish.v1. Supply product.revision_id or legacy product.git_sha, never both."
        },
        idempotency_key: {
          type: "string",
          description: "Idempotency key (falls back to bundle.idempotency_key when omitted at top level)."
        },
        overlays: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "One KTX semantic-layer YAML document per declared view, keyed by overlay_file."
        },
        wiki_contents: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Markdown for every declared Wiki path without inline content. Omit if no Wiki is declared."
        }
      }
    }
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeRelativePath(relPath: string): boolean {
  const trimmed = relPath.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("\\") || trimmed.includes("\0")) {
    return false;
  }
  const normalized = path.posix.normalize(trimmed.replace(/\\/g, "/"));
  return normalized !== "." && normalized !== ".." && !normalized.startsWith("../") && !path.isAbsolute(normalized);
}

export interface OverlayValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Validates that an overlay YAML document is syntactically valid YAML,
 * contains no forbidden credentials/DSNs, and matches KTX semantic-layer overlay structure.
 */
export function validateKtxOverlayYaml(filePath: string, yamlText: string): OverlayValidationResult {
  const errors: string[] = [];
  if (typeof yamlText !== "string" || !yamlText.trim()) {
    return { ok: false, errors: [`overlay "${filePath}" must be non-empty YAML text`] };
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(yamlText);
  } catch (err) {
    return {
      ok: false,
      errors: [`overlay "${filePath}" failed YAML parse: ${err instanceof Error ? err.message : String(err)}`]
    };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, errors: [`overlay "${filePath}" root must be a YAML mapping object`] };
  }

  const secretHits = scanHandoffForForbiddenSecrets(parsed);
  if (secretHits.length > 0) {
    errors.push(`overlay "${filePath}" contains forbidden sensitive fields: ${secretHits.join(", ")}`);
  }

  const keys = Object.keys(parsed);
  if (!keys.some((k) => KTX_OVERLAY_KNOWN_KEYS.has(k))) {
    errors.push(`overlay "${filePath}" does not contain any recognized semantic-layer keys`);
  }

  if (parsed.columns !== undefined) {
    if (Array.isArray(parsed.columns)) {
      for (let i = 0; i < parsed.columns.length; i += 1) {
        const col = parsed.columns[i];
        if (!isPlainObject(col) || typeof col.name !== "string" || !col.name.trim()) {
          errors.push(`overlay "${filePath}" columns[${i}] must be an object with non-empty name`);
        }
      }
    } else if (!isPlainObject(parsed.columns)) {
      errors.push(`overlay "${filePath}" columns must be an array or mapping`);
    }
  }

  if (parsed.grain !== undefined) {
    if (!Array.isArray(parsed.grain) || !parsed.grain.every((g) => typeof g === "string" && g.trim().length > 0)) {
      errors.push(`overlay "${filePath}" grain must be an array of non-empty strings`);
    }
  }

  return errors.length === 0 ? { ok: true, errors: [] } : { ok: false, errors };
}

export type PublishV1ValidationResult =
  | { ok: true; bundle: PublishV1Payload }
  | { ok: false; code: string; errors: string[] };

/**
 * Validates `moz-to-lucy.publish.v1` contract + SC-02 hard rejections + overlay YAML schema.
 */
export function validatePublishV1Bundle(
  rawBundle: unknown,
  overlays?: Record<string, string>
): PublishV1ValidationResult {
  const errors: string[] = [];
  let primaryCode = "invalid_publish_bundle";

  if (!isPlainObject(rawBundle)) {
    return { ok: false, code: primaryCode, errors: ["publish bundle must be a JSON object"] };
  }

  if (rawBundle.schema_version !== PUBLISH_SCHEMA_VERSION) {
    errors.push(`schema_version must be "${PUBLISH_SCHEMA_VERSION}"`);
  }
  if (typeof rawBundle.publish_id !== "string" || !rawBundle.publish_id.trim()) {
    errors.push("publish_id must be a non-empty string");
  }
  if (typeof rawBundle.idempotency_key !== "string" || !rawBundle.idempotency_key.trim()) {
    errors.push("idempotency_key must be a non-empty string");
  }
  if (typeof rawBundle.exported_at !== "string" || Number.isNaN(Date.parse(rawBundle.exported_at))) {
    errors.push("exported_at must be a valid ISO-8601 date-time string");
  }

  if (!isPlainObject(rawBundle.product)) {
    errors.push("product must be an object");
  } else {
    for (const key of ["id", "name"] as const) {
      if (typeof rawBundle.product[key] !== "string" || !String(rawBundle.product[key]).trim()) {
        errors.push(`product.${key} must be a non-empty string`);
      }
    }
    const product = rawBundle.product;
    const native = Object.hasOwn(product, "revision_id");
    if (native === Object.hasOwn(product, "git_sha")) {
      errors.push("Provide exactly one of product.revision_id and product.git_sha");
    } else if (native) {
      if (typeof product.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(product.id)) {
        errors.push("A native product.id must contain 1–128 letters, digits, underscores or hyphens");
      } else if (typeof product.revision_id !== "string" || !/^rev_[0-9a-f]{64}$/.test(product.revision_id)) {
        errors.push("product.revision_id must be rev_ followed by 64 lowercase hexadecimal digits");
      } else if (rawBundle.publish_id !== `pub_${product.id}_${product.revision_id}` ||
                 rawBundle.idempotency_key !== `moz:${product.id}:${product.revision_id}:prod`) {
        errors.push("publish_id and idempotency_key must match the product and its complete revision");
      }
    } else {
      if (typeof product.git_sha !== "string" || !product.git_sha.trim()) {
        errors.push("product.git_sha must be a non-empty string");
      }
      // Legacy keys stay opaque, except for the reserved namespace after
      // normalization. Otherwise an old package could claim a native release.
      const key = normalizeOpsIdempotencyKey(rawBundle.idempotency_key);
      if (key && /^moz:[A-Za-z0-9_-]{1,128}:rev_[0-9a-f]{64}:prod$/.test(key)) {
        errors.push("A native idempotency_key requires product.revision_id");
      }
    }
  }

  // Evidence summary hard rejections (SC-02)
  if (!isPlainObject(rawBundle.evidence_summary)) {
    errors.push("evidence_summary must be an object");
  } else {
    const ev = rawBundle.evidence_summary;
    if (ev.check_result !== "PASS") {
      primaryCode = "evidence_check_not_passed";
      errors.push(`evidence_summary.check_result must be "PASS" (got "${String(ev.check_result ?? "")}")`);
    }
    if (typeof ev.row_policy_preservation !== "string" || !ALLOWED_ROW_POLICY_PRESERVATION.has(ev.row_policy_preservation)) {
      if (primaryCode === "invalid_publish_bundle") primaryCode = "row_policy_preservation_not_passed";
      errors.push(
        `evidence_summary.row_policy_preservation must be "PASS" or "SKIPPED" (got "${String(ev.row_policy_preservation ?? "")}")`
      );
    }
    if (ev.zero_leak !== "PASS" && ev.zero_leak !== "SKIPPED") {
      errors.push("evidence_summary.zero_leak must be PASS or SKIPPED");
    }
  }

  // Target storage & views validation + SC-02 ods_ hard rejection
  if (!isPlainObject(rawBundle.target_storage)) {
    errors.push("target_storage must be an object");
  } else {
    const ts = rawBundle.target_storage;
    if (typeof ts.engine !== "string" || !ts.engine.trim()) {
      errors.push("target_storage.engine must be a non-empty string");
    }
    if (typeof ts.schema !== "string" || !ts.schema.trim()) {
      errors.push("target_storage.schema must be a non-empty string");
    }
    if (!Array.isArray(ts.views) || ts.views.length < 1) {
      errors.push("target_storage.views must be a non-empty array");
    } else {
      ts.views.forEach((view, idx) => {
        if (!isPlainObject(view)) {
          errors.push(`target_storage.views[${idx}] must be an object`);
          return;
        }
        if (typeof view.name !== "string" || !view.name.trim()) {
          errors.push(`target_storage.views[${idx}].name must be a non-empty string`);
        } else if (view.name.trim().toLowerCase().startsWith("ods_")) {
          primaryCode = "ods_table_forbidden";
          errors.push(`target_storage.views[${idx}].name "${view.name}" cannot start with "ods_"`);
        }

        if (!Array.isArray(view.grain) || !view.grain.every((g) => typeof g === "string" && g.trim().length > 0)) {
          errors.push(`target_storage.views[${idx}].grain must be an array of non-empty strings`);
        }

        if (typeof view.overlay_file !== "string" || !isSafeRelativePath(view.overlay_file)) {
          errors.push(`target_storage.views[${idx}].overlay_file must be a safe relative path`);
        }

        if (
          !Array.isArray(view.upstream_lineage) ||
          !view.upstream_lineage.every((t) => typeof t === "string" && t.trim().length > 0)
        ) {
          errors.push(`target_storage.views[${idx}].upstream_lineage must be an array of non-empty strings`);
        }

        if (!isPlainObject(view.row_policy_inheritance)) {
          errors.push(`target_storage.views[${idx}].row_policy_inheritance must be an object`);
        } else {
          const rpi = view.row_policy_inheritance;
          if (typeof rpi.requires_row_policy !== "boolean") {
            errors.push(`target_storage.views[${idx}].row_policy_inheritance.requires_row_policy must be boolean`);
          }
          if (!Array.isArray(rpi.preserved_keys) || !rpi.preserved_keys.every((k) => typeof k === "string" && k.trim().length > 0)) {
            errors.push(`target_storage.views[${idx}].row_policy_inheritance.preserved_keys must be a string array`);
          }
          if (
            !Array.isArray(rpi.inherited_from_tables) ||
            !rpi.inherited_from_tables.every((t) => typeof t === "string" && t.trim().length > 0)
          ) {
            errors.push(`target_storage.views[${idx}].row_policy_inheritance.inherited_from_tables must be a string array`);
          }
          if (rpi.waiver !== undefined && rpi.waiver !== null) {
            if (
              !isPlainObject(rpi.waiver) ||
              typeof rpi.waiver.reason !== "string" ||
              !rpi.waiver.reason.trim() ||
              typeof rpi.waiver.approved_by !== "string" ||
              !rpi.waiver.approved_by.trim()
            ) {
              errors.push(`target_storage.views[${idx}].row_policy_inheritance.waiver must be null or contain reason and approved_by`);
            }
          }
        }
      });
    }
  }

  if (rawBundle.wiki_files !== undefined) {
    if (!Array.isArray(rawBundle.wiki_files)) {
      errors.push("wiki_files must be an array when present");
    } else {
      rawBundle.wiki_files.forEach((wf, idx) => {
        if (!isPlainObject(wf)) {
          errors.push(`wiki_files[${idx}] must be an object`);
          return;
        }
        if (typeof wf.path !== "string" || !isSafeRelativePath(wf.path)) {
          errors.push(`wiki_files[${idx}].path must be a safe relative path`);
        }
        if (typeof wf.title !== "string" || !wf.title.trim()) {
          errors.push(`wiki_files[${idx}].title must be a non-empty string`);
        }
      });
    }
  }

  // Validate any provided overlay YAML documents against KTX schema (SC-02 / SC-05)
  if (overlays) {
    for (const [overlayPath, content] of Object.entries(overlays)) {
      if (!isSafeRelativePath(overlayPath)) {
        if (primaryCode === "invalid_publish_bundle") primaryCode = "invalid_overlay_yaml";
        errors.push(`overlay path "${overlayPath}" is not a safe relative path`);
        continue;
      }
      const ovResult = validateKtxOverlayYaml(overlayPath, content);
      if (!ovResult.ok) {
        if (primaryCode === "invalid_publish_bundle") primaryCode = "invalid_overlay_yaml";
        errors.push(...ovResult.errors);
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, code: primaryCode, errors };
  }
  return { ok: true, bundle: rawBundle as PublishV1Payload };
}

async function atomicWriteJson(targetPath: string, data: unknown): Promise<void> {
  const dir = path.dirname(targetPath);
  await mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
  await rename(tmpPath, targetPath);
}

async function atomicWriteText(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await mkdir(dir, { recursive: true });
  const tmpPath = `${targetPath}.${randomBytes(6).toString("hex")}.tmp`;
  await writeFile(tmpPath, content, "utf-8");
  await rename(tmpPath, targetPath);
}

/**
 * Durable, strictly-async filesystem staging store isolated under
 * `<rootDir>` (default `<projectRoot>/.ktx-ui/data-modeling-staging`).
 * Never touches live `semantic-layer/`, `wiki/`, `ktx.yaml`, or `access.yaml`.
 */
export class FileStagingStore implements StagingStore {
  private readonly rootDir: string;
  private readonly indexPath: string;
  private readonly batchesDir: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.indexPath = path.join(rootDir, "index.json");
    this.batchesDir = path.join(rootDir, "batches");
  }

  private async readIndex(): Promise<StagingIndexDocument> {
    try {
      const raw = await readFile(this.indexPath, "utf-8");
      const parsed = JSON.parse(raw) as Partial<StagingIndexDocument>;
      if (parsed && typeof parsed === "object") {
        return {
          version: 1,
          byIdempotencyKey: isPlainObject(parsed.byIdempotencyKey)
            ? (parsed.byIdempotencyKey as Record<string, string>)
            : {},
          batchIds: Array.isArray(parsed.batchIds)
            ? parsed.batchIds.filter((id): id is string => typeof id === "string")
            : []
        };
      }
      throw new Error("Invalid staging index");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return { version: 1, byIdempotencyKey: Object.create(null), batchIds: [] };
  }

  private batchFilePath(batchId: string): string {
    return path.join(this.batchesDir, batchId, "batch.json");
  }

  async findByIdempotencyKey(key: string): Promise<StagedBatchRecord | null> {
    const index = await this.readIndex();
    if (!Object.hasOwn(index.byIdempotencyKey, key)) return null;
    const record = await this.getBatch(index.byIdempotencyKey[key]);
    if (!record || record.idempotencyKey !== key) throw new Error("Incomplete staging batch");
    return record;
  }

  async getBatch(batchId: string): Promise<StagedBatchRecord | null> {
    if (!batchId || batchId.includes("/") || batchId.includes("\\") || batchId.includes("..")) {
      return null;
    }
    try {
      const raw = await readFile(this.batchFilePath(batchId), "utf-8");
      return JSON.parse(raw) as StagedBatchRecord;
    } catch {
      return null;
    }
  }

  async listBatches(): Promise<StagedBatchRecord[]> {
    const index = await this.readIndex();
    const out: StagedBatchRecord[] = [];
    for (const batchId of index.batchIds) {
      const rec = await this.getBatch(batchId);
      if (rec) out.push(rec);
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async saveNewBatch(record: StagedBatchRecord): Promise<StagedBatchRecord> {
    await mkdir(this.batchesDir, { recursive: true });
    const batchDir = path.join(this.batchesDir, record.batchId);

    const stagedOverlayPaths: Record<string, string> = {};
    for (const [relPath, content] of Object.entries(record.overlayContents)) {
      const safeRel = path.posix.normalize(relPath.replace(/\\/g, "/"));
      const dest = path.join(batchDir, "overlays", safeRel);
      await atomicWriteText(dest, content);
      stagedOverlayPaths[relPath] = path.relative(this.rootDir, dest).replaceAll(path.sep, "/");
    }

    const stagedWikiPaths: Record<string, string> = {};
    for (const [relPath, content] of Object.entries(record.wikiContents)) {
      if (!isSafeRelativePath(relPath)) throw new Error("Invalid staging Wiki path");
      const safeRel = path.posix.normalize(relPath.replace(/\\/g, "/"));
      const dest = path.join(batchDir, "wiki", safeRel);
      await atomicWriteText(dest, content);
      stagedWikiPaths[relPath] = path.relative(this.rootDir, dest).replaceAll(path.sep, "/");
    }

    const persisted: StagedBatchRecord = {
      ...record,
      stagedOverlayPaths,
      stagedWikiPaths
    };

    await atomicWriteJson(this.batchFilePath(record.batchId), persisted);

    const index = await this.readIndex();
    index.byIdempotencyKey = { ...index.byIdempotencyKey, [record.idempotencyKey]: record.batchId };
    if (!index.batchIds.includes(record.batchId)) {
      index.batchIds.push(record.batchId);
    }
    await atomicWriteJson(this.indexPath, index);
    return persisted;
  }

  async updateBatch(record: StagedBatchRecord): Promise<StagedBatchRecord> {
    await atomicWriteJson(this.batchFilePath(record.batchId), record);
    return record;
  }
}

export class InMemoryStagingStore implements StagingStore {
  private readonly byKey = new Map<string, string>();
  private readonly batches = new Map<string, StagedBatchRecord>();

  async findByIdempotencyKey(key: string): Promise<StagedBatchRecord | null> {
    const id = this.byKey.get(key);
    return id ? (this.batches.get(id) ?? null) : null;
  }

  async getBatch(batchId: string): Promise<StagedBatchRecord | null> {
    return this.batches.get(batchId) ?? null;
  }

  async listBatches(): Promise<StagedBatchRecord[]> {
    return [...this.batches.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async saveNewBatch(record: StagedBatchRecord): Promise<StagedBatchRecord> {
    const stagedOverlayPaths: Record<string, string> = {};
    for (const relPath of Object.keys(record.overlayContents)) {
      stagedOverlayPaths[relPath] = `batches/${record.batchId}/overlays/${relPath}`;
    }
    const stagedWikiPaths: Record<string, string> = {};
    for (const relPath of Object.keys(record.wikiContents)) {
      stagedWikiPaths[relPath] = `batches/${record.batchId}/wiki/${relPath}`;
    }
    const persisted: StagedBatchRecord = { ...record, stagedOverlayPaths, stagedWikiPaths };
    this.batches.set(record.batchId, persisted);
    this.byKey.set(record.idempotencyKey, record.batchId);
    return persisted;
  }

  async updateBatch(record: StagedBatchRecord): Promise<StagedBatchRecord> {
    this.batches.set(record.batchId, record);
    return record;
  }
}

export async function createDefaultStagingStore(): Promise<FileStagingStore> {
  const projectRoot = await resolveProjectRoot();
  return new FileStagingStore(path.join(projectRoot, STAGING_DIR_REL));
}

function defaultGenerateBatchId(now: Date): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(now.getUTCDate()).padStart(2, "0");
  const suffix = randomBytes(4).toString("hex");
  return `stg_${yyyy}${mm}${dd}_${suffix}`;
}

export interface GovStagingSubmitDependencies {
  checkToolChannel?: typeof checkToolChannelOnly;
  store?: StagingStore;
  recordConfigChange?: (input: ConfigChangeInput) => Promise<number | undefined>;
  now?: () => Date;
  generateBatchId?: (now: Date) => string;
  /** REQ-0344 — trusted managed-batch routing/dependency injection. */
  managedBatch?: ManagedBatchSubmitWiring;
}

export interface ExecuteGovStagingSubmitOptions extends DataModelingConfigOptions {
  deps?: GovStagingSubmitDependencies;
  skipAudit?: boolean;
  requestId?: string | number | null;
  lucySessionId?: string;
  lucyTurnId?: string;
}

export type ExecuteGovStagingSubmitResult =
  | {
      ok: true;
      batchId: string;
      status: StagedBatchStatus;
      deduplicated: boolean;
      publishId: string;
      idempotencyKey: string;
      stagedViews: string[];
      batch: StagedBatchRecord;
      managed?: true;
      receiptId?: string;
      requestDigest?: string;
    }
  | {
      ok: false;
      reason: string;
      category: "authorization" | "input" | "governance";
      message: string;
      detail?: Record<string, unknown>;
    };

function extractSubmitArgs(rawArgs: unknown): {
  bundle: unknown;
  topIdempotencyKey?: unknown;
  overlays: Record<string, string>;
  wikiContents: Record<string, string>;
  malformed?: boolean;
} {
  if (!isPlainObject(rawArgs)) {
    return { bundle: rawArgs, overlays: {}, wikiContents: {} };
  }
  const bundle = isPlainObject(rawArgs.bundle) ? rawArgs.bundle : rawArgs;
  const topIdempotencyKey =
    rawArgs.idempotency_key ?? rawArgs.idempotencyKey ?? (isPlainObject(bundle) ? bundle.idempotency_key : undefined);

  let malformed = false;
  const textMap = (raw: unknown): Record<string, string> => {
    const files: Record<string, string> = Object.create(null);
    if (raw === undefined) return files;
    if (!isPlainObject(raw)) {
      malformed = true;
      return files;
    }
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value !== "string") malformed = true;
      else files[key] = value;
    }
    return files;
  };
  const overlays = textMap(rawArgs.overlays);
  const wikiContents = textMap(rawArgs.wiki_contents);
  if (isPlainObject(bundle) && Array.isArray(bundle.wiki_files)) {
    for (const wf of bundle.wiki_files) {
      if (isPlainObject(wf) && typeof wf.path === "string" && typeof wf.content === "string" && !Object.hasOwn(wikiContents, wf.path)) {
        wikiContents[wf.path] = wf.content;
      }
    }
  }

  return { bundle, topIdempotencyKey, overlays, wikiContents, malformed };
}

// Recheck at approval too: older staged records could lack declared files.
function completeDrafts(
  bundle: PublishV1Payload, overlays: Record<string, string>, wikiContents: Record<string, string>
): boolean {
  const views = bundle.target_storage.views;
  const wiki = bundle.wiki_files ?? [];
  const matches = (paths: string[], files: Record<string, string>) =>
    isPlainObject(files) && paths.length === Object.keys(files).length &&
    new Set(paths).size === paths.length && paths.every(key =>
      isSafeRelativePath(key) && key === path.posix.normalize(key) && !key.includes("\\") &&
      Object.hasOwn(files, key) && typeof files[key] === "string" && files[key].trim().length > 0
    );
  return matches(views.map(view => view.overlay_file), overlays) &&
    matches(wiki.map(file => file.path), wikiContents) &&
    wiki.every(file => file.content === undefined || file.content === wikiContents[file.path]);
}

/**
 * Executes `gov_staging_submit` following strict REQ-0200 ordering:
 *   1. Module switch check (`modules.data_modeling.enabled`)
 *   2. Identity & control-plane write grant check (`checkToolChannelOnly`) BEFORE payload validation
 *   3. Idempotency key normalization (`normalizeOpsIdempotencyKey`)
 *   4. Payload & overlay YAML validation (including SC-02 hard rejections)
 *   5. Idempotency deduplication (SC-03)
 *   6. Atomic fail-closed staged persistence (SC-04, SC-05, SC-11)
 *   7. D8 submitter attribution in `config_change_log` (SC-10)
 */
export async function executeGovStagingSubmit(
  identity: Identity,
  rawArgs: unknown,
  options: ExecuteGovStagingSubmitOptions = {}
): Promise<ExecuteGovStagingSubmitResult> {
  // 1. Module switch check
  if (!isDataModelingEnabled(options)) {
    return {
      ok: false,
      reason: "tool_unavailable",
      category: "authorization",
      message: "Tool gov_staging_submit is unavailable because the data modeling module is disabled."
    };
  }

  // 2. Identity & write grant check BEFORE any parameter validation (REQ-0200 / SC-01)
  const checkChannel = options.deps?.checkToolChannel ?? checkToolChannelOnly;
  const channelDecision = await checkChannel(identity, GOV_STAGING_SUBMIT_TOOL);
  if (!channelDecision.allowed) {
    return {
      ok: false,
      reason: channelDecision.reason ?? `ops_not_granted:${GOV_STAGING_SUBMIT_TOOL}`,
      category: "authorization",
      message: "Caller is not authorized to invoke gov_staging_submit (requires explicit data_modeling_publisher grant)."
    };
  }

  // 3. Route marked/registered managed batches before any legacy parsing or write.
  const extracted = extractSubmitArgs(rawArgs);
  const rawTopKey = typeof extracted.topIdempotencyKey === "string" ? extracted.topIdempotencyKey : null;
  const marked = hasManagedBatchMarker(rawArgs);
  const wiring = options.deps?.managedBatch;
  let resolution: { kind: "managed"; context: ManagedBatchSubmissionContext } | { kind: "deny"; reason?: string } | { kind: "none" } = {
    kind: "none"
  };
  if (wiring) {
    try {
      resolution = await wiring.resolveSubmission({
        identity,
        rawArgs,
        header: rawTopKey ?? "",
        key: rawTopKey ?? ""
      });
      if (
        !resolution ||
        (resolution.kind !== "managed" && resolution.kind !== "deny" && resolution.kind !== "none")
      ) {
        return managedSubmitFailure(
          "unavailable",
          "Managed batch routing returned an invalid decision.",
          "managed_batch_resolution_invalid"
        );
      }
    } catch {
      return managedSubmitFailure(
        "unavailable",
        "Managed batch routing could not be resolved.",
        "managed_batch_resolution_failed"
      );
    }
  } else if (marked) {
    return managedSubmitFailure(
      "unavailable",
      "Managed batch dependencies are not configured; marked submissions cannot use legacy staging.",
      "managed_batch_wiring_required"
    );
  }
  if (resolution.kind === "deny") {
    return managedSubmitFailure(
      "denied",
      "Managed batch routing denied this submission.",
      resolution.reason ?? "managed_batch_route_denied"
    );
  }
  if (resolution.kind === "managed" || marked) {
    if (!marked) {
      return managedSubmitFailure(
        "denied",
        "A registered managed request must carry the managed batch evidence block.",
        "managed_batch_marker_required"
      );
    }
    if (resolution.kind !== "managed") {
      return managedSubmitFailure(
        "unavailable",
        "Managed batch dependencies are not configured for this marked submission.",
        "managed_batch_wiring_required"
      );
    }
    if (!isManagedBatchConsumptionEnabled(options)) {
      return managedSubmitFailure(
        "unavailable",
        "Managed batch consumption is disabled.",
        "managed_batch_disabled"
      );
    }
    if (!rawTopKey) {
      return managedSubmitFailure(
        "invalid",
        "A valid managed idempotency_key is required.",
        "invalid_idempotency_key"
      );
    }
    const managedContext = resolution.context;
    const store = options.deps?.store ?? (await createDefaultStagingStore());
    const commit = async (): Promise<ExecuteGovStagingSubmitResult> => {
      if (!isDataModelingEnabled(options) || !(await checkChannel(identity, GOV_STAGING_SUBMIT_TOOL)).allowed) {
        return {
          ok: false,
          category: "authorization",
          reason: "ops_not_granted",
          message: "Submission is no longer authorized."
        };
      }
      if (!isManagedBatchConsumptionEnabled(options)) {
        return managedSubmitFailure(
          "unavailable",
          "Managed batch consumption is disabled.",
          "managed_batch_disabled"
        );
      }
      return executeManagedSubmission(identity, rawArgs, rawTopKey, managedContext, store, options);
    };
    try {
      if (options.deps?.store) return await withKtxYamlWriteLockTimeout(commit);
      return await withOpsWriteLocks({
        projectRoot: await resolveProjectRoot(),
        publishWindow: true,
        scopes: [],
        operationId: operationKey(rawTopKey, GOV_STAGING_SUBMIT_TOOL)
      }, commit);
    } catch (error) {
      return managedSubmitFailure(
        "unavailable",
        "Could not confirm managed staging. Retry with the same key.",
        opsLockFailureCode(error) ?? "staging_persistence_failed"
      );
    }
  }

  // 4. Extract args & normalize idempotency key for legacy publish.v1
  const { bundle: rawBundle, topIdempotencyKey, overlays, wikiContents, malformed } = extracted;
  const normalizedKey = normalizeOpsIdempotencyKey(topIdempotencyKey);
  if (!normalizedKey) {
    return {
      ok: false,
      reason: "ops_idempotency_key_required",
      category: "input",
      message: "A valid non-empty idempotency_key (max 256 printable chars) is required."
    };
  }

  // 4. Validate publish.v1 payload + SC-02 hard rejections + overlay YAML schema
  const validation = validatePublishV1Bundle(rawBundle, overlays);
  if (!validation.ok) {
    return {
      ok: false,
      reason: validation.code,
      category: validation.code === "invalid_publish_bundle" ? "input" : "governance",
      message: `Publish bundle rejected: ${validation.errors.join("; ")}`,
      detail: { errors: validation.errors }
    };
  }

  const bundle = validation.bundle;
  const mismatchedNativeKey = bundle.product.revision_id && isPlainObject(rawArgs) &&
    ["idempotency_key", "idempotencyKey"].some(key => Object.hasOwn(rawArgs, key) && rawArgs[key] !== bundle.idempotency_key);
  if (mismatchedNativeKey || normalizeOpsIdempotencyKey(bundle.idempotency_key) !== normalizedKey) {
    return stagingFailure("ops_idempotency_conflict", "Bundle and request idempotency keys must agree.");
  }
  if (malformed || !completeDrafts(bundle, overlays, wikiContents)) {
    return stagingFailure("invalid_publish_bundle", "Provide exactly one non-empty draft per declared overlay and Wiki path.");
  }

  const store = options.deps?.store ?? (await createDefaultStagingStore());
  const commit = async (): Promise<ExecuteGovStagingSubmitResult> => {
    // Recheck entitlement after waiting for the write window. An earlier allow can be revoked.
    if (!isDataModelingEnabled(options) || !(await checkChannel(identity, GOV_STAGING_SUBMIT_TOOL)).allowed) {
      return { ok: false, category: "authorization", reason: "ops_not_granted", message: "Submission is no longer authorized." };
    }
    return persistSubmission(identity, store, normalizedKey, bundle, overlays, wikiContents, options);
  };
  try {
    if (options.deps?.store) return await withKtxYamlWriteLockTimeout(commit);
    return await withOpsWriteLocks({
      projectRoot: await resolveProjectRoot(),
      publishWindow: true,
      scopes: [],
      operationId: operationKey(normalizedKey, GOV_STAGING_SUBMIT_TOOL)
    }, commit);
  } catch (error) {
    return stagingFailure(opsLockFailureCode(error) ?? "staging_persistence_failed", "Could not confirm staging. Retry with the same key.");
  }
}

function managedSubmitFailure(
  code: ManagedFailure["code"],
  message: string,
  reason: string
): ExecuteGovStagingSubmitResult {
  return {
    ok: false,
    reason,
    category: code === "denied" ? "authorization" : code === "invalid" ? "input" : "governance",
    message
  };
}

async function executeManagedSubmission(
  identity: Identity,
  rawArgs: unknown,
  header: string,
  context: ManagedBatchSubmissionContext,
  store: StagingStore,
  options: ExecuteGovStagingSubmitOptions
): Promise<ExecuteGovStagingSubmitResult> {
  const wiring = options.deps?.managedBatch;
  const db = options.deps?.store ? undefined : await getOpsDatabase();
  const opKey = operationKey(header, GOV_STAGING_SUBMIT_TOOL);
  const prior = db ? loadOperationRow(db, opKey) : undefined;
  if (prior && prior.actor !== identity.userId) {
    return managedSubmitFailure(
      "conflict",
      "Idempotency key belongs to another actor.",
      "ops_idempotency_actor_mismatch"
    );
  }
  const existing = await store.findByIdempotencyKey(header);
  if (existing && !isManagedBatchStagedRecord(existing)) {
    return managedSubmitFailure(
      "conflict",
      "Idempotency key belongs to a legacy batch.",
      "ops_idempotency_conflict"
    );
  }
  if (existing && !getManagedBatchStagedRecord(existing)) {
    return managedSubmitFailure(
      "unavailable",
      "The managed staging record is corrupt.",
      "staging_record_corrupt"
    );
  }
  if (existing && existing.submittedBy !== identity.userId) {
    return managedSubmitFailure(
      "conflict",
      "Idempotency key belongs to another actor.",
      "ops_idempotency_actor_mismatch"
    );
  }
  if (prior && prior.status !== "pending" && !existing) {
    return managedSubmitFailure(
      "conflict",
      "The staging record requires recovery.",
      "ops_state_corrupt"
    );
  }
  if (prior && prior.status === "pending" && !existing) {
    return managedSubmitFailure(
      "unavailable",
      "A previous managed submission is pending recovery.",
      "pending_intent_recovery_required"
    );
  }

  const actualRead =
    typeof context.actualRead === "function" ? await context.actualRead() : context.actualRead;
  const base = createStagingManagedBase(store, {
    // The existing executeGovStagingSubmit lock already serializes cross-process writes.
    withIdempotencyLock: async (_scope, fn) => fn(),
    hasPendingIntent: async (query) => {
      if (wiring?.hasPendingIntent) return Boolean(await wiring.hasPendingIntent(query));
      if (!db || query.idempotency_key !== header) return false;
      const row = loadOperationRow(db, opKey);
      return row?.status === "pending" && !existing;
    },
    commitStaged: async (input: ManagedStagedCommit) =>
      commitManagedStagedRecord(identity, rawArgs, header, input, store, options, db, prior, opKey)
  });

  let outcome: StageManagedSubmissionOutcome;
  try {
    outcome = await stageManagedSubmission({
      raw: rawArgs,
      header,
      principal_id: context.principal_id,
      session: context.session,
      registry: context.registry,
      spi: context.spi,
      actualRead,
      base
    });
  } catch {
    return managedSubmitFailure(
      "unavailable",
      "Managed staging could not be confirmed.",
      "staging_commit_failed"
    );
  }
  if (!outcome.ok) {
    return managedSubmitFailure(
      outcome.code,
      `Managed batch submission rejected: ${outcome.reason}`,
      outcome.reason
    );
  }

  let persisted = await store.getBatch(outcome.receipt.batch_id);
  const metadata = persisted ? getManagedBatchStagedRecord(persisted) : null;
  if (!persisted || !metadata) {
    return managedSubmitFailure(
      "unavailable",
      "Managed staging receipt could not be located.",
      "staging_record_missing"
    );
  }
  if (persisted.submissionAuditPending) {
    try {
      persisted = await finalizeManagedSubmissionAudit(
        identity,
        persisted,
        metadata,
        options,
        store,
        db,
        opKey
      );
    } catch {
      return managedSubmitFailure(
        "unavailable",
        "Managed staging audit receipt is pending. Retry with the same key.",
        "staging_audit_pending"
      );
    }
  }
  return {
    ok: true,
    batchId: persisted.batchId,
    status: persisted.status,
    deduplicated: outcome.receipt.deduplicated,
    publishId: persisted.publishId,
    idempotencyKey: persisted.idempotencyKey,
    stagedViews: persisted.bundle.target_storage.views.map((view) => view.name),
    batch: persisted,
    managed: true,
    receiptId: metadata.receipt_id,
    requestDigest: metadata.request_digest
  };
}

async function commitManagedStagedRecord(
  identity: Identity,
  rawArgs: unknown,
  header: string,
  input: ManagedStagedCommit,
  store: StagingStore,
  options: ExecuteGovStagingSubmitOptions,
  db: Awaited<ReturnType<typeof getOpsDatabase>> | undefined,
  prior: ReturnType<typeof loadOperationRow> | undefined,
  opKey: string
): Promise<ManagedBatchStagedRecord> {
  if (await store.findByIdempotencyKey(header)) {
    throw new Error("staging record appeared under lock");
  }
  const parsed = validateManagedRequest(rawArgs, header) as unknown as {
    bundle: PublishV1Payload;
    overlays: Record<string, string>;
    wiki_contents: Record<string, string>;
  };
  if (prior && prior.planDigest !== input.request_digest) {
    throw new Error("pending digest mismatch");
  }
  const now = (options.deps?.now ?? (() => new Date()))();
  const batchId = prior?.planId ?? (options.deps?.generateBatchId ?? defaultGenerateBatchId)(now);
  const iso = now.toISOString();
  const managedAt = utcSecondStamp(now);
  if (db && !prior) {
    upsertOperationRow(db, {
      operationKey: opKey,
      toolName: GOV_STAGING_SUBMIT_TOOL,
      actor: identity.userId,
      delegatedFrom: null,
      planId: batchId,
      planDigest: input.request_digest,
      status: "pending",
      attempt: 1,
      execSet: [batchId],
      groupIds: [],
      result: null,
      plan: { batchId }
    });
  }
  const metadata: ManagedBatchStagedRecord = {
    batch_id: batchId,
    org_id: input.org_id,
    environment: input.environment,
    product_id: input.product_id,
    revision_id: input.revision_id,
    idempotency_key: input.idempotency_key,
    publish_id: input.publish_id,
    receipt_id: input.receipt_id,
    run_id: input.run_id,
    snapshot_id: input.snapshot_id,
    activation: input.activation,
    request_digest: input.request_digest,
    policy_digest: input.policy_digest,
    output_digest: input.output_digest,
    publisher_id: input.publisher_id,
    state: "staged",
    generation: 0,
    state_seq: 0,
    active_receipt_id: null,
    coverage: structuredClone(input.coverage),
    warnings: [...input.warnings],
    row_policy_verified: input.row_policy_verified,
    initiator_id: input.initiator_id,
    service_owners: [...input.service_owners],
    views: input.views.map((view) => ({
      logical_id: view.logical_id,
      name: view.name,
      requires_row_policy: view.requires_row_policy,
      preserved_keys: [...view.preserved_keys]
    })),
    created_at: managedAt,
    updated_at: managedAt
  };
  const record: StagedBatchRecord = {
    batchId,
    idempotencyKey: header,
    publishId: parsed.bundle.publish_id,
    status: "staged",
    createdAt: iso,
    updatedAt: iso,
    submittedBy: identity.userId,
    submittedActorRole: DATA_MODELING_PUBLISHER_GRANT,
    bundle: parsed.bundle,
    stagedOverlayPaths: {},
    stagedWikiPaths: {},
    overlayContents: parsed.overlays,
    wikiContents: parsed.wiki_contents,
    submissionAuditPending: true,
    managedBatch: metadata
  };
  let persisted = await store.saveNewBatch(record);
  if (persisted.submissionAuditPending) {
    await writeStagingSubmissionAudit(identity, persisted, metadata, options);
    if (db) finalizeOperationRow(db, opKey, "succeeded", { batchId });
    persisted = await store.updateBatch({ ...persisted, submissionAuditPending: false });
  }
  return getManagedBatchStagedRecord(persisted) ?? metadata;
}

async function finalizeManagedSubmissionAudit(
  identity: Identity,
  persisted: StagedBatchRecord,
  metadata: ManagedBatchStagedRecord,
  options: ExecuteGovStagingSubmitOptions,
  store: StagingStore,
  db: Awaited<ReturnType<typeof getOpsDatabase>> | undefined,
  opKey: string
): Promise<StagedBatchRecord> {
  await writeStagingSubmissionAudit(identity, persisted, metadata, options);
  if (db) finalizeOperationRow(db, opKey, "succeeded", { batchId: persisted.batchId });
  return store.updateBatch({ ...persisted, submissionAuditPending: false });
}

function stagingFailure(reason: string, message: string): ExecuteGovStagingSubmitResult {
  return { ok: false, category: "governance", reason, message };
}

function stagingDigest(bundle: PublishV1Payload, overlays: Record<string, string>, wikiContents: Record<string, string>): string {
  // Export time changes on retry. Keep the artifact identity and all policy/content fields stable.
  const { exported_at: _exportedAt, evidence_summary, ...artifact } = bundle;
  const { checked_at: _checkedAt, ...gates } = evidence_summary;
  return planDigestOf({ artifact, gates, overlays, wikiContents });
}

async function writeStagingSubmissionAudit(
  identity: Identity,
  persisted: StagedBatchRecord,
  managed: ManagedBatchStagedRecord | undefined,
  options: ExecuteGovStagingSubmitOptions
): Promise<number> {
  const auditWriter =
    options.deps?.recordConfigChange ??
    (await import("../../admin/audit.js")).recordConfigChange;
  const auditId = await auditWriter({
    filePath: `${STAGING_DIR_REL}/batches/${persisted.batchId}/batch.json`,
    changeType: "data_modeling_staging_submit",
    actor: identity.userId,
    actorType: "mcp_control_plane",
    source: "mcp_ops",
    assetKind: "governance",
    operation: "data_modeling_staging_submit",
    writeStatus: "committed",
    idempotencyKey: `staging_submit:${persisted.idempotencyKey}`,
    targetId: persisted.batchId,
    requestId: options.requestId != null ? String(options.requestId) : undefined,
    sessionId: options.lucySessionId ?? null,
    newSummary: {
      submitted_by: identity.userId,
      submitter_role: DATA_MODELING_PUBLISHER_GRANT,
      publish_id: persisted.bundle.publish_id,
      product_id: persisted.bundle.product.id,
      ...(persisted.bundle.product.revision_id
        ? { revision_id: persisted.bundle.product.revision_id }
        : {}),
      views: persisted.bundle.target_storage.views.map((v) => v.name),
      status: persisted.status,
      ...(managed
        ? {
            managed_batch_v1: true,
            org_id: managed.org_id,
            environment: managed.environment,
            receipt_id: managed.receipt_id,
            run_id: managed.run_id,
            snapshot_id: managed.snapshot_id,
            activation: managed.activation,
            request_digest: managed.request_digest,
            policy_digest: managed.policy_digest,
            output_digest: managed.output_digest,
            coverage: managed.coverage,
            warnings: managed.warnings,
            generation: managed.generation,
            state_seq: managed.state_seq
          }
        : {})
    }
  });
  if (auditId === undefined) throw new Error("Missing staging audit receipt");
  return auditId;
}

async function persistSubmission(
  identity: Identity,
  store: StagingStore,
  normalizedKey: string,
  bundle: PublishV1Payload,
  overlays: Record<string, string>,
  wikiContents: Record<string, string>,
  options: ExecuteGovStagingSubmitOptions
): Promise<ExecuteGovStagingSubmitResult> {
  // Persist the claim before any file effect. A crash can leave a pending operation,
  // which the same actor can resume using the same batch ID and exact artifact.
  const db = options.deps?.store ? undefined : await getOpsDatabase();
  const key = operationKey(normalizedKey, GOV_STAGING_SUBMIT_TOOL);
  const digest = stagingDigest(bundle, overlays, wikiContents);
  const prior = db && loadOperationRow(db, key);
  const existing = await store.findByIdempotencyKey(normalizedKey);
  if (existing && isManagedBatchStagedRecord(existing)) {
    return stagingFailure(
      "managed_batch_idempotency_conflict",
      "Idempotency key belongs to a managed batch and cannot use legacy staging."
    );
  }
  if ((prior && prior.actor !== identity.userId) || (existing && existing.submittedBy !== identity.userId)) {
    return stagingFailure("ops_idempotency_actor_mismatch", "Idempotency key belongs to another actor.");
  }
  if ((prior && prior.planDigest !== digest) ||
      (existing && stagingDigest(existing.bundle, existing.overlayContents, existing.wikiContents) !== digest)) {
    return stagingFailure("ops_idempotency_conflict", "Idempotency key belongs to a different artifact.");
  }
  if (prior && ((existing && prior.planId !== existing.batchId) || (!existing && prior.status !== "pending"))) {
    return stagingFailure("ops_state_corrupt", "The staging record requires recovery.");
  }

  const now = (options.deps?.now ?? (() => new Date()))();
  const batchId = prior?.planId ?? existing?.batchId ?? (options.deps?.generateBatchId ?? defaultGenerateBatchId)(now);
  const ts = now.toISOString();
  if (db && !prior) {
    upsertOperationRow(db, {
      operationKey: key, toolName: GOV_STAGING_SUBMIT_TOOL, actor: identity.userId,
      delegatedFrom: null, planId: batchId, planDigest: digest, status: "pending",
      attempt: 1, execSet: [batchId], groupIds: [], result: null, plan: { batchId }
    });
  }
  let persisted = existing ?? await store.saveNewBatch({
    batchId, idempotencyKey: normalizedKey, publishId: bundle.publish_id, status: "staged",
    createdAt: ts, updatedAt: ts, submittedBy: identity.userId,
    submittedActorRole: DATA_MODELING_PUBLISHER_GRANT, bundle,
    stagedOverlayPaths: {}, stagedWikiPaths: {}, overlayContents: overlays, wikiContents,
    submissionAuditPending: true
  });

  // Retry the idempotent D8 write after a crash between staging and terminal audit.
  if (db ? prior?.status !== "succeeded" : persisted.submissionAuditPending) {
    await writeStagingSubmissionAudit(identity, persisted, undefined, options);
    if (db) finalizeOperationRow(db, key, "succeeded", { batchId });
  }
  if (persisted.submissionAuditPending) {
    persisted = await store.updateBatch({ ...persisted, submissionAuditPending: false });
  }

  if (!existing && persisted.status === "staged") {
    const { registerModeledProductFromBatch } = await import("./freshness-cache.js");
    registerModeledProductFromBatch(persisted);
  }
  return {
    ok: true,
    batchId: persisted.batchId,
    status: persisted.status,
    deduplicated: Boolean(existing),
    publishId: persisted.publishId,
    idempotencyKey: persisted.idempotencyKey,
    stagedViews: bundle.target_storage.views.map((v) => v.name),
    batch: persisted
  };
}

// ─── Lineage & L25-14 Row-Policy Prefill (SC-06, SC-07) ─────────────────────

export interface MatchedUpstreamRole {
  roleId: string;
  matchedTables: string[];
  rowAccess: "all" | "scoped" | "unspecified";
  templateName?: string;
  predicateFields: string[];
}

export interface SuggestedRowPolicyPreview {
  roleId: string;
  templateName?: string;
  preservedKeys: string[];
  suggestedSelector: {
    schema: string;
    names: string[];
    row_access: "scoped";
    row_policy:
      | { template: string }
      | { predicates: Array<{ field: string; op: string; values: string[] }> };
  };
}

export interface ViewAclPrefillItem {
  viewName: string;
  schema: string;
  upstreamLineage: string[];
  requiresRowPolicy: boolean;
  preservedKeys: string[];
  inheritedFromTables: string[];
  waiver: PublishV1Waiver | null;
  requiresHardGate: boolean;
  matchedUpstreamRoles: MatchedUpstreamRole[];
  matchedTemplates: string[];
  suggestedRowPolicies: SuggestedRowPolicyPreview[];
}

export interface StagingAclPrefillResult {
  batchId: string;
  publishId: string;
  productId: string;
  hasRowPolicyAlert: boolean;
  views: ViewAclPrefillItem[];
}

function normalizeTableRef(raw: string): { schema?: string; table: string; full: string } {
  const cleaned = raw.trim().toLowerCase();
  const parts = cleaned.split(".");
  if (parts.length >= 2) {
    const table = parts[parts.length - 1];
    const schema = parts[parts.length - 2];
    return { schema, table, full: `${schema}.${table}` };
  }
  return { table: cleaned, full: cleaned };
}

function extractPredicateFields(rowPolicy: unknown): { templateName?: string; fields: string[] } {
  if (!isPlainObject(rowPolicy)) return { fields: [] };
  const templateName = typeof rowPolicy.template === "string" && rowPolicy.template.trim()
    ? rowPolicy.template.trim()
    : undefined;
  const fields = new Set<string>();
  if (Array.isArray(rowPolicy.predicates)) {
    for (const pred of rowPolicy.predicates) {
      if (isPlainObject(pred) && typeof pred.field === "string" && pred.field.trim()) {
        fields.add(pred.field.trim());
      }
    }
  }
  return { ...(templateName ? { templateName } : {}), fields: [...fields].sort() };
}

function extractTemplateFields(templateDef: unknown): string[] {
  if (!isPlainObject(templateDef)) return [];
  const fields = new Set<string>();
  const preds = Array.isArray(templateDef.predicates) ? templateDef.predicates : [];
  for (const pred of preds) {
    if (isPlainObject(pred) && typeof pred.field === "string" && pred.field.trim()) {
      fields.add(pred.field.trim());
    }
  }
  return [...fields].sort();
}

function selectorMatchesTable(
  selector: { schema?: string; names?: string[]; prefix?: string },
  ref: { schema?: string; table: string; full: string }
): boolean {
  if (selector.schema && ref.schema && selector.schema.trim().toLowerCase() !== ref.schema) {
    return false;
  }
  if (Array.isArray(selector.names) && selector.names.length > 0) {
    return selector.names.some((name) => {
      const n = name.trim().toLowerCase();
      return n === "*" || n === ref.table || n === ref.full;
    });
  }
  if (typeof selector.prefix === "string" && selector.prefix.trim()) {
    return ref.table.startsWith(selector.prefix.trim().toLowerCase());
  }
  return false;
}

/**
 * Computes upstream lineage role matches and `L25-14` row-policy template prefill
 * suggestions for a staged batch (SC-06, SC-07).
 */
export function buildStagingAclPrefill(
  batch: StagedBatchRecord,
  existingAccessConfig: AccessConfigWithTemplates
): StagingAclPrefillResult {
  const roles = existingAccessConfig.roles ?? {};
  const templates = existingAccessConfig.row_policy_templates ?? {};
  const templateFieldIndex = new Map<string, string[]>();
  for (const [tplName, tplDef] of Object.entries(templates)) {
    templateFieldIndex.set(tplName, extractTemplateFields(tplDef));
  }

  const targetSchema = batch.bundle.target_storage.schema;
  const views: ViewAclPrefillItem[] = batch.bundle.target_storage.views.map((view) => {
    const rpi = view.row_policy_inheritance;
    const upstreamSet = [...new Set([...view.upstream_lineage, ...rpi.inherited_from_tables])];
    const upstreamRefs = upstreamSet.map((t) => ({ raw: t, norm: normalizeTableRef(t) }));
    const preservedKeys = [...new Set(rpi.preserved_keys.map((k) => k.trim()).filter(Boolean))];
    const preservedLower = new Set(preservedKeys.map((k) => k.toLowerCase()));

    const matchedUpstreamRoles: MatchedUpstreamRole[] = [];
    const matchedTemplateSet = new Set<string>();

    // Match templates whose predicates cover any preserved_key
    for (const [tplName, fields] of templateFieldIndex.entries()) {
      if (
        preservedLower.size > 0 &&
        fields.some((f) => preservedLower.has(f.toLowerCase()))
      ) {
        matchedTemplateSet.add(tplName);
      }
    }

    for (const roleId of Object.keys(roles).sort()) {
      const role = roles[roleId];
      const selectors = role?.allow?.tableSelectors;
      if (!Array.isArray(selectors)) continue;

      const matchedTables = new Set<string>();
      let rowAccess: "all" | "scoped" | "unspecified" = "unspecified";
      let templateName: string | undefined;
      const predicateFields = new Set<string>();

      for (const sel of selectors) {
        const hitRefs = upstreamRefs.filter((u) => selectorMatchesTable(sel, u.norm));
        if (hitRefs.length === 0) continue;
        for (const hit of hitRefs) matchedTables.add(hit.raw);
        if (sel.row_access === "scoped") {
          rowAccess = "scoped";
        } else if (sel.row_access === "all" && rowAccess !== "scoped") {
          rowAccess = "all";
        }
        const extracted = extractPredicateFields(sel.row_policy);
        if (extracted.templateName) {
          templateName = extracted.templateName;
          matchedTemplateSet.add(extracted.templateName);
          for (const f of templateFieldIndex.get(extracted.templateName) ?? []) {
            predicateFields.add(f);
          }
        }
        for (const f of extracted.fields) {
          predicateFields.add(f);
        }
      }

      if (matchedTables.size > 0) {
        matchedUpstreamRoles.push({
          roleId,
          matchedTables: [...matchedTables].sort(),
          rowAccess,
          ...(templateName ? { templateName } : {}),
          predicateFields: [...predicateFields].sort()
        });
      }
    }

    const requiresHardGate = requiresRowPolicyGate(rpi);
    const matchedTemplates = [...matchedTemplateSet].sort();
    const suggestedRowPolicies: SuggestedRowPolicyPreview[] = [];

    if (requiresHardGate) {
      const candidateRoles = matchedUpstreamRoles.filter((r) => r.rowAccess === "scoped");
      const rolesForSuggestion = candidateRoles.length > 0 ? candidateRoles : matchedUpstreamRoles;
      for (const matchedRole of rolesForSuggestion) {
        const chosenTemplate = matchedRole.templateName ?? matchedTemplates[0];
        suggestedRowPolicies.push({
          roleId: matchedRole.roleId,
          ...(chosenTemplate ? { templateName: chosenTemplate } : {}),
          preservedKeys,
          suggestedSelector: {
            schema: targetSchema,
            names: [view.name],
            row_access: "scoped",
            row_policy: chosenTemplate
              ? { template: chosenTemplate }
              : {
                  predicates: preservedKeys.map((key) => ({
                    field: key,
                    op: "in",
                    values: ["<configure_allowed_values>"]
                  }))
                }
          }
        });
      }
    }

    return {
      viewName: view.name,
      schema: targetSchema,
      upstreamLineage: view.upstream_lineage,
      requiresRowPolicy: requiresHardGate,
      preservedKeys,
      inheritedFromTables: rpi.inherited_from_tables,
      waiver: rpi.waiver ?? null,
      requiresHardGate,
      matchedUpstreamRoles,
      matchedTemplates,
      suggestedRowPolicies
    };
  });

  return {
    batchId: batch.batchId,
    publishId: batch.publishId,
    productId: batch.bundle.product.id,
    hasRowPolicyAlert: views.some((v) => v.requiresHardGate),
    views
  };
}

// ─── Anti-Laundering Hard Gate & Approval (SC-08, SC-09, SC-10) ─────────────

export interface ApprovalRowPolicyConfig {
  template?: string;
  predicates?: Array<{ field: string; op?: string; values?: unknown[] }>;
}

export interface StagingApprovalInput {
  targetRoles: string[];
  rowPoliciesByView?: Record<string, ApprovalRowPolicyConfig>;
  waiverConfirmed?: boolean;
  waiverReason?: string;
}

export interface HardGateBlockedView {
  viewName: string;
  missingPreservedKeys: string[];
  targetRoles: string[];
  blockReason?: "missing_row_policy_coverage" | "no_target_roles";
}

export type RowPolicyHardGateDecision =
  | {
      allowed: true;
      waiverUsed: boolean;
      waiverReason?: string;
    }
  | {
      allowed: false;
      code: "row_policy_hard_gate_blocked";
      message: string;
      blockedViews: HardGateBlockedView[];
    };

/**
 * Anti-laundering hard gate (SC-08):
 * Blocks granting a view with active row-policy obligations
 * to business roles unless `rowPoliciesByView[view.name]` covers all `preserved_keys`, OR
 * the administrator supplies an explicit waiver confirmation (`waiverConfirmed: true` + non-empty `waiverReason`).
 */
export function evaluateApprovalRowPolicyGate(
  batch: StagedBatchRecord,
  approval: StagingApprovalInput,
  existingAccessConfig: AccessConfigWithTemplates
): RowPolicyHardGateDecision {
  const targetRoles = (approval.targetRoles ?? []).map((r) => r.trim()).filter(Boolean);
  // Never let an empty targetRoles list bypass the hard gate: settlement still writes
  // `enabled_tables`, so a protected view without an explicit role grant or waiver must
  // be blocked (wildcard table selectors could otherwise expose it without row policy).

  const templates = existingAccessConfig.row_policy_templates ?? {};
  const blockedViews: HardGateBlockedView[] = [];

  for (const view of batch.bundle.target_storage.views) {
    const rpi = view.row_policy_inheritance;
    if (!requiresRowPolicyGate(rpi)) continue;

    const requiredKeys = rpi.preserved_keys.map((k) => k.trim()).filter(Boolean);
    const configured = approval.rowPoliciesByView?.[view.name];
    const coveredFields = new Set<string>();

    if (configured) {
      if (typeof configured.template === "string" && configured.template.trim()) {
        const tplFields = extractTemplateFields(templates[configured.template.trim()]);
        for (const f of tplFields) coveredFields.add(f.toLowerCase());
      }
      if (Array.isArray(configured.predicates)) {
        for (const pred of configured.predicates) {
          if (typeof pred.field === "string" && pred.field.trim()) {
            coveredFields.add(pred.field.trim().toLowerCase());
          }
        }
      }
    }

    const missingKeys = requiredKeys.filter((k) => !coveredFields.has(k.toLowerCase()));
    const missingAnyPolicy = requiredKeys.length === 0 && coveredFields.size === 0;
    const hasNoTargetRoles = targetRoles.length === 0;
    if (missingKeys.length > 0 || missingAnyPolicy || hasNoTargetRoles) {
      blockedViews.push({
        viewName: view.name,
        missingPreservedKeys: missingKeys,
        targetRoles,
        blockReason: hasNoTargetRoles ? "no_target_roles" : "missing_row_policy_coverage"
      });
    }
  }

  if (blockedViews.length === 0) {
    return { allowed: true, waiverUsed: false };
  }

  if (approval.waiverConfirmed === true && typeof approval.waiverReason === "string" && approval.waiverReason.trim().length > 0) {
    return {
      allowed: true,
      waiverUsed: true,
      waiverReason: approval.waiverReason.trim()
    };
  }

  const viewNames = blockedViews.map((v) => v.viewName).join(", ");
  const noRolesHint =
    targetRoles.length === 0
      ? " targetRoles is empty: resolve at least one target business role so the row policy can be enforced, or provide an explicit waiver confirmation and reason."
      : "";
  return {
    allowed: false,
    code: "row_policy_hard_gate_blocked",
    message: `Row-policy anti-laundering hard gate blocked approval for view(s): ${viewNames}. Configure row policy covering preserved_keys or provide an explicit waiver confirmation and reason.${noRolesHint}`,
    blockedViews
  };
}

export class StagingSettlementError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "StagingSettlementError";
    this.code = code;
  }
}

const SAFE_ASSET_SEGMENT_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

async function atomicWriteUtf8(targetPath: string, content: string): Promise<void> {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, content, "utf8");
  await rename(tmpPath, targetPath);
}

/**
 * Real production publish settlement & Spec 191 execution-layer reload for
 * approved staged batches (SC-09). Never returns fake `reloaded: true`:
 * 1. Resolves target connection in `ktx.yaml` (fails closed if missing).
 * 2. Writes overlay YAMLs to `config/semantic-layer/<conn>/<view>.yaml` and
 *    Wiki drafts to `config/wiki/<file>.md` atomically (async fs/promises).
 * 3. Updates `ktx.yaml` `connections.<conn>.enabled_tables` via `writeKtxYaml`.
 * 4. Applies target role grants & configured `L25-14` row policies to
 *    `access.yaml` via `writeAccessYaml` and requires `status === "committed"`.
 * 5. Triggers Spec 191 `reloadExecutionRuntime` when supervisor channel is
 *    available (failing closed if reload fails), or marks execution runtime
 *    pending and honestly reports `reloaded: false` when no reload channel is
 *    attached.
 */
interface SettlementFileSnapshot {
  readonly path: string;
  readonly existed: boolean;
  readonly content: string;
}

// MySQL and native PostgreSQL products arrive after the warehouse view exists. Only the
// connection's catalog can establish physical columns for the ACL source map.
async function preparePhysicalViews(
  projectRoot: string, connectionId: string, batch: StagedBatchRecord, manifest: SettlementFileSnapshot
) {
  const { schema, views } = batch.bundle.target_storage;
  const { previewSchemaStructure } = await import("../../schema-structure.js");
  const preview = await previewSchemaStructure(projectRoot, connectionId, schema, {
    tables: views.map(view => view.name), mode: "per-table", requestTimeoutMs: 15_000
  });
  function mismatch(): never {
    throw new StagingSettlementError("staging_settlement_schema_mismatch",
      "Published views must match the connection's physical columns and source names.");
  }
  if (preview.rejections?.length || preview.deferred?.length || preview.downgraded.length) mismatch();
  const scanned = parseYaml(preview.yaml)?.tables;
  if (!isPlainObject(scanned) || Object.keys(scanned).length !== views.length) mismatch();
  const doc = parseDocument(manifest.existed ? manifest.content : "tables: {}");
  if (doc.errors.length || !isMap(doc.get("tables", true))) mismatch();
  const overlays = new Map<string, string>();
  let changed = false;
  for (const view of views) {
    const table = scanned[view.name];
    const physical = schema + "." + view.name;
    if (!isPlainObject(table) || table.table !== physical || !Array.isArray(table.columns) || !table.columns.length) mismatch();
    const expected = new Map<string, string>();
    for (const col of table.columns) {
      if (!isPlainObject(col) || typeof col.name !== "string" || typeof col.type !== "string" || expected.has(col.name)) mismatch();
      expected.set(col.name, col.type);
    }
    const key = ["tables", view.name];
    if (doc.hasIn(key)) {
      // Preserve annotations and refuse to replace a conflicting binding.
      const node = doc.getIn(key, true);
      if (!isMap(node)) mismatch();
      const existing = node.toJSON();
      if (existing?.table !== physical || !Array.isArray(existing.columns)
          || existing.columns.length !== expected.size
          || !table.columns.every(c => existing.columns.some((old: typeof c) => old.name === c.name && old.type === c.type))) mismatch();
    } else {
      doc.setIn(key, table);
      changed = true;
    }
    const overlay = parseYaml(batch.overlayContents[view.overlay_file]);
    // Full MySQL sources may carry their physical binding. Never trust it
    // over the catalog. KTX split overlays inherit the manifest binding.
    if (schema && batch.bundle.target_storage.engine.toLowerCase() === "mysql" && overlay?.table === physical) {
      delete overlay.table;
    }
    if (overlay?.name !== view.name || overlay.table !== undefined || !Array.isArray(overlay.columns)
        || overlay.column_overrides !== undefined) mismatch();
    const derived = [], overrides = [];
    for (const col of overlay.columns) {
      if (!isPlainObject(col) || typeof col.name !== "string") mismatch();
      if (typeof col.expr === "string" && col.expr.trim() && !table.columns.some(c => c.name === col.name)) {
        derived.push(col);
      } else {
        if (col.expr !== undefined || !expected.has(col.name) || expected.get(col.name) !== col.type) mismatch();
        expected.delete(col.name);
        // KTX gets type from the manifest and rejects it on a column override.
        const override = { ...col };
        delete override.type;
        if (Object.keys(override).length > 1) overrides.push(override);
      }
    }
    if (expected.size) mismatch();
    if (overrides.length) overlay.column_overrides = overrides;
    if (derived.length) overlay.columns = derived;
    else delete overlay.columns;
    overlays.set(view.name, stringify(overlay));
  }
  return { overlays, manifestYaml: changed ? doc.toString() : null };
}

async function snapshotFileForRollback(targetPath: string): Promise<SettlementFileSnapshot> {
  try {
    const content = await readFile(targetPath, "utf8");
    return { path: targetPath, existed: true, content };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { path: targetPath, existed: false, content: "" };
    }
    throw err;
  }
}

/** Records whether each ancestor directory existed before settlement so rollback only prunes dirs it created. */
async function recordSettlementDirExistence(
  targetPath: string,
  projectRoot: string,
  known: Map<string, boolean>
): Promise<void> {
  const root = path.resolve(projectRoot);
  let dir = path.dirname(path.resolve(targetPath));
  while (dir !== root && dir.startsWith(`${root}${path.sep}`)) {
    if (!known.has(dir)) {
      try {
        await stat(dir);
        known.set(dir, true);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          known.set(dir, false);
        } else {
          throw err;
        }
      }
    }
    dir = path.dirname(dir);
  }
}

async function restoreSettlementFileSnapshots(
  snapshots: readonly SettlementFileSnapshot[],
  dirExistedBefore: ReadonlyMap<string, boolean>,
  projectRoot: string
): Promise<string[]> {
  const failures: string[] = [];
  const root = path.resolve(projectRoot);
  for (const snap of [...snapshots].reverse()) {
    try {
      if (snap.existed) {
        await atomicWriteUtf8(snap.path, snap.content);
        continue;
      }
      await rm(snap.path, { force: true });
      let dir = path.dirname(path.resolve(snap.path));
      while (
        dir !== root &&
        dir.startsWith(`${root}${path.sep}`) &&
        dirExistedBefore.get(dir) === false
      ) {
        try {
          await rmdir(dir);
        } catch {
          break;
        }
        dir = path.dirname(dir);
      }
    } catch (err) {
      failures.push(`${snap.path}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return failures;
}

/**
 * Real production publish settlement & Spec 191 execution-layer reload for
 * approved staged batches (SC-09). Never returns fake `reloaded: true`:
 * 1. Resolves target connection in `ktx.yaml` (fails closed if missing).
 * 2. Writes overlay YAMLs to `config/semantic-layer/<conn>/<view>.yaml` and
 *    Wiki drafts to `config/wiki/<file>.md` atomically (async fs/promises).
 * 3. Updates `ktx.yaml` `connections.<conn>.enabled_tables` via `writeKtxYaml`.
 * 4. Applies target role grants & configured `L25-14` row policies to
 *    `access.yaml` via `writeAccessYaml` and requires `status === "committed"`.
 * 5. Triggers Spec 191 `reloadExecutionRuntime` when supervisor channel is
 *    available (failing closed if reload fails), or marks execution runtime
 *    pending and honestly reports `reloaded: false` when no reload channel is
 *    attached.
 *
 * Any failure mid-settlement restores every previously written asset (overlay /
 * wiki content, `ktx.yaml` enabled_tables, committed `access.yaml` config) and
 * removes newly created files/directories so no partial publish residue remains.
 */
export async function defaultSettleAndReloadStagingBatch(args: {
  batch: StagedBatchRecord;
  approval: StagingApprovalInput;
  adminActor: string;
  projectRoot?: string;
  requestId?: string;
  sessionId?: string | null;
  settledAt: string;
  lockHeld?: boolean;
}): Promise<StagedBatchSettlement> {
  const { batch, approval, adminActor, settledAt } = args;
  if (isManagedBatchStagedRecord(batch)) {
    throw new StagingSettlementError(
      MANAGED_BATCH_APPROVAL_BARRIER_CODE,
      "Managed batches cannot use ordinary publish settlement."
    );
  }
  const projectMod = await import("../../project.js");
  const projectRoot = args.projectRoot ?? (await projectMod.resolveProjectRoot());
  const project = await projectMod.readProject(projectRoot);

  const storage = batch.bundle.target_storage;
  const requestedConnId =
    typeof (storage as { connection_id?: unknown }).connection_id === "string"
      ? String((storage as { connection_id?: string }).connection_id).trim()
      : "";
  const normalizeEngineLabel = (raw: string): string => {
    const v = raw.trim().toLowerCase();
    return v === "postgresql" || v === "pg" ? "postgres" : v;
  };
  const normalizedTargetEngine = normalizeEngineLabel(storage.engine);
  const connectionEngineLabel = (c: (typeof project.connections)[number]): string =>
    normalizeEngineLabel(String(c.engine ?? (c as { driver?: unknown }).driver ?? ""));
  let matchedConn: (typeof project.connections)[number] | undefined;
  if (requestedConnId) {
    matchedConn = project.connections.find((c) => c.id === requestedConnId);
    if (!matchedConn) {
      throw new StagingSettlementError(
        "staging_settlement_connection_not_found",
        `Requested connection_id "${requestedConnId}" was not found in ktx.yaml.`
      );
    }
    if (normalizedTargetEngine !== connectionEngineLabel(matchedConn)) {
      throw new StagingSettlementError(
        "staging_settlement_connection_engine_mismatch",
        `Requested connection_id "${requestedConnId}" does not match target_storage.engine "${storage.engine}".`
      );
    }
  } else {
    const candidates = project.connections.filter(
      (c) => connectionEngineLabel(c) === normalizedTargetEngine
    );
    if (candidates.length === 0) {
      throw new StagingSettlementError(
        "staging_settlement_connection_not_found",
        `No matching connection found in ktx.yaml for engine "${storage.engine}".`
      );
    }
    if (candidates.length > 1) {
      throw new StagingSettlementError(
        "staging_settlement_ambiguous_connection",
        `Multiple connections match engine "${storage.engine}" (${candidates
          .map((c) => c.id)
          .sort()
          .join(", ")}); set target_storage.connection_id explicitly.`
      );
    }
    matchedConn = candidates[0];
  }
  const connectionId = matchedConn.id;
  if (!SAFE_ASSET_SEGMENT_RE.test(connectionId)) {
    throw new StagingSettlementError(
      "staging_settlement_invalid_connection_id",
      `Unsafe connection id "${connectionId}" for semantic-layer overlay write.`
    );
  }
  for (const view of storage.views) {
    if (!SAFE_ASSET_SEGMENT_RE.test(view.name)) {
      throw new StagingSettlementError(
        "staging_settlement_invalid_view_name",
        `Unsafe view name "${view.name}" for semantic-layer overlay write.`
      );
    }
  }

  const { resolveContentPaths } = await import("../../paths.js");
  const paths = await resolveContentPaths(projectRoot);
  const fileSnapshots: SettlementFileSnapshot[] = [];
  const dirExistedBefore = new Map<string, boolean>();
  const trackFileForRollback = async (targetPath: string): Promise<void> => {
    if (!fileSnapshots.some((snap) => snap.path === targetPath)) {
      await recordSettlementDirExistence(targetPath, projectRoot, dirExistedBefore);
      fileSnapshots.push(await snapshotFileForRollback(targetPath));
    }
  };
  let ktxRollback: (() => Promise<void>) | undefined;
  let accessRollback: (() => Promise<void>) | undefined;
  const rollbackSettlement = async (): Promise<string[]> => {
    const failures: string[] = [];
    if (accessRollback) {
      try {
        await accessRollback();
      } catch (err) {
        failures.push(`access.yaml: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (ktxRollback) {
      try {
        await ktxRollback();
      } catch (err) {
        failures.push(`ktx.yaml: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    failures.push(
      ...(await restoreSettlementFileSnapshots(fileSnapshots, dirExistedBefore, projectRoot))
    );
    return failures;
  };

  try {
    let prepared: Map<string, string> | undefined;
    const runtimeTargets = new Set<string>();
    if (normalizedTargetEngine === "mysql" || (batch.bundle.product.revision_id && normalizedTargetEngine === "postgres")) {
      if (!SAFE_ASSET_SEGMENT_RE.test(storage.schema)) {
        throw new StagingSettlementError("staging_settlement_invalid_schema", "Invalid schema name.");
      }
      const manifestPath = path.join(paths.semanticLayer, connectionId, "_schema", storage.schema + ".yaml");
      runtimeTargets.add(manifestPath);
      const manifest = await snapshotFileForRollback(manifestPath);
      const plan = await preparePhysicalViews(projectRoot, connectionId, batch, manifest);
      prepared = plan.overlays;
      if (plan.manifestYaml) {
        await recordSettlementDirExistence(manifestPath, projectRoot, dirExistedBefore);
        fileSnapshots.push(manifest);
        await atomicWriteUtf8(manifestPath, plan.manifestYaml);
      }
    }
    // 1. Write semantic-layer overlays atomically
    for (const view of storage.views) {
      const overlayContent = prepared?.get(view.name) ?? batch.overlayContents[view.overlay_file];
      if (typeof overlayContent === "string" && overlayContent.trim().length > 0) {
        const overlayPath = path.join(
          paths.semanticLayer,
          connectionId,
          `${view.name}.yaml`
        );
        await trackFileForRollback(overlayPath);
        await atomicWriteUtf8(overlayPath, overlayContent);
      }
    }

    // 2. Write wiki drafts atomically
    for (const wf of batch.bundle.wiki_files ?? []) {
      const wikiContent = batch.wikiContents[wf.path];
      if (typeof wikiContent === "string" && wikiContent.trim().length > 0) {
        const base = path.basename(wf.path).replace(/[^A-Za-z0-9._-]/g, "_");
        if (!base || base === "." || base === "..") continue;
        const wikiPath = path.join(paths.wiki, base);
        await trackFileForRollback(wikiPath);
        await atomicWriteUtf8(wikiPath, wikiContent);
      }
    }

    if (prepared) {
      // KTX reads the runtime mirror, not the authoring tree. Keep its previous
      // bytes in the same rollback set, including files absent before approval.
      for (const snap of fileSnapshots) runtimeTargets.add(snap.path);
      const relative = [...runtimeTargets].map(file => path.relative(paths.configDir, file).replaceAll("\\", "/"));
      for (const target of relative) await trackFileForRollback(path.join(projectRoot, target));
      const { syncRuntimeMirrorTargets } = await import("../../semantic-recovery-journal.js");
      await syncRuntimeMirrorTargets(projectRoot, relative);
      for (const target of relative) {
        const actual = await readFile(path.join(projectRoot, target));
        if (!actual.equals(await readFile(path.join(paths.configDir, target)))) {
          throw new StagingSettlementError("staging_settlement_mirror_failed", "Runtime content differs from the approved assets.");
        }
      }
      const { validateSource } = await import("../../ktx.js");
      for (const view of storage.views) {
        const result = await validateSource(projectRoot, connectionId, storage.schema, view.name, undefined, { mirrorPrepared: true });
        if (!result.ok) {
          throw new StagingSettlementError("staging_settlement_overlay_invalid", "The execution engine rejected the staged semantic source.");
        }
      }
    }

    // 3. Update ktx.yaml enabled_tables via writeKtxYaml (holds write lock + display barrier)
    const publishedTables = storage.views.map((v) => `${storage.schema}.${v.name}`);
    let previousEnabledTables: string[] | undefined;
    let hadEnabledTables = false;
    await projectMod.writeKtxYaml(projectRoot, (doc) => {
      const conns = doc.get("connections", true) as {
        get?: (key: string, keep?: boolean) => unknown;
      } | null;
      const connNode = conns?.get?.(connectionId, true) as {
        get?: (key: string, keep?: boolean) => unknown;
        set?: (key: string, value: unknown) => void;
      } | null;
      if (!connNode || typeof connNode.get !== "function" || typeof connNode.set !== "function") {
        throw new StagingSettlementError(
          "staging_settlement_connection_not_found",
          `Connection "${connectionId}" missing from ktx.yaml document during settlement.`
        );
      }
      const existingRaw = connNode.get("enabled_tables", false);
      hadEnabledTables = existingRaw !== undefined;
      const existingList: string[] = Array.isArray(existingRaw)
        ? existingRaw.map((item) => String(item))
        : existingRaw && typeof (existingRaw as { toJSON?: () => unknown }).toJSON === "function"
          ? (((existingRaw as { toJSON: () => unknown }).toJSON() as unknown[]) ?? []).map((item) =>
              String(item)
            )
          : [];
      previousEnabledTables = [...existingList];
      const merged = Array.from(new Set([...existingList, ...publishedTables]));
      connNode.set("enabled_tables", merged);
    }, { lockHeld: args.lockHeld });
    ktxRollback = async (): Promise<void> => {
      if (previousEnabledTables === undefined) return;
      const restoreList = [...previousEnabledTables];
      const restoreKey = hadEnabledTables;
      await projectMod.writeKtxYaml(projectRoot, (doc) => {
        const conns = doc.get("connections", true) as {
          get?: (key: string, keep?: boolean) => unknown;
        } | null;
        const connNode = conns?.get?.(connectionId, true) as {
          set?: (key: string, value: unknown) => void;
          delete?: (key: string) => boolean;
        } | null;
        if (!connNode) return;
        if (restoreKey) {
          connNode.set?.("enabled_tables", restoreList);
        } else if (typeof connNode.delete === "function") {
          connNode.delete("enabled_tables");
        }
      }, { lockHeld: args.lockHeld });
    };

    // 4. Persist target role grants & L25-14 row policies to access.yaml via writeAccessYaml
    if (approval.targetRoles.length > 0) {
      const accessConfigMod = await import("../../admin/access-config.js");
      const accessFile = await accessConfigMod.readAccessYaml(projectRoot);
      const originalAccessConfig = JSON.parse(JSON.stringify(accessFile.config)) as typeof accessFile.config;
      const roles = accessFile.config.roles ?? {};
      for (const roleName of approval.targetRoles) {
        const role = roles[roleName];
        if (!Object.hasOwn(roles, roleName) || !role) {
          throw new StagingSettlementError(
            "staging_settlement_role_not_found",
            `Target role "${roleName}" does not exist in access.yaml.`
          );
        }
        role.allow = role.allow ?? {};
        const selectors = Array.isArray(role.allow.tableSelectors)
          ? [...role.allow.tableSelectors]
          : [];

        for (const view of storage.views) {
          const rpInput = approval.rowPoliciesByView?.[view.name];
          const rowPolicy =
            rpInput && (rpInput.template || (rpInput.predicates && rpInput.predicates.length > 0))
              ? {
                  ...(rpInput.template ? { template: rpInput.template } : {}),
                  ...(rpInput.predicates && rpInput.predicates.length > 0
                    ? {
                        predicates: rpInput.predicates.map((p) => {
                          const primitiveValues = Array.isArray(p.values)
                            ? p.values.filter(
                                (v): v is string | number | boolean =>
                                  typeof v === "string" || typeof v === "number" || typeof v === "boolean"
                              )
                            : undefined;
                          return {
                            field: p.field,
                            op: (p.op === "eq" || p.op === "in" || p.op === "not_in" ? p.op : "in") as
                              | "eq"
                              | "in"
                              | "not_in",
                            ...(primitiveValues && primitiveValues.length === 1 && p.op === "eq"
                              ? { value: primitiveValues[0] }
                              : primitiveValues && primitiveValues.length > 0
                                ? { values: primitiveValues }
                                : {})
                          };
                        })
                      }
                    : {})
                }
              : undefined;

          const existingIdx = selectors.findIndex(
            (sel) =>
              "names" in sel &&
              (sel.connection === undefined || sel.connection === connectionId) &&
              sel.schema === storage.schema &&
              sel.names.length === 1 &&
              sel.names[0] === view.name
          );
          const nextSelector = {
            row_access: rowPolicy ? "scoped" as const : "all" as const,
            connection: connectionId,
            schema: storage.schema,
            names: [view.name],
            ...(rowPolicy ? { row_policy: rowPolicy } : {})
          };
          if (existingIdx >= 0) {
            selectors[existingIdx] = nextSelector;
          } else {
            selectors.push(nextSelector);
          }
        }
        role.allow.tableSelectors = selectors;
        roles[roleName] = role;
      }
      accessFile.config.roles = roles;

      const writeResult = await accessConfigMod.writeAccessYaml(
        projectRoot,
        accessFile.config,
        {
          enabled: true,
          expectedVersion: accessFile.version,
          changeType: "data_modeling_staging_access_grant",
          targetId: batch.batchId,
          actor: adminActor,
          actorType: "ui_admin",
          source: "webui",
          assetKind: "publish",
          operation: "data_modeling_staging_approve",
          requestId: args.requestId,
          sessionId: args.sessionId ?? null,
          idempotencyKey: `staging_access:${batch.idempotencyKey}:${adminActor}`
        }
      );
      if (writeResult.status !== "committed" || !writeResult.written) {
        throw new StagingSettlementError(
          "staging_settlement_access_write_failed",
          `Failed to commit access.yaml changes (status=${writeResult.status}).`
        );
      }
      accessRollback = async (): Promise<void> => {
        const rollbackResult = await accessConfigMod.writeAccessYaml(
          projectRoot,
          originalAccessConfig,
          {
            enabled: true,
            changeType: "data_modeling_staging_access_grant_rollback",
            targetId: batch.batchId,
            actor: adminActor,
            actorType: "ui_admin",
            source: "webui",
            assetKind: "publish",
            operation: "data_modeling_staging_approve_rollback",
            requestId: args.requestId,
            sessionId: args.sessionId ?? null,
            idempotencyKey: `staging_access_rollback:${batch.idempotencyKey}:${adminActor}`
          }
        );
        if (rollbackResult.status !== "committed" || !rollbackResult.written) {
          throw new Error(`restore access.yaml failed (status=${rollbackResult.status})`);
        }
      };
    }

    // 5. Trigger Spec 191 execution-layer hot reload (never fabricate reloaded: true)
    const reloadMod = await import("../../admin/mcp-runtime-reload.js");
    const channel = await reloadMod.channelAvailable(projectRoot);
    let reloaded = false;
    if (channel.available) {
      const reloadResult = await reloadMod.reloadExecutionRuntime({ projectRoot });
      if (reloadResult.reloadStatus !== "succeeded") {
        throw new StagingSettlementError(
          "staging_settlement_reload_failed",
          `Execution runtime reload did not succeed (status=${reloadResult.reloadStatus}${reloadResult.detail ? `: ${reloadResult.detail}` : ""}).`
        );
      }
      reloaded = true;
    } else {
      await reloadMod.markExecutionRuntimePending(projectRoot).catch(() => undefined);
      reloaded = false;
    }

    return {
      publishedTables,
      reloaded,
      settledAt
    };
  } catch (err) {
    const failures = await rollbackSettlement();
    if (failures.length === 0) throw err;
    const code = err instanceof StagingSettlementError ? err.code : "staging_settlement_failed";
    const message = err instanceof Error ? err.message : String(err);
    throw new StagingSettlementError(
      "staging_settlement_recovery_required",
      `${code}: ${message} (rollback incomplete: ${failures.join("; ")})`
    );
  }
}

export interface ApproveStagingBatchOptions extends DataModelingConfigOptions {
  adminActor: string;
  projectRoot?: string;
  requestId?: string;
  sessionId?: string | null;
  deps?: {
    store?: StagingStore;
    getAccessConfig?: () => Promise<AccessConfigWithTemplates>;
    settleAndReload?: (args: {
      batch: StagedBatchRecord;
      approval: StagingApprovalInput;
      adminActor: string;
    }) => Promise<StagedBatchSettlement>;
    recordConfigChange?: (input: ConfigChangeInput) => Promise<number | undefined>;
    now?: () => Date;
  };
}

export type ApproveStagingBatchResult =
  | {
      ok: true;
      batch: StagedBatchRecord;
      waiverUsed: boolean;
    }
  | {
      ok: false;
      code: string;
      message: string;
      blockedViews?: HardGateBlockedView[];
    };

/**
 * Approves a staged batch (SC-08, SC-09, SC-10):
 * - Enforces `modules.data_modeling.enabled`
 * - Enforces anti-laundering hard gate
 * - Invokes publish settlement & hot-reload hook (REQ-0147/0148 + Spec 191)
 * - Records D8 dual-actor attribution (`submitted_by` vs `approved_by`) in `config_change_log`
 */
export async function approveStagingBatch(
  batchId: string,
  approval: StagingApprovalInput,
  options: ApproveStagingBatchOptions
): Promise<ApproveStagingBatchResult> {
  if (!isDataModelingEnabled(options)) {
    return {
      ok: false,
      code: "data_modeling_module_disabled",
      message: "Data modeling module is disabled."
    };
  }

  try {
    const commit = () => approveUnderLock(batchId, approval, options);
    if (options.deps?.settleAndReload) return await withKtxYamlWriteLockTimeout(commit);
    return await withOpsWriteLocks({
      projectRoot: options.projectRoot ?? await resolveProjectRoot(),
      publishWindow: true, operationId: batchId
    }, commit);
  } catch (error) {
    return {
      ok: false, code: opsLockFailureCode(error) ?? "staging_approval_write_failed",
      message: "Approval could not be confirmed. Check the batch and recovery state before retrying."
    };
  }
}

async function approveUnderLock(
  batchId: string, approval: StagingApprovalInput, options: ApproveStagingBatchOptions
): Promise<ApproveStagingBatchResult> {
  if (!isDataModelingEnabled(options)) {
    return { ok: false, code: "data_modeling_module_disabled", message: "Data modeling module is disabled." };
  }
  const store = options.deps?.store ?? (await createDefaultStagingStore());
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return {
      ok: false,
      code: "staging_batch_not_found",
      message: `Staged batch "${batchId}" was not found.`
    };
  }
  if (isManagedBatchStagedRecord(batch)) {
    return {
      ok: false,
      code: MANAGED_BATCH_APPROVAL_BARRIER_CODE,
      message:
        "Managed batches cannot use ordinary approval; managed publish approval is not enabled in this release."
    };
  }
  if (batch.status === "approved_published") return finishApprovalAudit(batch, store, options);
  if (batch.status !== "staged" || batch.approvalInFlight) {
    return { ok: false, code: "staging_batch_not_approvable", message: "This batch is rejected or requires settlement recovery." };
  }
  // Older batches predate the file marker. A pending database claim still
  // requires replay by the original submitter before the first settlement.
  const legacyClaim = batch.submissionAuditPending === undefined && !options.deps?.settleAndReload
    ? loadOperationRow(await getOpsDatabase(), operationKey(batch.idempotencyKey, GOV_STAGING_SUBMIT_TOOL))
    : undefined;
  if (batch.submissionAuditPending || (legacyClaim && legacyClaim.status !== "succeeded")) {
    return { ok: false, code: "staging_submission_audit_pending", message: "Retry submission with the original key to recover its audit receipt before approval." };
  }
  if (!completeDrafts(batch.bundle, batch.overlayContents, batch.wikiContents)) {
    return { ok: false, code: "staging_batch_incomplete", message: "Staged drafts do not match the declared files. Submit a complete replacement." };
  }

  const loadAccess =
    options.deps?.getAccessConfig ??
    (async () => (await (await import("../../proxy/identity.js")).getAccessConfig()) as AccessConfigWithTemplates);
  const accessConfig = await loadAccess();

  const gate = evaluateApprovalRowPolicyGate(batch, approval, accessConfig);
  if (!gate.allowed) {
    return {
      ok: false,
      code: gate.code,
      message: gate.message,
      blockedViews: gate.blockedViews
    };
  }

  const now = (options.deps?.now ?? (() => new Date()))();
  const settledAt = now.toISOString();

  const settleAndReload =
    options.deps?.settleAndReload ??
    ((args: { batch: StagedBatchRecord; approval: StagingApprovalInput; adminActor: string }) =>
      defaultSettleAndReloadStagingBatch({
        ...args,
        projectRoot: options.projectRoot,
        requestId: options.requestId,
        sessionId: options.sessionId ?? null,
        settledAt,
        lockHeld: true
      }));

  // A crash after the first effect must not authorize a second publish on replay.
  await store.updateBatch({ ...batch, approvalInFlight: { actor: options.adminActor, startedAt: settledAt } });
  let settlement: StagedBatchSettlement;
  try {
    settlement = await settleAndReload({
      batch,
      approval,
      adminActor: options.adminActor
    });
  } catch (err) {
    const errCode =
      err instanceof StagingSettlementError ? err.code : "staging_settlement_failed";
    const errMessage = err instanceof Error ? err.message : String(err);
    if (errCode !== "staging_settlement_recovery_required") await store.updateBatch(batch);
    try {
      const auditWriter =
        options.deps?.recordConfigChange ??
        (await import("../../admin/audit.js")).recordConfigChange;
      await auditWriter({
        filePath: `${STAGING_DIR_REL}/batches/${batchId}/batch.json`,
        changeType: "data_modeling_staging_approve",
        actor: options.adminActor,
        actorType: "ui_admin",
        source: "webui",
        assetKind: "publish",
        operation: "data_modeling_staging_approve",
        writeStatus: "failed",
        errorReason: `${errCode}: ${errMessage}`,
        idempotencyKey: `staging_approve_fail:${batch.idempotencyKey}:${options.adminActor}`,
        targetId: batchId,
        requestId: options.requestId,
        sessionId: options.sessionId ?? null,
        newSummary: {
          submitted_by: batch.submittedBy,
          approved_by: options.adminActor,
          publish_id: batch.publishId,
          product_id: batch.bundle.product.id,
          reloaded: false
        }
      });
    } catch {
      // Non-fatal in standalone test environments without initialized audit DB
    }
    return {
      ok: false,
      code: errCode,
      message: errMessage
    };
  }

  const updated: StagedBatchRecord = {
    ...batch,
    status: "approved_published",
    approvalAuditPending: { requestId: options.requestId, sessionId: options.sessionId },
    updatedAt: settledAt,
    approvedBy: options.adminActor,
    approvedRoles: [...new Set(approval.targetRoles)],
    approvedAt: settledAt,
    ...(gate.waiverUsed
      ? { waiverConfirmed: true, waiverReason: gate.waiverReason }
      : {}),
    settlement
  };

  await store.updateBatch(updated);

  // Hydrate freshness cache immediately so answer_verifiability sees newly published views
  try {
    const { registerModeledProductFromBatch } = await import("./freshness-cache.js");
    registerModeledProductFromBatch(updated);
  } catch {
    // Non-fatal
  }

  return finishApprovalAudit(updated, store, options);
}

// Resume the original administrator's idempotent D8 receipt, never rerun settlement.
async function finishApprovalAudit(
  batch: StagedBatchRecord, store: StagingStore, options: ApproveStagingBatchOptions
): Promise<ApproveStagingBatchResult> {
  const waiverUsed = batch.waiverConfirmed === true;
  const pending = batch.approvalAuditPending;
  if (!pending) return { ok: true, batch, waiverUsed };
  const { batchId, settlement } = batch;
  if (!settlement || !batch.approvedBy) {
    return { ok: false, code: "staging_approval_write_failed", message: "Incomplete settlement receipt." };
  }
  try {
    const auditWriter =
      options.deps?.recordConfigChange ??
      (await import("../../admin/audit.js")).recordConfigChange;
    await auditWriter({
      filePath: `${STAGING_DIR_REL}/batches/${batchId}/batch.json`,
      changeType: waiverUsed
        ? "data_modeling_staging_approve_waiver"
        : "data_modeling_staging_approve",
      actor: batch.approvedBy,
      actorType: "ui_admin",
      source: "webui",
      assetKind: "publish",
      operation: "data_modeling_staging_approve",
      writeStatus: "committed",
      idempotencyKey: `staging_approve:${batch.idempotencyKey}:${batch.approvedBy}`,
      targetId: batchId,
      requestId: pending.requestId,
      sessionId: pending.sessionId ?? null,
      newSummary: {
        submitted_by: batch.submittedBy,
        submitter_role: batch.submittedActorRole,
        approved_by: batch.approvedBy,
        approved_roles: batch.approvedRoles,
        publish_id: batch.publishId,
        product_id: batch.bundle.product.id,
        published_tables: settlement.publishedTables,
        reloaded: settlement.reloaded,
        waiver_confirmed: waiverUsed,
        ...(batch.waiverReason ? { waiver_reason: batch.waiverReason } : {})
      }
    });
    const { approvalAuditPending: _pending, ...confirmed } = batch;
    await store.updateBatch(confirmed);
    return { ok: true, batch: confirmed, waiverUsed };
  } catch {
    return {
      ok: false, code: "staging_approval_audit_pending",
      message: "Published, but the audit receipt is pending. Retry approval to recover the receipt."
    };
  }
}
