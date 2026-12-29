/**
 * Publish Ops dependency changes through the control process’s sole WAL writer.
 * The caller owns the affected Ops locks. The protected path installs the scope
 * guard before effects, then verifies the resulting bytes and runtime activation.
 */

import { createHash } from "node:crypto";
import path from "node:path";
import {
  commitAuthorizedCatalogDependencyPublication,
  commitCatalogDependencyPublicationWithEffect,
  type CatalogCompileProof
} from "../access-store/wal-catalog-dependency-commit.js";
import type { WalDataPlaneActivation } from "../access-store/guarded-wal-commit.js";
import type { AccessDataPlaneReader } from "../access-store/types.js";
import type { WalCommitBaseline } from "../access-store/wal-revision-commit.js";
import type { WalConnection } from "../access-store/wal-schema.js";
import { sha256Hex, stableJson } from "../config-digest.js";
import { readContextFile } from "../fs-safe.js";
import type {
  OpsCapturedDataPlaneDependency,
  OpsDataPlaneRuntimeHook,
  OpsGuardedDependencyChangeInput
} from "../ops/ops-batch.js";
import {
  canonicalSourceKeyDisplay,
  computeAccessConfigDigest,
  computeEnabledTablesDigest,
  getVerifiedCommittedSourceMap,
  loadEnabledTablesByConnection,
  loadSourceMapSnapshot,
  type SourceMapState
} from "../proxy/acl.js";
import { buildNarrowingGuard } from "../proxy/authorization-barrier.js";
import { parseAccessConfigText, type AccessConfig } from "../proxy/identity.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import { GUARD_SCHEMA_VERSION } from "./authorization-write-liveness.js";

/** 依赖类限定的 operation 派生域（`kind` 决定，绝不混用）。 */
const OPERATION_DOMAINS: Readonly<Record<OpsCapturedDataPlaneDependency["kind"], string>> = {
  catalog: "lucy:runtime:wal-ops-dependency:catalog",
  semantic: "lucy:runtime:wal-ops-dependency:semantic"
};

const REQUEST_DIGEST_VOCABULARY = "wal-ops-dependency-v1";
const MAX_IDENTIFIER_LENGTH = 256;
const MAX_CAPTURE_FILES = 512;
const MAX_CAPTURE_FILE_BYTES = 16 * 1024 * 1024;
const HEX_SHA256 = /^[0-9a-f]{64}$/;
const YAML_SUFFIX = /\.(yaml|yml)$/i;

/**
 * 事务外 compileProof 提供端（可注入覆盖；默认见
 * {@link probeRealCompileProof}）。返回 `null` 表示真实目录/启用表上下文读不
 * 到或编译错误——提交按未确认拒绝。
 */
export type CompileProofProvider = () => Promise<CatalogCompileProof | null>;

export interface WalOpsDependencyRuntimeDeps {
  /** 受管项目根（capture 复核与 ktx.yaml/语义层的判定根；必须与权威同实例）。 */
  readonly projectRoot: string;
  /** 唯一 WAL writer（必须是 `control-writer`；claims kernel 会再核验）。 */
  readonly writer: WalConnection;
  /** 已验证 `AccessColdSnapshot` 的来源 reader——`currentAccessConfig` 与 baseline 校验共用同一张读面。 */
  readonly reader: Pick<AccessDataPlaneReader, "loadColdProof">;
  /** 已绑定的数据面激活（`installGuard` 本切片固定不用；`activatePolicy` 必须走真实激活通道）。 */
  readonly activate: WalDataPlaneActivation;
  /** 可选：事务外 compileProof 覆盖（测试/拆分接线）；缺省用真实目录现取。 */
  readonly compileProof?: CompileProofProvider;
  readonly readCommittedSourceMap?: () => SourceMapState | null;
}

export interface WalOpsDependencyRuntime {
  /** 按受信 invocation `userId` 构造本次调用的 hook（主体钉入闭包，replay 只答同一主体）。 */
  hookForInvocation(invocation: { userId: string; actorKind?: "admin"; catalogTarget?: "enabled-tables" }): OpsDataPlaneRuntimeHook & {
    runGuardedDependencyChange: NonNullable<OpsDataPlaneRuntimeHook["runGuardedDependencyChange"]>;
  };
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH;
}

/**
 * RFC 9562 §6.6 v8 形态的名称派生 UUID：sha256(域 + NUL 主体 + NUL 执行身份)
 * 前 16 字节，置 version=8 / variant=10。确定性——replay 同一（主体，执行，
 * 字节）三元组命中同一 operationId，由 claims kernel 回放持久收据。
 */
function deriveOperationUuid(domain: string, actor: string, executionId: string): string {
  const bytes = createHash("sha256").update(stableJson([domain, actor, executionId])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** 项目内规范相对路径复核：绝对路径、`..`、反斜杠、NUL、非 yaml 一律拒绝。 */
function captureRelativePath(candidate: unknown): string | null {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > MAX_IDENTIFIER_LENGTH) {
    return null;
  }
  if (candidate.includes("\0") || candidate.includes("\\")) return null;
  if (path.posix.isAbsolute(candidate)) return null;
  const normalized = path.posix.normalize(candidate);
  if (normalized !== candidate || candidate.split("/").some((segment) => !segment || segment === "." || segment === "..")) return null;
  if (!YAML_SUFFIX.test(normalized)) return null;
  return normalized;
}

/** capture 复核：项目内精确写后字节；读不到／超限／漂移 → null（调用方按未确认拒绝）。 */
async function verifyCapturedFileBytes(
  projectRoot: string,
  file: { path: string; sha256: string }
): Promise<{ path: string; sha256: string } | null> {
  const rel = captureRelativePath(file.path);
  if (rel === null || !HEX_SHA256.test(file.sha256)) return null;
  try {
    const { content } = await readContextFile(projectRoot, rel);
    if (Buffer.byteLength(content) > MAX_CAPTURE_FILE_BYTES) return null;
    const actual = sha256Hex(content);
    if (actual !== file.sha256) return null;
    return { path: rel, sha256: actual };
  } catch {
    return null;
  }
}

function validDependencyShape(dependency: OpsCapturedDataPlaneDependency): boolean {
  if (dependency === null || typeof dependency !== "object") return false;
  if (dependency.kind !== "catalog" && dependency.kind !== "semantic") return false;
  if (!isIdentifier(dependency.executionId)) return false;
  if (!Array.isArray(dependency.connections) || dependency.connections.length > MAX_CAPTURE_FILES) return false;
  if (!dependency.connections.every(isIdentifier)) return false;
  if (!Array.isArray(dependency.files) || dependency.files.length === 0 ||
      dependency.files.length > MAX_CAPTURE_FILES) return false;
  return dependency.files.every((file) =>
    file !== null && typeof file === "object" &&
    typeof (file as { path?: unknown }).path === "string" &&
    typeof (file as { sha256?: unknown }).sha256 === "string");
}

/**
 * 默认 compileProof：存储事务之外的**新**真实目录/启用表上下文现取。
 * 来源图编译错误（含空版本）→ null（拒绝提交）。
 */
async function probeRealCompileProof(): Promise<CatalogCompileProof | null> {
  try {
    const [sourceMap, enabledByConnection] = await Promise.all([
      loadSourceMapSnapshot({ fresh: true }),
      loadEnabledTablesByConnection()
    ]);
    if (sourceMap.compileError !== undefined || sourceMap.version === "") return null;
    return {
      sourceMapVersion: sourceMap.version,
      enabledTablesDigest: computeEnabledTablesDigest(enabledByConnection),
      compiledOutsideStoreTransaction: true
    };
  } catch {
    return null;
  }
}

function readAuthorityBaseline(connection: WalConnection): WalCommitBaseline | undefined {
  return connection.db.prepare(`SELECT policy_rev AS policyRev, access_commit_rev AS accessCommitRev,
    catalog_rev AS catalogRev, row_policy_template_rev AS templateRev
    FROM authority_metadata WHERE singleton = 1`).get() as WalCommitBaseline | undefined;
}

function committedAccessDigest(connection: WalConnection, policyRev: number): string | undefined {
  return connection.db.prepare("SELECT access_config_digest FROM policy_revisions WHERE policy_rev = ?")
    .pluck().get(policyRev) as string | undefined;
}

function scopeSourceKeys(sourceMap: SourceMapState, dependency: OpsGuardedDependencyChangeInput): string[] | null {
  if (dependency.kind === "catalog" && dependency.narrowingTables === undefined) return [];
  const connections = new Set(dependency.connections.map(normalizeSourceRef));
  const targets = new Map<string, Set<string>>();
  for (const target of dependency.narrowingTables ?? []) {
    if (!isIdentifier(target.connectionId)) return null;
    const connection = normalizeSourceRef(target.connectionId);
    if (!connections.has(connection)) return null;
    const schema = target.schema ? normalizeSourceRef(target.schema) : "";
    const table = target.table ? normalizeSourceRef(target.table) : "";
    const scoped = targets.get(connection) ?? new Set<string>();
    scoped.add(stableJson([schema, table]));
    if (schema && table) scoped.add(stableJson(["", `${schema}.${table}`]));
    targets.set(connection, scoped);
  }
  const keys = new Set<string>();
  for (const entry of sourceMap.forward.values()) {
    if (!connections.has(entry.connectionId)) continue;
    if (dependency.narrowingTables === undefined) {
      keys.add(canonicalSourceKeyDisplay(entry));
      continue;
    }
    const scoped = targets.get(entry.connectionId);
    if (!scoped) continue;
    const names = new Set([entry.sourceName, entry.physicalTable, entry.physicalTable.split(".").at(-1)!]);
    if (scoped.has(stableJson([entry.schema, ""])) || scoped.has(stableJson(["", ""])) ||
        [...names].some((name) => scoped.has(stableJson([entry.schema, name])) || scoped.has(stableJson(["", name])))) {
      keys.add(canonicalSourceKeyDisplay(entry));
    }
  }
  return [...keys].sort();
}

type PublicationCommitResult = Awaited<ReturnType<typeof commitAuthorizedCatalogDependencyPublication>>;
type ClaimRefusedClaim = Extract<PublicationCommitResult, { status: "claim_refused" }>["claim"];

/** replay 的持久收据必须逐字是「该操作原已确认」的形态；其余一律未确认。 */
function replayedReceiptConfirmed(operationId: string, claim: ClaimRefusedClaim): boolean {
  if (claim.status !== "committed") return false;
  const receipt = claim.receipt as
    { operationId?: unknown; policyRev?: unknown; persisted?: unknown; runtimeAck?: unknown } | null;
  return receipt !== null && typeof receipt === "object" &&
    receipt.operationId === operationId &&
    typeof receipt.policyRev === "number" && Number.isSafeInteger(receipt.policyRev) && receipt.policyRev >= 1 &&
    receipt.persisted === true && receipt.runtimeAck === true;
}

export function createWalOpsDependencyRuntime(deps: WalOpsDependencyRuntimeDeps): WalOpsDependencyRuntime {
  if (!path.isAbsolute(deps.projectRoot)) {
    throw new Error("wal_ops_dependency_runtime_project_root_required");
  }
  if (deps.writer.role !== "control-writer") throw new Error("access_writer_connection_required");
  const projectRoot = path.resolve(deps.projectRoot);
  const compileProof = deps.compileProof ?? probeRealCompileProof;
  const readCommittedSourceMap = deps.readCommittedSourceMap ?? getVerifiedCommittedSourceMap;

  async function readPublicationAuthority() {
    const result = await deps.reader.loadColdProof();
    if (result.status !== "ok" || result.snapshot.recovery.required) return null;
    const { snapshot } = result;
    const baseline = readAuthorityBaseline(deps.writer);
    if (!baseline || snapshot.policyRev !== baseline.policyRev || snapshot.policyRevision?.rev !== baseline.policyRev ||
        snapshot.policyRevision.deps.catalogRev !== baseline.catalogRev ||
        snapshot.policyRevision.deps.rowPolicyTemplateRev !== baseline.templateRev) return null;
    const digest = committedAccessDigest(deps.writer, baseline.policyRev);
    if (!digest || digest !== computeAccessConfigDigest(parseAccessConfigText(snapshot.raw))) return null;
    return { baseline, digest, sourceMapVersion: snapshot.policyRevision.deps.sourceMapVersion };
  }

  return {
    hookForInvocation(invocation) {
      const actor = `${invocation.actorKind ?? "agent"}:${invocation.userId}`;
      if (!isIdentifier(invocation.userId) || !isIdentifier(actor)) {
        throw new Error("wal_ops_dependency_runtime_trusted_subject_required");
      }
      return {
        async currentAccessConfig(): Promise<AccessConfig | null> {
          try {
            const proof = await deps.reader.loadColdProof();
            if (proof.status !== "ok" || proof.snapshot.recovery.required) return null;
            const config = parseAccessConfigText(proof.snapshot.raw);
            if (computeAccessConfigDigest(config) === "") return null;
            return config;
          } catch {
            return null;
          }
        },
        async runGuardedDependencyChange(dependency, effect) {
          try {
            if (!validDependencyShape(dependency)) return false;
            const files = [...dependency.files].sort((left, right) => left.path.localeCompare(right.path));
            const seen = new Set<string>();
            for (const file of files) {
              const relative = captureRelativePath(file.path);
              if (!relative || seen.has(relative) || !HEX_SHA256.test(file.sha256)) return false;
              seen.add(relative);
            }
            if (dependency.kind === "catalog") {
              const expected = invocation.actorKind === "admin" && invocation.catalogTarget !== "enabled-tables" ? "webui/config/hive-connections.yaml" : "ktx.yaml";
              if (files.length !== 1 || files[0].path !== expected) return false;
            }
            const current = await readPublicationAuthority();
            const sources = readCommittedSourceMap();
            if (!current || !sources || sources.compileError || sources.version !== current.sourceMapVersion) return false;
            const catalogSourceKeys = scopeSourceKeys(sources, dependency);
            if (catalogSourceKeys === null) return false;
            const domain = OPERATION_DOMAINS[dependency.kind];
            const operationId = deriveOperationUuid(domain, actor, dependency.executionId);
            const requestDigest = sha256Hex(stableJson({
              vocabulary: REQUEST_DIGEST_VOCABULARY,
              domain, actor, executionId: dependency.executionId,
              connections: [...dependency.connections].sort(), files, narrowingTables: dependency.narrowingTables
            }));
            const guard = buildNarrowingGuard({
              operationId, writerGeneration: current.baseline.policyRev + 1,
              versionRef: current.digest, policyRef: current.digest,
              guard: { schemaVersion: GUARD_SCHEMA_VERSION, effect: "unverified", affected: [], catalogSourceKeys }
            });
            const verifyAllFiles = async () => {
              for (const file of files) {
                if (!await verifyCapturedFileBytes(projectRoot, file)) return false;
              }
              return true;
            };
            const result = await commitCatalogDependencyPublicationWithEffect(deps.writer, {
              operationId, actor, requestDigest, expected: current.baseline, accessConfigDigest: current.digest
            }, guard, async () => {
              await effect();
              if (!await verifyAllFiles()) throw new Error("catalog_capture_unverified");
              const proof = await compileProof();
              if (!proof || !await verifyAllFiles()) throw new Error("catalog_compile_unverified");
              return proof;
            }, deps.activate);
            if (result.status === "committed") return result.receipt.persisted && result.receipt.runtimeAck;
            const replayed = result.status === "claim_refused" && replayedReceiptConfirmed(operationId, result.claim) &&
              !deps.writer.db.prepare("SELECT 1 FROM revocation_guards WHERE operation_id = ? AND state = 'pending'").get(operationId);
            return replayed ? "replayed" : false;
          } catch {
            return false;
          }
        },
        async commitDependency(dependency: OpsCapturedDataPlaneDependency): Promise<unknown> {
          try {
            if (!validDependencyShape(dependency)) return false;
            // 1. capture 复核：逐项项目内写后字节（kind→域由形状决定，路径规则一致）。
            const verifiedFiles: Array<{ path: string; sha256: string }> = [];
            for (const file of dependency.files) {
              const verified = await verifyCapturedFileBytes(projectRoot, file);
              if (verified === null) return false;
              verifiedFiles.push(verified);
            }
            // 2. 事务外 compileProof（真实目录/启用表；编译错误拒绝）。
            const proof = await compileProof();
            if (proof === null) return false;
            // 3. catalog baseline：writer 实读精确代次；reader 快照同代；当前
            //    access digest 双源交叉一致。
            const baseline = readAuthorityBaseline(deps.writer);
            if (!baseline) return false;
            const committed = committedAccessDigest(deps.writer, baseline.policyRev);
            if (!committed) return false;
            const snapshotProof = await deps.reader.loadColdProof();
            if (snapshotProof.status !== "ok" || snapshotProof.snapshot.recovery.required) return false;
            const snapshot = snapshotProof.snapshot;
            if (snapshot.policyRev === undefined || snapshot.policyRev !== baseline.policyRev ||
                snapshot.policyRevision?.rev !== baseline.policyRev) return false;
            let currentDigest: string;
            try {
              currentDigest = computeAccessConfigDigest(parseAccessConfigText(snapshot.raw));
            } catch {
              return false;
            }
            if (currentDigest !== committed) return false;
            // 4. 确定性 operationId + 绑定实际字节的 requestDigest。
            const domain = OPERATION_DOMAINS[dependency.kind];
            const operationId = deriveOperationUuid(domain, actor, dependency.executionId);
            const requestDigest = sha256Hex(stableJson({
              vocabulary: REQUEST_DIGEST_VOCABULARY,
              domain,
              actor,
              executionId: dependency.executionId,
              connections: [...dependency.connections],
              files: verifiedFiles
            }));
            // 5. 提交＋数据面激活（guard 固定 undefined：纯依赖换代，无撤权）。
            const result = await commitAuthorizedCatalogDependencyPublication(deps.writer, {
              operationId,
              actor,
              requestDigest,
              expected: baseline,
              accessConfigDigest: committed,
              compileProof: proof
            }, undefined, deps.activate);
            if (result.status === "committed") {
              return result.receipt.persisted === true && result.receipt.runtimeAck === true;
            }
            if (result.status === "claim_refused") {
              return replayedReceiptConfirmed(operationId, result.claim);
            }
            return false;
          } catch {
            return false;
          }
        }
      };
    }
  };
}
