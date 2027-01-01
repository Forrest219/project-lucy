/**
 * REQ-0175 — 配置助手 C1a：Wiki 正文 MCP + 同波 Wiki 对象 ACL MCP。
 *
 * 两个控制面写适配器复用 L25-16 的唯一 `runOpsPreview` / `runOpsCommit`
 * 编排（preview→commit、幂等键分层、操作/目标双层审计、认领先于效果），
 * 并把实际落盘委托给既有 Wiki 写服务：
 *
 * - `gov_wiki_content_apply` → `commitWikiUploadUnlocked` / `writeWikiUnlocked`
 *   / `restoreWikiVersionUnlocked`（全部在同一个 `withWikiWriteQueue` 临界区
 *   内执行；绝不修改对象 ACL）；
 * - `gov_wiki_access_apply` → `previewWikiAccessBatch` /
 *   `commitWikiAccessBatchUnlocked`（与正文工具严格分授）。
 *
 * 安全合同（Spec §2 / §10.2）：
 * 1. 落盘前全量展开校验（all-or-nothing 预检）：任一目标越界/路径非法/
 *    zip-slip/符号链接/版本冲突整批拒绝，零部分写入；
 * 2. 提交在 Wiki 写锁临界区内重读权威 grant、目标当前状态、expected 与角色
 *    状态（显式权威走后锁终判；legacy 路径在锁内现读 access.yaml）；
 * 3. 新建不存在的 key 必须显式 `expected: null` / `must_not_exist: true`；
 * 4. `restore` 对当前规范化目标 key 重验 grant，并拒绝历史 key 逃逸；
 * 5. ACL 工具受 `allowed_target_roles` 上限约束（同一条 grant 必须同时覆盖
 *    工具、wiki 域、目标 key/前缀与目标角色集合）。
 */

import { randomUUID } from "node:crypto";
import { parseObjectAcl } from "../proxy/context-acl.js";
import {
  assertMarkdownFrontmatterEngine,
  parseMarkdownFrontmatter
} from "../markdown-frontmatter.js";
import type { TrustedActor } from "../security/request-actor.js";
import {
  commitWikiUploadUnlocked,
  previewWikiUpload,
  previewWikiVersionRestore,
  previewWikiWrite,
  readWikiVersion,
  restoreWikiVersionUnlocked,
  writeWikiUnlocked,
  type WikiFrontmatter,
  type WikiWriteInput
} from "../wiki.js";
import {
  commitWikiAccessBatchUnlocked,
  normalizeBatchAction,
  previewWikiAccessBatch,
  type WikiBatchAccessAction
} from "../wiki-access-batch.js";
import {
  readAclDeclaration,
  readWikiBytes
} from "../wiki-access-operation.js";
import { wikiContentHash } from "../wiki-hash.js";
import { normalizeWikiKey } from "../wiki-key.js";
import { withWikiWriteQueue } from "../wiki-write-queue.js";
import { getOpsToolSpec } from "./control-plane.js";
import {
  authorizeOpsTargets,
  resolveWikiInitialReaders,
  normalizeOpsTargetRoles,
  normalizeOpsWikiKey
} from "./ops-grants.js";
import {
  OPS_AUTHORITY_EXECUTION_CONTRACT,
  OpsAuthorityRecheckDeniedError,
  type OpsAuthorityRecheckDecision,
  type OpsGroupContext,
  type OpsGroupVerifyResult,
  type OpsPlanBuildContext,
  type OpsPlanDraft,
  type OpsPlanTarget,
  type OpsRollbackResult,
  type OpsToolAdapter
} from "./ops-batch.js";
import { Outcome } from "./ops-outcome.js";
import { stableStringify } from "./ops-idempotency.js";
import {
  setDirectPreviewInternalFacts,
  type DirectPreviewInternalFacts
} from "./authoring-preview.js";

export const OPS_TOOL_WIKI_CONTENT = "gov_wiki_content_apply";
export const OPS_TOOL_WIKI_ACCESS = "gov_wiki_access_apply";
export const WIKI_OPS_WRITE_TOOL_NAMES: readonly string[] = [
  OPS_TOOL_WIKI_CONTENT,
  OPS_TOOL_WIKI_ACCESS
];

/** 幂等失败恢复时保留的稳定冲突/校验码。 */
export const OPS_WIKI_CODES = {
  initialReadersRequired: "ops_wiki_initial_readers_required",
  pathForbidden: "ops_wiki_path_forbidden",
  entryTypeForbidden: "ops_wiki_entry_type_forbidden",
  operationInvalid: "ops_wiki_operation_invalid",
  targetInvalid: "ops_wiki_target_invalid",
  duplicateTarget: "ops_wiki_duplicate_target",
  batchLimit: "ops_wiki_batch_limit_exceeded",
  aclChangeForbidden: "ops_wiki_acl_change_forbidden",
  restoreKeyMismatch: "ops_wiki_restore_key_mismatch",
  expectedNullRequired: "wiki_expected_null_required",
  expectedVersionRequired: "wiki_expected_version_required",
  writeConflict: "wiki_write_conflict",
  uploadAccessRequired: "wiki_upload_access_required",
  batchPartial: "ops_wiki_batch_partial_write",
  batchFailed: "ops_wiki_batch_failed"
} as const;

const MAX_WIKI_TARGETS = 100;

export class OpsWikiError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.name = "OpsWikiError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function asOpsWikiError(error: unknown): OpsWikiError {
  if (error instanceof OpsWikiError) return error;
  const candidate = error as { code?: unknown; statusCode?: unknown } | null | undefined;
  const code = typeof candidate?.code === "string" && candidate.code ? candidate.code : "ops_wiki_apply_failed";
  const status = typeof candidate?.statusCode === "number" ? candidate.statusCode : 400;
  return new OpsWikiError(code, error instanceof Error ? error.message : String(error), status);
}

function failedOutcomeError(error: unknown, stage: string): Error {
  const mapped = asOpsWikiError(error);
  const wrapped = new OpsWikiError(mapped.code, mapped.message, mapped.statusCode) as OpsWikiError & {
    opsOutcome?: unknown;
  };
  wrapped.opsOutcome = Outcome.failed(mapped.code, {
    stage,
    detail: { code: mapped.code, status: mapped.statusCode }
  });
  return wrapped;
}

function recoveryOutcomeError(error: unknown, detail?: Record<string, unknown>): Error {
  const mapped = asOpsWikiError(error);
  const wrapped = new OpsWikiError(mapped.code, mapped.message, mapped.statusCode) as OpsWikiError & {
    opsOutcome?: unknown;
  };
  wrapped.opsOutcome = Outcome.recoveryRequired({
    detail: { code: mapped.code, status: mapped.statusCode, ...(detail ?? {}) }
  });
  return wrapped;
}

function mcpActor(actorId: string): TrustedActor {
  return {
    actorId,
    actorType: "mcp_control_plane",
    accountUid: null,
    role: null,
    authMode: "system",
    sessionId: null,
    requestId: null,
    actorIp: null
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonicalAclKey(acl: { state: string; roles?: string[] }): string {
  if (acl.state === "roles") return JSON.stringify([...(acl.roles ?? [])].sort());
  return acl.state;
}

function aclKeyOfMarkdown(markdown: string): string {
  const declaration = readAclDeclaration(markdown);
  return canonicalAclKey(parseObjectAcl(declaration.value, declaration.declared) as {
    state: string;
    roles?: string[];
  });
}

function memberMeta(member: { meta?: Record<string, unknown> }) {
  const meta = member.meta ?? {};
  return {
    id: String(meta.wikiKey ?? ""),
    connectionId: "",
    ...(typeof meta.wikiInitialReaders === "string" ? { wikiInitialReaders: meta.wikiInitialReaders } : {}),
    ...(typeof meta.wikiKey === "string" ? { wikiKey: meta.wikiKey } : {}),
    ...(Array.isArray(meta.targetRoles)
      ? { targetRoles: meta.targetRoles.filter((role): role is string => typeof role === "string") }
      : {})
  };
}

/**
 * 锁内权威复核（REQ-0175 SC-15 / Spec §10.2.4）。
 * 显式权威 → 使用编排层绑定的后锁终判；legacy 路径 → 在 Wiki 写锁内现读
 * `access.yaml` 并按同一 `authorizeOpsTargets` 精确匹配目标（不得使用预览前快照）。
 */
async function recheckAuthorityInsideLock(
  ctx: OpsGroupContext,
  toolName: string
): Promise<void> {
  if (ctx.recheckAuthorityAfterLock) {
    const decision = await ctx.recheckAuthorityAfterLock();
    if (!decision.ok) throw new OpsAuthorityRecheckDeniedError(decision);
    return;
  }
  try {
    const { resolveOpsActorContext } = await import("./ops-tools.js");
    const fresh = await resolveOpsActorContext(ctx.actor);
    if (!fresh.ok) {
      throw new OpsAuthorityRecheckDeniedError({
        ok: false,
        code: fresh.code,
        retryable: fresh.code === "ACCESS_CONTROL_WRITER_UNAVAILABLE"
      });
    }
    const spec = getOpsToolSpec(toolName);
    if (!spec) {
      throw new OpsAuthorityRecheckDeniedError({ ok: false, code: "ops_not_granted", retryable: false });
    }
    const targets = ctx.members.map(memberMeta);
    const decision = authorizeOpsTargets(fresh.context.grants, spec, targets);
    if (!decision.ok) {
      throw new OpsAuthorityRecheckDeniedError({ ok: false, code: "ops_grant_unmatched", retryable: false });
    }
  } catch (error) {
    if (error instanceof OpsAuthorityRecheckDeniedError) throw error;
    throw new OpsAuthorityRecheckDeniedError({
      ok: false,
      code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
      retryable: true
    });
  }
}

/**
 * REQ-0175 SC-15 — 同幂等键提交必须与既有操作的计划请求参数一致；同键异参拒绝。
 */
export function wikiCommitRequestMatchesPlan(
  toolName: string,
  args: Record<string, unknown>,
  planPayloads: ReadonlyArray<Record<string, unknown>>
): boolean {
  if (planPayloads.length === 0) return false;
  if (toolName === OPS_TOOL_WIKI_CONTENT) {
    let parsed: ParsedContentTarget[];
    try {
      parsed = parseContentTargets(args);
    } catch {
      return false;
    }
    const stored = planPayloads.map((payload) => {
      const copy: Record<string, unknown> = { ...payload };
      delete copy.preview_digest;
      delete copy.target_hash;
      return copy;
    });
    return stableStringify(parsed) === stableStringify(stored);
  }
  if (toolName === OPS_TOOL_WIKI_ACCESS) {
    let parsed: ReturnType<typeof parseAccessRequest>;
    try {
      parsed = parseAccessRequest(args);
    } catch {
      return false;
    }
    const first = planPayloads[0]!;
    if (typeof first.operation_id !== "string" || typeof first.plan_digest !== "string") return false;
    if (typeof args.operation_id === "string" && args.operation_id.trim() !== first.operation_id) {
      return false;
    }
    const requestItems = parsed.items
      .map((item) => ({ key: item.key, expected_version: item.expected_version }))
      .sort((a, b) => a.key.localeCompare(b.key));
    const storedItems = (Array.isArray(first.items) ? first.items : [])
      .map((item) => {
        const record = item as { key?: unknown; expected_version?: unknown };
        return { key: String(record.key ?? ""), expected_version: String(record.expected_version ?? "") };
      })
      .sort((a, b) => a.key.localeCompare(b.key));
    return (
      stableStringify({
        items: requestItems,
        action: parsed.action,
        confirmed_empty: parsed.confirmedEmpty,
        confirmed_all: parsed.confirmedAll
      }) ===
      stableStringify({
        items: storedItems,
        action: first.action,
        confirmed_empty: first.confirmed_empty === true,
        confirmed_all: first.confirmed_all === true
      })
    );
  }
  return true;
}

// ─── gov_wiki_content_apply ───────────────────────────────────────────────────

type ContentOperation = "upload" | "create" | "update" | "restore";

interface ParsedContentTarget {
  key: string;
  operation: ContentOperation;
  expected: string | null;
  mode?: "create" | "replace";
  markdown?: string;
  content?: string;
  frontmatter?: Record<string, unknown>;
  version_id?: string;
  source_file_name?: string;
  confirmed_empty: boolean;
  confirmed_all: boolean;
}

function resolveBooleanField(value: unknown, name: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, `${name} 必须是布尔值。`, 400);
  }
  return value;
}

function parseExpectedField(
  target: Record<string, unknown>,
  operation: ContentOperation,
  mode?: "create" | "replace"
):
  | { kind: "null" }
  | { kind: "string"; value: string } {
  const hasExpected = Object.prototype.hasOwnProperty.call(target, "expected");
  const hasExpectedVersion = Object.prototype.hasOwnProperty.call(target, "expected_version");
  const rawExpected = target.expected;
  const rawExpectedVersion = target.expected_version;
  const mustNotExist = target.must_not_exist === true;
  if (target.must_not_exist !== undefined && typeof target.must_not_exist !== "boolean") {
    throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "must_not_exist 必须是布尔值。", 400);
  }

  let sawNull = false;
  let sawString: string | null = null;
  if (hasExpected) {
    if (rawExpected === null) sawNull = true;
    else if (typeof rawExpected === "string" && rawExpected.trim()) sawString = rawExpected.trim();
    else if (rawExpected !== undefined) {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "expected 必须是字符串或 null。", 400);
    }
  }
  if (hasExpectedVersion) {
    if (rawExpectedVersion === null) sawNull = true;
    else if (typeof rawExpectedVersion === "string" && rawExpectedVersion.trim()) {
      if (sawString !== null && sawString !== rawExpectedVersion.trim()) {
        throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "expected 与 expected_version 不一致。", 400);
      }
      sawString = rawExpectedVersion.trim();
    } else if (rawExpectedVersion !== undefined) {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "expected_version 必须是字符串或 null。", 400);
    }
  }
  if (sawNull && sawString !== null) {
    throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "expected 不能同时为 null 与字符串。", 400);
  }
  if (mustNotExist && sawString !== null) {
    throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "must_not_exist 不能与具体 expected 同时使用。", 400);
  }

  const wantsCreate = operation === "create" || (operation === "upload" && mode === "create");
  if (wantsCreate) {
    if (sawString !== null) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.expectedNullRequired,
        "新建 Wiki key 必须显式传 expected: null（或 must_not_exist: true），不得静默覆盖。",
        400
      );
    }
    if (sawNull || mustNotExist) return { kind: "null" };
    throw new OpsWikiError(
      OPS_WIKI_CODES.expectedNullRequired,
      "新建 Wiki key 必须显式传 expected: null（或 must_not_exist: true）。",
      428
    );
  }

  if (sawNull || mustNotExist) {
    throw new OpsWikiError(
      OPS_WIKI_CODES.expectedVersionRequired,
      "更新/覆盖/恢复已有文档必须提供 expected 版本哈希。",
      428
    );
  }
  if (sawString === null) {
    throw new OpsWikiError(
      OPS_WIKI_CODES.expectedVersionRequired,
      "缺少 expected / expected_version。",
      428
    );
  }
  return { kind: "string", value: sawString };
}

export function parseContentTargets(request: Record<string, unknown>): ParsedContentTarget[] {
  const rawTargets = request.targets !== undefined
    ? request.targets
    : request.key !== undefined
      ? [{ ...request }]
      : undefined;
  if (!Array.isArray(rawTargets) || rawTargets.length === 0) {
    throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "targets 必须是非空数组。", 400);
  }
  if (rawTargets.length > MAX_WIKI_TARGETS) {
    throw new OpsWikiError(
      OPS_WIKI_CODES.batchLimit,
      `一次最多处理 ${MAX_WIKI_TARGETS} 个 Wiki 目标。`,
      400
    );
  }

  const seenKeys = new Set<string>();
  const parsed: ParsedContentTarget[] = [];
  const requestOperation = typeof request.operation === "string" ? request.operation.trim() : "";

  for (const raw of rawTargets) {
    if (!isPlainObject(raw)) {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "target 必须是对象。", 400);
    }
    // zip-slip / symlink package members: only regular files are accepted.
    for (const field of ["entry_type", "source_entry_type"] as const) {
      if (raw[field] !== undefined && raw[field] !== "file") {
        throw new OpsWikiError(
          OPS_WIKI_CODES.entryTypeForbidden,
          `上传包成员类型不被接受：${String(raw[field])}（禁止符号链接与非普通文件）。`,
          400
        );
      }
    }
    if (raw.symlink === true) {
      throw new OpsWikiError(OPS_WIKI_CODES.entryTypeForbidden, "上传包内符号链接项被拒绝。", 400);
    }
    if (typeof raw.key !== "string") {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "target.key 必须是字符串。", 400);
    }
    // Strict path validation happens BEFORE any authorization/existence read,
    // so the response cannot reveal whether a target exists.
    const normalizedKey = normalizeOpsWikiKey(raw.key);
    if (!normalizedKey) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.pathForbidden,
        "Wiki 目标路径非法（禁止 ..、%2e%2e、\\、//、根 /、./、通配符与 NUL 字节）。",
        400
      );
    }
    if (seenKeys.has(normalizedKey)) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.duplicateTarget,
        `重复的 Wiki 目标：${normalizedKey}`,
        400
      );
    }
    seenKeys.add(normalizedKey);

    const targetOperationRaw =
      (typeof raw.operation === "string" && raw.operation.trim()) ||
      (typeof raw.action === "string" && raw.action.trim()) ||
      requestOperation;
    if (!targetOperationRaw) {
      throw new OpsWikiError(OPS_WIKI_CODES.operationInvalid, "缺少 operation。", 400);
    }
    const operation: ContentOperation =
      targetOperationRaw === "upload"
        ? "upload"
        : targetOperationRaw === "create"
          ? "create"
          : targetOperationRaw === "update" || targetOperationRaw === "write" || targetOperationRaw === "save"
            ? "update"
            : targetOperationRaw === "restore"
              ? "restore"
              : (() => {
                  throw new OpsWikiError(
                    OPS_WIKI_CODES.operationInvalid,
                    `不支持的 operation：${targetOperationRaw}`,
                    400
                  );
                })();

    let mode: "create" | "replace" | undefined;
    if (operation === "upload") {
      if (raw.mode !== undefined) {
        if (raw.mode !== "create" && raw.mode !== "replace") {
          throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "mode 必须是 create 或 replace。", 400);
        }
        mode = raw.mode;
      } else if (Object.prototype.hasOwnProperty.call(raw, "expected") && raw.expected === null) {
        mode = "create";
      } else if (raw.must_not_exist === true) {
        mode = "create";
      } else if (
        typeof raw.expected === "string" && raw.expected.trim()
        || typeof raw.expected_version === "string" && raw.expected_version.trim()
      ) {
        mode = "replace";
      } else {
        throw new OpsWikiError(
          OPS_WIKI_CODES.expectedVersionRequired,
          "upload 缺少 mode 或 expected；新建请显式 expected: null。",
          428
        );
      }
    }

    const expectedResolution = parseExpectedField(raw, operation, mode);
    const expected = expectedResolution.kind === "null" ? null : expectedResolution.value;

    if (operation === "upload") {
      if (typeof raw.markdown !== "string") {
        throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "upload 目标必须提供 markdown 字符串。", 400);
      }
    }
    if (operation === "create" || operation === "update") {
      if (raw.content !== undefined && typeof raw.content !== "string") {
        throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "content 必须是字符串。", 400);
      }
      if (raw.frontmatter !== undefined && !isPlainObject(raw.frontmatter)) {
        throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "frontmatter 必须是对象。", 400);
      }
    }
    if (operation === "restore") {
      if (typeof raw.version_id !== "string" || !raw.version_id.trim()) {
        throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "restore 目标必须提供 version_id。", 400);
      }
    }
    if (raw.source_file_name !== undefined && typeof raw.source_file_name !== "string") {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "source_file_name 必须是字符串。", 400);
    }

    let frontmatter: Record<string, unknown> | undefined;
    if (isPlainObject(raw.frontmatter)) {
      frontmatter = { ...raw.frontmatter };
      if (operation === "update" && Object.prototype.hasOwnProperty.call(frontmatter, "allowed_roles")) {
        throw new OpsWikiError(
          OPS_WIKI_CODES.aclChangeForbidden,
          "正文工具不修改对象 ACL；修改授权请使用 gov_wiki_access_apply。",
          400
        );
      }
    }

    parsed.push({
      key: normalizedKey,
      operation,
      expected,
      ...(mode ? { mode } : {}),
      ...(typeof raw.markdown === "string" ? { markdown: raw.markdown } : {}),
      ...(typeof raw.content === "string" ? { content: raw.content } : {}),
      ...(frontmatter ? { frontmatter } : {}),
      ...(typeof raw.version_id === "string" ? { version_id: raw.version_id.trim() } : {}),
      ...(typeof raw.source_file_name === "string" ? { source_file_name: raw.source_file_name } : {}),
      confirmed_empty: resolveBooleanField(raw.confirmed_empty, "confirmed_empty"),
      confirmed_all: resolveBooleanField(raw.confirmed_all, "confirmed_all")
    });
  }
  return parsed;
}

interface ContentAnalysis {
  payload: ParsedContentTarget & { preview_digest?: string; target_hash: string };
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  targetHash: string;
  preview?: unknown;
  /** REQ-0375 P0-1：仅内部传递的当前原文与 restore 历史字节（绝不进公共响应/计划）。 */
  internal?: { originalMarkdown?: string; restoreCandidate?: string };
}

async function analyzeContentTarget(
  projectRoot: string,
  target: ParsedContentTarget,
  options?: { expectedPreviewDigest?: string; expectedTargetHash?: string }
): Promise<ContentAnalysis> {
  const currentText = await readWikiBytes(projectRoot, target.key);
  const exists = currentText !== null;
  const currentVersion = exists ? wikiContentHash(currentText!) : null;
  const wantsCreate = target.operation === "create" || (target.operation === "upload" && target.mode === "create");

  if (target.operation === "create" || target.operation === "update") {
    if (wantsCreate) {
      if (exists) {
        throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "目标 Wiki 文档已存在，新建被拒绝。", 409);
      }
    } else {
      if (!exists) {
        throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "目标 Wiki 文档不存在，更新被拒绝。", 409);
      }
      if (currentVersion !== target.expected) {
        throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "文档已被其他修改更新，请重新预检。", 409);
      }
    }
  } else if (target.operation === "upload") {
    if (target.mode === "create") {
      if (exists) {
        throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "目标 Wiki 文档已存在，新建模式被拒绝。", 409);
      }
    } else {
      if (!exists) {
        throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "目标 Wiki 文档不存在，覆盖模式被拒绝。", 409);
      }
      if (currentVersion !== target.expected) {
        throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "文档已被其他修改更新，请重新预检。", 409);
      }
    }
  }

  let targetHash: string;
  let previewDigest: string | undefined;
  let before: Record<string, unknown>;
  let after: Record<string, unknown>;
  let preview: unknown;
  let internal: { originalMarkdown?: string; restoreCandidate?: string } | undefined;

  if (target.operation === "upload") {
    const isCreate = target.mode === "create";
    const access = isCreate
      ? ({ mode: "use_uploaded" } as const)
      : ({ mode: "preserve_current" } as const);
    const uploadPreview = await previewWikiUpload(projectRoot, {
      key: target.key,
      markdown: target.markdown!,
      mode: isCreate ? "create" : "replace",
      ...(target.source_file_name ? { sourceFileName: target.source_file_name } : {}),
      ...(target.expected ? { expected_version: target.expected } : {}),
      access
    });
    const blocking = uploadPreview.access.issues.find((issue) => issue.blocking);
    if (blocking) {
      throw new OpsWikiError(blocking.code, blocking.message, 409);
    }
    if (isCreate) {
      const uploadedAcl = uploadPreview.access.uploaded_acl;
      if (uploadedAcl.state === "missing") {
        throw new OpsWikiError(
          OPS_WIKI_CODES.uploadAccessRequired,
          "新建 Wiki 文档缺少对象授权声明（allowed_roles）；请先在上传内容中声明。",
          400
        );
      }
      if (uploadedAcl.state === "corrupt") {
        throw new OpsWikiError("CONTEXT_ACL_INVALID", "上传文件的授权声明已损坏。", 400);
      }
      if (uploadedAcl.state === "empty" && !target.confirmed_empty) {
        throw new OpsWikiError(
          OPS_WIKI_CODES.uploadAccessRequired,
          "最终授权为空，请确认上传后 Agent 无人可见。",
          400
        );
      }
      if (uploadedAcl.state === "all" && !target.confirmed_all) {
        throw new OpsWikiError(
          OPS_WIKI_CODES.uploadAccessRequired,
          "最终授权为所有角色可见，请完成独立确认。",
          400
        );
      }
    } else {
      // Content tool never changes the object ACL.
      const currentKey = canonicalAclKey(uploadPreview.access.current_acl as { state: string; roles?: string[] });
      const finalKey = canonicalAclKey(uploadPreview.access.final_acl as { state: string; roles?: string[] });
      if (currentKey !== finalKey) {
        throw new OpsWikiError(
          OPS_WIKI_CODES.aclChangeForbidden,
          "正文工具不改对象 ACL；修改授权请使用 gov_wiki_access_apply。",
          400
        );
      }
    }
    if (options?.expectedPreviewDigest !== undefined && uploadPreview.access.preview_digest !== options.expectedPreviewDigest) {
      throw new OpsWikiError("wiki_upload_preview_stale", "上传预检已过期，请重新预检后提交。", 409);
    }
    previewDigest = uploadPreview.access.preview_digest;
    targetHash = wikiContentHash(uploadPreview.proposedMarkdown);
    preview = uploadPreview;
    if (currentText !== null) internal = { originalMarkdown: currentText };
    before = {
      key: target.key,
      exists,
      current_file_version: currentVersion,
      acl: uploadPreview.access.current_acl
    };
    after = {
      key: target.key,
      operation: target.mode === "create" ? "upload_create" : "upload_replace",
      target_file_version: targetHash,
      acl: uploadPreview.access.final_acl,
      direction: uploadPreview.access.direction,
      access_unchanged: !isCreate
    };
  } else if (target.operation === "create" || target.operation === "update") {
    const isCreate = target.operation === "create";
    const frontmatter = target.frontmatter ? { ...target.frontmatter } : undefined;
    if (isCreate) {
      if (!frontmatter || !Object.prototype.hasOwnProperty.call(frontmatter, "allowed_roles")) {
        throw new OpsWikiError(
          OPS_WIKI_CODES.uploadAccessRequired,
          "新建 Wiki 文档必须显式声明 allowed_roles；正文工具不改写对象 ACL。",
          400
        );
      }
    }
    const writeInput: WikiWriteInput = {
      ...(frontmatter ? { frontmatter: frontmatter as WikiFrontmatter } : {}),
      ...(target.content !== undefined ? { content: target.content } : {}),
      ...(isCreate ? {} : { expected_version: target.expected as string })
    };
    const writePreview = await previewWikiWrite(projectRoot, target.key, writeInput);
    const proposedAclKey = aclKeyOfMarkdown(writePreview.proposedMarkdown);
    if (isCreate) {
      const proposed = parseObjectAcl(
        readAclDeclaration(writePreview.proposedMarkdown).value,
        readAclDeclaration(writePreview.proposedMarkdown).declared
      ) as { state: string; roles?: string[] };
      if (proposed.state === "corrupt") {
        throw new OpsWikiError("CONTEXT_ACL_INVALID", "对象授权声明非法。", 400);
      }
      if (proposed.state === "missing") {
        throw new OpsWikiError(
          OPS_WIKI_CODES.uploadAccessRequired,
          "新建 Wiki 文档缺少对象授权声明（allowed_roles）。",
          400
        );
      }
      if (proposed.state === "empty" && !target.confirmed_empty) {
        throw new OpsWikiError(OPS_WIKI_CODES.uploadAccessRequired, "最终授权为空，请先确认。", 400);
      }
      if (proposed.state === "all" && !target.confirmed_all) {
        throw new OpsWikiError(OPS_WIKI_CODES.uploadAccessRequired, "最终授权为所有角色可见，请完成独立确认。", 400);
      }
    } else {
      const currentAclKey = aclKeyOfMarkdown(currentText ?? "");
      if (currentAclKey !== proposedAclKey) {
        throw new OpsWikiError(
          OPS_WIKI_CODES.aclChangeForbidden,
          "正文工具不改对象 ACL；修改授权请使用 gov_wiki_access_apply。",
          400
        );
      }
    }
    targetHash = wikiContentHash(writePreview.proposedMarkdown);
    preview = writePreview;
    const afterAcl = isCreate
      ? normalizeAclForSummary(writePreview.proposedMarkdown)
      : normalizeAclForSummary(currentText ?? "");
    if (currentText !== null) internal = { originalMarkdown: currentText };
    before = {
      key: target.key,
      exists,
      current_file_version: currentVersion,
      acl: currentText ? normalizeAclForSummary(currentText) : { state: "missing" }
    };
    after = {
      key: target.key,
      operation: isCreate ? "create" : "update",
      target_file_version: targetHash,
      acl: afterAcl,
      ...(isCreate ? {} : { acl_unchanged: true })
    };
  } else {
    // restore
    if (!exists) {
      throw new OpsWikiError("WIKI_NOT_FOUND", "Wiki 文档不存在。", 404);
    }
    if (currentVersion !== target.expected) {
      throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "文档已被其他修改更新，请重新预检。", 409);
    }
    const detail = await readWikiVersion(projectRoot, target.key, target.version_id!);
    if (normalizeWikiKey(detail.key) !== target.key) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.restoreKeyMismatch,
        "版本记录的历史 key 与当前规范化目标 key 不一致，已拒绝恢复。",
        400
      );
    }
    parseMarkdownFrontmatter(detail.rawMarkdown);
    assertMarkdownFrontmatterEngine(detail.rawMarkdown);
    const restorePreview = await previewWikiVersionRestore(projectRoot, target.key, target.version_id!);
    if (restorePreview.key !== target.key) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.restoreKeyMismatch,
        "版本恢复目标 key 与当前规范化目标 key 不一致。",
        400
      );
    }
    parseMarkdownFrontmatter(restorePreview.proposedMarkdown);
    assertMarkdownFrontmatterEngine(restorePreview.proposedMarkdown);
    const currentAclKey = aclKeyOfMarkdown(currentText ?? "");
    const restoredAclKey = aclKeyOfMarkdown(restorePreview.proposedMarkdown);
    if (currentAclKey !== restoredAclKey) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.aclChangeForbidden,
        "恢复文本工具不改对象 ACL。",
        400
      );
    }
    targetHash = wikiContentHash(restorePreview.proposedMarkdown);
    preview = restorePreview;
    internal = {
      ...(currentText !== null ? { originalMarkdown: currentText } : {}),
      restoreCandidate: restorePreview.proposedMarkdown
    };
    before = {
      key: target.key,
      exists,
      current_file_version: currentVersion,
      acl: normalizeAclForSummary(currentText ?? "")
    };
    after = {
      key: target.key,
      operation: "restore",
      restore_from_version_id: target.version_id,
      target_file_version: targetHash,
      acl: normalizeAclForSummary(currentText ?? ""),
      acl_unchanged: true
    };
  }

  if (options?.expectedTargetHash !== undefined && targetHash !== options.expectedTargetHash) {
    throw new OpsWikiError(OPS_WIKI_CODES.writeConflict, "目标内容与预检不一致，请重新预检。", 409);
  }

  const payload: ParsedContentTarget & { preview_digest?: string; target_hash: string } = {
    ...target,
    ...(previewDigest ? { preview_digest: previewDigest } : {}),
    target_hash: targetHash
  };
  return { payload, before, after, targetHash, preview, ...(internal ? { internal } : {}) };
}

function normalizeAclForSummary(markdown: string): { state: string; roles?: string[] } {
  const declaration = readAclDeclaration(markdown);
  const acl = parseObjectAcl(declaration.value, declaration.declared) as { state: string; roles?: string[] };
  return acl.state === "roles" ? { state: "roles", roles: [...(acl.roles ?? [])].sort() } : { state: acl.state };
}

export class OpsWikiContentAdapter implements OpsToolAdapter {
  readonly toolName = OPS_TOOL_WIKI_CONTENT;
  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT] = true as const;

  private readonly partialWrites = new Set<string>();

  operationAudit() {
    return {
      filePath: "wiki/.lucy-history/index.json",
      changeType: "wiki_mcp_content_apply",
      assetKind: "wiki" as const
    };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    return parseContentTargets(request);
  }

  targetId(target: unknown): string {
    return (target as ParsedContentTarget).key;
  }

  connectionId(): string {
    return "";
  }

  targetAuth(target: unknown): { wikiKey: string } {
    return { wikiKey: (target as ParsedContentTarget).key };
  }

  async buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    const targets = parseContentTargets(ctx.request);
    const perTarget: OpsPlanTarget[] = [];
    for (const target of targets) {
      const analysis = await analyzeContentTarget(ctx.projectRoot, target);
      let wikiInitialReaders: string | undefined;
      if (target.expected === null) {
        const preset = resolveWikiInitialReaders(ctx.grants ?? [], target.key);
        const acl = analysis.after.acl as { state: string; roles?: string[] };
        const roles = acl.state === "all" ? ["*"] : acl.state === "empty" ? [] : normalizeOpsTargetRoles(acl.roles);
        if (!preset || !roles || JSON.stringify(preset.roles) !== JSON.stringify(roles)) {
          throw new OpsWikiError(OPS_WIKI_CODES.initialReadersRequired,
            "初始读者须与唯一有效的所有者预设完全一致。请保留草稿，联系所有者复核或由有权管理员在 Wiki 页面预建受限文档后更新。", 403);
        }
        wikiInitialReaders = JSON.stringify(preset);
        analysis.after.initial_readers = preset;
        analysis.after.visibility = acl.state === "empty" ? "无人可见" : acl.state === "all" ? "全部角色可见" : "仅指定角色可见";
      }
      const planTarget: OpsPlanTarget = {
        id: target.key,
        groupId: "wiki-content-batch",
        connectionId: "",
        payload: analysis.payload as unknown as Record<string, unknown>,
        before: analysis.before,
        after: analysis.after,
        blockers: [],
        writeSet: [`wiki/${target.key}`, "wiki/.lucy-history/index.json"],
        audit: {
          changeType: `wiki_mcp_${target.operation}`,
          assetKind: "wiki",
          targetId: target.key,
          filePath: `wiki/${target.key}`,
          oldSummary: analysis.before,
          newSummary: analysis.after
        },
        meta: { wikiKey: target.key, ...(wikiInitialReaders ? { wikiInitialReaders } : {}) }
      };
      const internalFacts: DirectPreviewInternalFacts = {
        ...(analysis.internal?.originalMarkdown !== undefined
          ? { original: { origin: "read", markdown: analysis.internal.originalMarkdown } }
          : {}),
        ...(analysis.internal?.restoreCandidate !== undefined
          ? { restoreCandidate: analysis.internal.restoreCandidate }
          : {})
      };
      if (internalFacts.original !== undefined || internalFacts.restoreCandidate !== undefined) {
        setDirectPreviewInternalFacts(planTarget, internalFacts);
      }
      perTarget.push(planTarget);
    }
    return {
      perTarget,
      groups: [
        {
          id: "wiki-content-batch",
          memberIds: perTarget.map((target) => target.id),
          sharedFiles: ["wiki/.lucy-history/index.json"]
        }
      ],
      blockers: []
    };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<void> {
    await withWikiWriteQueue(async () => {
      try {
        await recheckAuthorityInsideLock(ctx, this.toolName);

        // ── full preflight under the lock (all-or-nothing) ────────────────
        const prepared: Array<{
          member: OpsPlanTarget;
          payload: ParsedContentTarget & { preview_digest?: string; target_hash: string };
        }> = [];
        for (const member of ctx.members) {
          const payload = member.payload as unknown as ParsedContentTarget & {
            preview_digest?: string;
            target_hash: string;
          };
          // 升级前已生成的创建计划没有预设版本，须重新预演。
          if (payload.expected === null && !member.meta?.wikiInitialReaders) {
            throw new OpsWikiError(OPS_WIKI_CODES.initialReadersRequired, "请按所有者预设重新预演新建。", 409);
          }
          await analyzeContentTarget(ctx.projectRoot, payload, {
            expectedPreviewDigest: payload.preview_digest,
            expectedTargetHash: payload.target_hash
          });
          prepared.push({ member, payload });
        }

        // ── write phase: any failure after an earlier write is recovery ──
        const actor = mcpActor(ctx.actor);
        const written: string[] = [];
        for (const { member, payload } of prepared) {
          try {
            if (payload.operation === "upload") {
              await commitWikiUploadUnlocked(
                ctx.projectRoot,
                {
                  key: payload.key,
                  markdown: payload.markdown!,
                  mode: payload.mode === "create" ? "create" : "replace",
                  ...(payload.source_file_name ? { sourceFileName: payload.source_file_name } : {}),
                  ...(payload.expected ? { expected_version: payload.expected } : {}),
                  access:
                    payload.mode === "create"
                      ? { mode: "use_uploaded" }
                      : { mode: "preserve_current" },
                  preview_digest: payload.preview_digest!,
                  confirmed_empty: payload.confirmed_empty,
                  confirmed_all: payload.confirmed_all
                },
                actor
              );
            } else if (payload.operation === "create" || payload.operation === "update") {
              const input: WikiWriteInput = {
                ...(payload.frontmatter ? { frontmatter: payload.frontmatter as WikiFrontmatter } : {}),
                ...(payload.content !== undefined ? { content: payload.content } : {}),
                ...(payload.operation === "update" ? { expected_version: payload.expected as string } : {})
              };
              await writeWikiUnlocked(ctx.projectRoot, payload.key, input, actor);
            } else {
              await restoreWikiVersionUnlocked(
                ctx.projectRoot,
                payload.key,
                payload.version_id!,
                actor,
                payload.expected as string
              );
            }
            written.push(payload.key);
            ctx.setEffectPhase(member.id, "written");
            const stored = await readWikiBytes(ctx.projectRoot, payload.key);
            const storedHash = stored === null ? null : wikiContentHash(stored);
            if (storedHash !== payload.target_hash) {
              throw new OpsWikiError(
                "ops_wiki_runtime_unconfirmed",
                "写入后复读内容与预期摘要不一致，运行确认未通过。",
                500
              );
            }
          } catch (error) {
            if (error instanceof OpsAuthorityRecheckDeniedError) throw error;
            // Wiki 服务可能已替换文件，随后才在快照或审计阶段抛错。只有确认原值
            // 未变才能报告无残留失败，首次写入也不得跳过该检查。
            if (!written.includes(payload.key)) {
              const bytes = await readWikiBytes(ctx.projectRoot, payload.key).catch(() => undefined);
              if (bytes === undefined) {
                throw recoveryOutcomeError(error, { written_targets: written, unverified_target: payload.key });
              }
              const actual = bytes === null ? null : wikiContentHash(bytes);
              if (actual !== payload.expected) {
                if (actual === payload.target_hash) {
                  written.push(payload.key);
                  ctx.setEffectPhase(member.id, "written");
                } else {
                  throw recoveryOutcomeError(error, { written_targets: written, unverified_target: payload.key });
                }
              }
            }
            if (written.length > 0) {
              this.partialWrites.add(member.id);
              throw recoveryOutcomeError(error, { written_targets: written, failed_target: payload.key });
            }
            throw failedOutcomeError(error, "wiki_content_apply");
          }
        }
        for (const member of ctx.members) {
          ctx.setEffectPhase(member.id, "activated");
        }
      } catch (error) {
        if (error instanceof OpsAuthorityRecheckDeniedError) throw error;
        const candidate = error as { opsOutcome?: unknown };
        if (candidate?.opsOutcome) throw error;
        throw failedOutcomeError(error, "wiki_content_lock");
      }
    });
  }

  async rollbackGroup(ctx: OpsGroupContext): Promise<OpsRollbackResult> {
    if (ctx.members.some((member) => this.partialWrites.has(member.id))) {
      return { complete: false, detail: "wiki_partial_write_requires_recovery" };
    }
    // Preflight rejects before any write, so a failed group has nothing to roll back.
    return { complete: true };
  }

  async verifyGroup(ctx: OpsGroupContext): Promise<OpsGroupVerifyResult> {
    const members: OpsGroupVerifyResult["members"] = [];
    for (const member of ctx.members) {
      const payload = member.payload as unknown as { key?: string; target_hash?: string };
      try {
        const bytes = payload.key ? await readWikiBytes(ctx.projectRoot, payload.key) : null;
        const hash = bytes === null ? null : wikiContentHash(bytes);
        members.push({
          id: member.id,
          state: hash !== null && hash === payload.target_hash ? "succeeded" : "unknown"
        });
      } catch {
        members.push({ id: member.id, state: "unknown" });
      }
    }
    return { members };
  }
}

// ─── gov_wiki_access_apply ────────────────────────────────────────────────────

interface ParsedAccessTarget {
  key: string;
  expected_version: string;
  targetRoles: string[];
}

export function parseAccessRequest(request: Record<string, unknown>): {
  items: ParsedAccessTarget[];
  action: WikiBatchAccessAction;
  operationId: string;
  confirmedEmpty: boolean;
  confirmedAll: boolean;
} {
  const rawItems = request.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new OpsWikiError("wiki_batch_empty", "请至少选择一篇文档。", 400);
  }
  if (rawItems.length > MAX_WIKI_TARGETS) {
    throw new OpsWikiError(
      "wiki_batch_limit_exceeded",
      `一次最多处理 ${MAX_WIKI_TARGETS} 篇文档。`,
      400
    );
  }
  const byKey = new Map<string, string>();
  for (const raw of rawItems) {
    if (!isPlainObject(raw) || typeof raw.key !== "string") {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "items[].key 必须是字符串。", 400);
    }
    const key = normalizeOpsWikiKey(raw.key);
    if (!key) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.pathForbidden,
        "Wiki 目标路径非法（禁止 ..、%2e%2e、\\、//、根 /、./、通配符与 NUL 字节）。",
        400
      );
    }
    if (raw.expected_version !== undefined && typeof raw.expected_version !== "string") {
      throw new OpsWikiError(OPS_WIKI_CODES.targetInvalid, "items[].expected_version 必须是字符串。", 400);
    }
    const expectedVersion = typeof raw.expected_version === "string" ? raw.expected_version.trim() : "";
    if (!expectedVersion) {
      throw new OpsWikiError(
        OPS_WIKI_CODES.expectedVersionRequired,
        `ACL 变更必须为每个文档提供 expected_version：${key}`,
        428
      );
    }
    const existing = byKey.get(key);
    if (existing !== undefined && existing !== expectedVersion) {
      throw new OpsWikiError("wiki_batch_preview_stale", `同一文档携带了不同的版本：${key}`, 409);
    }
    byKey.set(key, expectedVersion);
  }

  let action: WikiBatchAccessAction;
  try {
    action = normalizeBatchAction(request.action);
  } catch (error) {
    const mapped = asOpsWikiError(error);
    throw new OpsWikiError(mapped.code, mapped.message, mapped.statusCode);
  }
  const requestedRoles = action.mode === "add" ? action.role_ids : action.allowed_roles;
  let targetRoles: string[];
  if (action.mode === "replace" && requestedRoles.length === 0) {
    // Narrowing to an explicit empty ACL (无人可见) is allowed; commit still
    // requires `confirmed_empty`.
    targetRoles = [];
  } else {
    const normalizedRoles = normalizeOpsTargetRoles(requestedRoles);
    if (!normalizedRoles) {
      throw new OpsWikiError("CONTEXT_ACL_INVALID", "目标角色集合不合法。", 400);
    }
    targetRoles = normalizedRoles;
  }

  const operationIdRaw = typeof request.operation_id === "string" ? request.operation_id.trim() : "";
  const operationId = operationIdRaw || `wbo-${randomUUID()}`;
  const confirmedEmpty = resolveBooleanField(request.confirmed_empty, "confirmed_empty");
  const confirmedAll = resolveBooleanField(request.confirmed_all, "confirmed_all");

  const items = [...byKey.entries()]
    .map(([key, expected_version]) => ({
      key,
      expected_version,
      targetRoles
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
  return { items, action, operationId, confirmedEmpty, confirmedAll };
}

export class OpsWikiAccessAdapter implements OpsToolAdapter {
  readonly toolName = OPS_TOOL_WIKI_ACCESS;
  readonly [OPS_AUTHORITY_EXECUTION_CONTRACT] = true as const;

  operationAudit() {
    return {
      filePath: "wiki/.lucy-history/index.json",
      changeType: "wiki_mcp_access_apply",
      assetKind: "wiki" as const
    };
  }

  parseTargets(request: Record<string, unknown>): unknown[] {
    return parseAccessRequest(request).items;
  }

  targetId(target: unknown): string {
    return (target as ParsedAccessTarget).key;
  }

  connectionId(): string {
    return "";
  }

  targetAuth(target: unknown): { wikiKey: string; targetRoles: string[] } {
    const parsed = target as ParsedAccessTarget;
    return { wikiKey: parsed.key, targetRoles: parsed.targetRoles };
  }

  async buildPlan(ctx: OpsPlanBuildContext): Promise<OpsPlanDraft> {
    const parsed = parseAccessRequest(ctx.request);
    const items = parsed.items.map((item) => ({
      key: item.key,
      expected_version: item.expected_version
    }));
    const plan = await previewWikiAccessBatch(ctx.projectRoot, {
      items,
      action: parsed.action,
      operation_id: parsed.operationId
    });
    if (plan.blocking) {
      const issue = plan.items.flatMap((item) => item.issues).find((entry) => entry.blocking);
      const code = issue?.code === "wiki_batch_version_stale"
        ? OPS_WIKI_CODES.writeConflict
        : issue?.code ?? "wiki_batch_blocked";
      throw new OpsWikiError(
        code,
        issue?.message ?? "批量授权存在阻断问题。",
        code === OPS_WIKI_CODES.writeConflict ? 409 : 400
      );
    }
    const rolesByKey = new Map(parsed.items.map((item) => [item.key, item.targetRoles]));
    const perTarget: OpsPlanTarget[] = plan.items.map((item) => ({
      id: item.key,
      groupId: "wiki-access-batch",
      connectionId: "",
      payload: {
        operation_id: parsed.operationId,
        plan_digest: plan.plan_digest,
        action: parsed.action,
        items,
        confirmed_empty: parsed.confirmedEmpty,
        confirmed_all: parsed.confirmedAll,
        key: item.key
      },
      before: {
        key: item.key,
        file_version: item.file_version,
        current_acl: item.current_acl
      },
      after: {
        key: item.key,
        next_acl: item.next_acl,
        direction: item.direction,
        noop: item.noop
      },
      blockers: [],
      writeSet: [`wiki/${item.key}`, "wiki/.lucy-history/index.json"],
      audit: {
        changeType: "wiki_mcp_access_update",
        assetKind: "wiki",
        targetId: item.key,
        filePath: `wiki/${item.key}`,
        oldSummary: { acl: item.current_acl },
        newSummary: { acl: item.next_acl, direction: item.direction }
      },
      meta: {
        wikiKey: item.key,
        targetRoles: rolesByKey.get(item.key) ?? []
      }
    }));
    return {
      perTarget,
      groups: [
        {
          id: "wiki-access-batch",
          memberIds: perTarget.map((target) => target.id),
          sharedFiles: ["wiki/.lucy-history/index.json"]
        }
      ],
      blockers: []
    };
  }

  async executeGroup(ctx: OpsGroupContext): Promise<void> {
    await withWikiWriteQueue(async () => {
      try {
        await recheckAuthorityInsideLock(ctx, this.toolName);

        const firstPayload = ctx.members[0]?.payload as
          | {
              operation_id?: string;
              plan_digest?: string;
              action?: unknown;
              items?: Array<{ key: string; expected_version: string }>;
              confirmed_empty?: boolean;
              confirmed_all?: boolean;
            }
          | undefined;
        if (!firstPayload?.operation_id || !firstPayload.plan_digest) {
          throw new OpsWikiError("ops_plan_not_found", "批量授权计划载荷缺失。", 400);
        }
        const items = Array.isArray(firstPayload.items) ? firstPayload.items : [];
        const memberKeys = ctx.members.map((member) => member.id).sort();
        const itemKeys = items.map((item) => item.key).sort();
        if (
          memberKeys.length !== itemKeys.length ||
          memberKeys.some((key, index) => key !== itemKeys[index])
        ) {
          throw new OpsWikiError("ops_plan_target_set_mismatch", "批量授权目标集合与计划不一致。", 409);
        }

        // Re-read every baseline + Role graph under the lock; a stale plan
        // rejects the WHOLE batch before any write or journal row.
        const fresh = await previewWikiAccessBatch(ctx.projectRoot, {
          items,
          action: firstPayload.action,
          operation_id: firstPayload.operation_id
        });
        if (fresh.plan_digest !== firstPayload.plan_digest) {
          throw new OpsWikiError("wiki_batch_preview_stale", "批量预检已过期，请重新预检后提交。", 409);
        }
        if (fresh.blocking) {
          const issue = fresh.items.flatMap((item) => item.issues).find((entry) => entry.blocking);
          throw new OpsWikiError(
            issue?.code === "wiki_batch_version_stale" ? OPS_WIKI_CODES.writeConflict : issue?.code ?? "wiki_batch_blocked",
            issue?.message ?? "批量授权存在阻断问题。",
            issue?.code === "wiki_batch_version_stale" ? 409 : 400
          );
        }
        const needsEmpty = fresh.items.some((item) => item.next_acl.state === "empty");
        const needsAll = fresh.items.some((item) => item.next_acl.state === "all");
        if (needsEmpty && firstPayload.confirmed_empty !== true) {
          throw new OpsWikiError("wiki_batch_blocked", "批量授权包含无人可见的文档，请确认后提交。", 400);
        }
        if (needsAll && firstPayload.confirmed_all !== true) {
          throw new OpsWikiError("wiki_batch_blocked", "批量授权包含所有角色可见的文档，请完成独立确认。", 400);
        }

        let result;
        try {
          result = await commitWikiAccessBatchUnlocked(
            ctx.projectRoot,
            {
              operation_id: firstPayload.operation_id,
              plan_digest: firstPayload.plan_digest,
              idempotency_key: `ops-wiki-access:${ctx.executionId}:${firstPayload.operation_id}`,
              items,
              action: firstPayload.action,
              confirmed_empty: firstPayload.confirmed_empty,
              confirmed_all: firstPayload.confirmed_all
            },
            mcpActor(ctx.actor)
          );
        } catch (error) {
          throw failedOutcomeError(error, "wiki_access_apply");
        }

        const problematic = result.items.filter(
          (item) => item.status === "failed" || item.status === "conflict" || item.status === "not_run"
        );
        const applied = result.items.filter((item) => item.status === "applied");
        if (result.status !== "completed" || problematic.length > 0) {
          const firstProblem = problematic[0];
          const error = new OpsWikiError(
            firstProblem?.error_code ?? OPS_WIKI_CODES.batchFailed,
            firstProblem?.error_message ?? "批量授权未能完整完成。",
            firstProblem?.error_code === "wiki_write_conflict" ? 409 : 500
          );
          if (applied.length > 0) {
            throw recoveryOutcomeError(error, {
              applied_targets: applied.map((item) => item.key),
              failed_targets: problematic.map((item) => item.key)
            });
          }
          throw failedOutcomeError(error, "wiki_access_apply");
        }
        for (const member of ctx.members) {
          ctx.setEffectPhase(member.id, "activated");
        }
      } catch (error) {
        if (error instanceof OpsAuthorityRecheckDeniedError) throw error;
        const candidate = error as { opsOutcome?: unknown };
        if (candidate?.opsOutcome) throw error;
        throw failedOutcomeError(error, "wiki_access_lock");
      }
    });
  }

  async rollbackGroup(): Promise<OpsRollbackResult> {
    // No effect happens before preflight; partial systemic failures are reported
    // as recovery_required by executeGroup.
    return { complete: true };
  }
}
