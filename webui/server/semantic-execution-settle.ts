import { managedExecution } from "./semantic-execution-root.js";
/**
 * REQ-0148 — 语义正式发布后问数面装载（执行层结算）与 SEMANTIC_EXECUTION_STALE 拦截。
 *
 * 合同（Spec lucy-20261201-semantic-publish-execution-reload）：
 *   - 正式发布在索引确认之后自动重载一次执行层，重载窗从停止前一直握到内部读回结束
 *     （不得沿用现行重载函数返回时放掉重载窗的返回点）。
 *   - 预算沿用 P1-69：排空最多 20 秒，整次重载调用最多 60 秒；读回不占排空预算。
 *   - 读回用内部凭据直连执行层，不走发布者的 Token；确认只看度量定义且定义必须
 *     写在独立源文件里。
 *   - 失败期间，本次度量定义有变的源返回 SEMANTIC_EXECUTION_STALE，不返回旧编译；
 *     未改源仍返回事实行。YAML 不回滚。
 *   - 仅 failed 的 release 可重试；冷却 60 秒；在途返回 already_running；
 *     全局重载仍只有所有者可调用（本模块不开放全局重载）。
 */

import { mkdir, readFile, rename, rm, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { recordConfigChange } from "./admin/audit.js";
import { scheduleConfigReload } from "./runtime/config-reload-coalescer.js";
import {
  acquireMcpReloadWindow,
  reloadInflightGraceMs,
  type McpReloadLease
} from "./runtime/mcp-process-work.js";
import {
  computeSemanticDefinitionsDigest,
  verifiedSourceMeasures,
  independentOverlayCoversAccepted,
  readAcceptedDefinitionsFromDisk,
  readOverlayMeasuresFromDisk,
  readbackCoversAccepted,
  type PublicationManifests,
  type SemanticMeasureDef
} from "./semantic-execution-defs.js";
import {
  parseStaleStoreText,
  type StaleStoreData,
  type StaleStoreSource
} from "./semantic-execution-stale-store.js";

export type SemanticExecutionStatus = "unconfirmed" | "confirmed" | "failed" | "unknown";

export type SemanticExecutionDetails = {
    revision?: string;
    results?: Record<string,{status:"confirmed"|"retired"|"pending"|"failed";reason?:string}>;

  /** 度量定义有变的源（"connectionId/sourceName"），不抽样。 */
  changedSources: string[];
  /** 纯描述变更源（截断后的前 32 个，按源名排序）。 */
  describedSources: string[];
  describedTotal: number;
  readbackTruncated?: boolean;
  reloadRequestId?: string;
  windowStartedAt?: string;
  windowFinishedAt?: string;
  /** 最近一次装载/重试尝试时间，供 60 秒冷却判定。 */
  lastAttemptAt?: string;
  detail?: string;
};

/** ACL deny reason（acl 层 snake_case 命名空间）。 */
export const SEMANTIC_EXECUTION_STALE_REASON = "semantic_execution_stale";
/** 对外错误码（Spec 冻结命名）。 */
export const SEMANTIC_EXECUTION_STALE = "SEMANTIC_EXECUTION_STALE";
export const SEMANTIC_EXECUTION_STALE_MESSAGE =
  "新口径尚未装载到问数面：本次定义有变的源在装载确认前不返回旧编译，请等待治理管理员重试装载后再问。";

const STALE_FILE_REL = ".ktx-ui/semantic-execution-stale.json";
/**
 * UAT／单测故障缝（REQ-0148 SPX-05）：故意让「独立源已落盘」的装载在读回阶段失败。
 * 普通发布路径从不创建该文件；存在时才生效。默认 consume=true，命中一次后删除，避免残留打成生产抖动。
 */
export const SEMANTIC_SETTLE_FAULT_FILE_REL = ".ktx-ui/semantic-settle-fault.json";

type StaleStore = StaleStoreData;

export type SemanticSettleFaultMode = "readback_mismatch" | "readback_null";

export type SemanticSettleFault = {
  version: 1;
  mode: SemanticSettleFaultMode;
  /** 限定源键 connectionId/sourceName；省略或空数组＝本轮 settleKeys 全部命中。 */
  sources?: string[];
  /** 命中后是否删除故障文件；默认 true。 */
  consume?: boolean;
};

let staleCache: StaleStore | null = null;
/** After a corrupt/unreadable gate file, retry the disk read at most once per 5s. */
let staleRetryAt = 0;

/** All gate mutations, including an Owner recovery, share this process-local queue. */
let staleStoreQueue: Promise<unknown> = Promise.resolve();
function withStaleStoreMutex<T>(fn: () => Promise<T>): Promise<T> {
  const run = staleStoreQueue.then(fn, fn);
  staleStoreQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function staleCacheIsCurrent(): boolean {
  return staleCache !== null && (staleRetryAt === 0 || Date.now() < staleRetryAt);
}

/** Caller holds the store mutex; successful snapshots remain cached until a write. */
async function readStaleStoreUnlocked(projectRoot: string): Promise<StaleStore> {
  if (managedExecution()) {
    const result=await readStaleFileStrict(projectRoot);
    if (result.unreadable) throw new Error("stale_store_unreadable");
    return {version:1,sources:result.sources};
  }
  if (staleCacheIsCurrent()) return staleCache!;
  try {
    const text = await readFile(path.resolve(projectRoot, STALE_FILE_REL), "utf8");
    const parsed = parseStaleStoreText(text);
    if (!parsed.ok) throw new Error("stale store is not valid");
    staleCache = parsed.store;
    staleRetryAt = 0;
  } catch {
    // Never replace a known non-empty snapshot with an empty one just because
    // the file is temporarily unreadable: that would silently fail open.
    if (!staleCache) staleCache = { version: 1, sources: {} };
    staleRetryAt = Date.now() + 5_000;
  }
  return staleCache;
}

async function readStaleStore(projectRoot: string): Promise<StaleStore> {
  if (staleCacheIsCurrent()) return staleCache!;
  // Serialize cold/retry reads with commits so a late read cannot replace a
  // freshly committed cache snapshot with an older file version.
  return withStaleStoreMutex(() => readStaleStoreUnlocked(projectRoot));
}

export type StaleFileSource = StaleStoreSource;
export type StaleFileRead = {
  unreadable: boolean;
  sources: Record<string, StaleFileSource>;
  hasLastKnownSnapshot: boolean;
};

/**
 * REQ-0149 D2 — strict, read-only view of the gate file for the diagnostic API.
 * It never writes the cache and never turns an unreadable file into "0 stale".
 */
export async function readStaleFileStrict(projectRoot: string): Promise<StaleFileRead> {
  try {
    const text = await readFile(path.resolve(projectRoot, STALE_FILE_REL), "utf8");
    const parsed = parseStaleStoreText(text);
    if (!parsed.ok) throw new Error("stale store is not valid");
    return {
      unreadable: false,
      sources: parsed.store.sources,
      hasLastKnownSnapshot: true
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { unreadable: false, sources: {}, hasLastKnownSnapshot: true };
    }
    const last = staleCache?.sources;
    const hasLastKnownSnapshot = Boolean(last && Object.keys(last).length > 0);
    return {
      unreadable: true,
      sources: hasLastKnownSnapshot ? { ...last } : {},
      hasLastKnownSnapshot
    };
  }
}

async function writeStaleStore(projectRoot: string, store: StaleStore): Promise<void> {
  const abs = path.resolve(projectRoot, STALE_FILE_REL);
  await mkdir(path.dirname(abs), { recursive: true });
  const temp = path.join(path.dirname(abs), `.semantic-execution-stale.tmp-${randomUUID()}`);
  try {
    await writeFile(temp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
    await rename(temp, abs);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
  staleCache = store;
  staleRetryAt = 0;
}

export type StaleArmMetadata = {
  waitingDigest?: string | null;
  waitingGeneration?: string | null;
};

export async function armSemanticExecutionStale(
  projectRoot: string,
  releaseId: string,
  sourceKeys: string[],
  metadataBySource?: Record<string, StaleArmMetadata>
): Promise<void> {
  if (sourceKeys.length === 0) return;
  await withStaleStoreMutex(async () => {
    const current = await readStaleStoreUnlocked(projectRoot);
    const store: StaleStore = { version: 1, sources: { ...current.sources } };
    const armedAt = new Date().toISOString();
    for (const key of sourceKeys) {
      const metadata = metadataBySource?.[key];
      const entry: StaleStoreSource = { releaseId, armedAt };
      if (metadata?.waitingDigest !== undefined) entry.waitingDigest = metadata.waitingDigest;
      if (metadata?.waitingGeneration !== undefined) entry.waitingGeneration = metadata.waitingGeneration;
      store.sources[key] = entry;
    }
    await writeStaleStore(projectRoot, store);
  });
}

/** Caller holds the store mutex. Never mutate the published cache before rename. */
async function clearSemanticExecutionStaleUnlocked(
  projectRoot: string,
  sourceKeys: string[]
): Promise<void> {
  if (sourceKeys.length === 0) return;
  const current = await readStaleStoreUnlocked(projectRoot);
  const store: StaleStore = { version: 1, sources: { ...current.sources } };
  let removed = false;
  for (const key of sourceKeys) {
    if (store.sources[key]) {
      delete store.sources[key];
      removed = true;
    }
  }
  if (removed) await writeStaleStore(projectRoot, store);
}

export async function clearSemanticExecutionStale(
  projectRoot: string,
  sourceKeys: string[]
): Promise<void> {
  if (sourceKeys.length === 0) return;
  await withStaleStoreMutex(() => clearSemanticExecutionStaleUnlocked(projectRoot, sourceKeys));
}

/**
 * Keep the recovery snapshot, audit intent and clear in the same mutation
 * window as publish settlement. The scoped clear already owns the lock, so it
 * must not enqueue another mutation behind itself.
 */
export async function withSemanticExecutionStaleTransaction<T>(
  projectRoot: string,
  fn: (store: {
    read: () => Promise<StaleFileRead>;
    clear: (sourceKeys: string[]) => Promise<void>;
  }) => Promise<T>
): Promise<T> {
  return withStaleStoreMutex(() => fn({
    read: () => readStaleFileStrict(projectRoot),
    clear: (sourceKeys) => clearSemanticExecutionStaleUnlocked(projectRoot, sourceKeys)
  }));
}

/**
 * 问数热路径使用。读盘只在缓存缺失时发生；写入都经过本模块，进程内一致。
 * 进程重启后首次访问会从文件恢复，冷启动清空即无拦截。
 *
 * projectRoot 可省略：省略时用本模块缓存的项目根（首次解析后不再重复
 * stat/向上查找），避免把 root 解析 I/O 加进每一次问数调用的热路径。
 */
export async function isSemanticExecutionStale(
  projectRoot: string | undefined,
  connectionId: string,
  sourceName: string
): Promise<boolean> {
  if (managedExecution()) {
    const root=projectRoot ?? await semanticExecutionProjectRoot();
    try {
      const { readPublishAuthority }=await import("./publish-authority.js");
      const proof=await readPublishAuthority(root,{executionSource:{connectionId,sourceName}});
      const {pinExecution,pinSeed}=await import("./proxy/execution-pin.js");
      if (proof.state==="proven") {pinExecution(root,connectionId,sourceName,proof);return false;}
      if (proof.reason!=="baseline_missing") return true;
      const {readView}=await import("./semantic-execution-root.js");
      const stale=await readStaleFileStrict(root);
      const view=await readView(root);
      pinSeed(root,view.boot);
      return view.generation!==0 || stale.unreadable || !!stale.sources[connectionId+"/"+sourceName];
    } catch {return true;}
  }
  const store = await readStaleStore(projectRoot ?? (await semanticExecutionProjectRoot()));
  return Boolean(store.sources[`${connectionId}/${sourceName}`]);
}

let cachedProjectRoot: string | null = null;

/** 本模块缓存的项目根解析（问数热路径用；显式传 root 时不走这里）。 */
export async function semanticExecutionProjectRoot(): Promise<string> {
  if (cachedProjectRoot) return cachedProjectRoot;
  const { resolveProjectRoot } = await import("./project.js");
  cachedProjectRoot = await resolveProjectRoot();
  return cachedProjectRoot;
}

/** 测试缝：清空进程内缓存（不删文件）并解除装载钩子／在途标记。 */
export function resetSemanticExecutionGateForTests(): void {
  staleCache = null;
  staleRetryAt = 0;
  staleStoreQueue = Promise.resolve();
  settleTestHooks = null;
  settlementInFlight = false;
}

/**
 * 单测钩子：跳过真实 daemon 重载／覆盖读回，不经过故障文件。
 * 生产路径不得调用；afterEach 必须 reset。
 */
export type SemanticSettleTestHooks = {
  /** 跳过排空与执行层重载，直接进入独立源覆盖与读回比对。 */
  skipReload?: boolean;
  /**
   * 覆盖某源的内部读回。返回 `undefined` 表示该源仍走真实读回；
   * 返回 `null` 表示读回失败；返回数组则参与 readbackCoversAccepted。
   */
  readbackOverride?: (sourceKey: string) => SemanticMeasureDef[] | null | undefined;
};

let settleTestHooks: SemanticSettleTestHooks | null = null;

export function setSemanticSettleHooksForTests(hooks: SemanticSettleTestHooks | null): void {
  settleTestHooks = hooks;
}

async function readSettleFault(projectRoot: string): Promise<SemanticSettleFault | null> {
  try {
    const text = await readFile(path.resolve(projectRoot, SEMANTIC_SETTLE_FAULT_FILE_REL), "utf8");
    const parsed = JSON.parse(text) as SemanticSettleFault;
    if (!parsed || parsed.version !== 1) return null;
    if (parsed.mode !== "readback_mismatch" && parsed.mode !== "readback_null") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function consumeSettleFaultFile(projectRoot: string): Promise<void> {
  await rm(path.resolve(projectRoot, SEMANTIC_SETTLE_FAULT_FILE_REL), { force: true }).catch(() => undefined);
}

/**
 * 若故障缝命中该源，返回强制读回结果（null＝读回失败；[]＝与接受口径不一致）。
 * 未命中返回 undefined，调用方继续真实读回。
 */
export async function forcedReadbackFromFault(
  projectRoot: string,
  sourceKey: string
): Promise<SemanticMeasureDef[] | null | undefined> {
  const fault = await readSettleFault(projectRoot);
  if (!fault) return undefined;
  const scoped = Array.isArray(fault.sources) ? fault.sources.filter(Boolean) : [];
  if (scoped.length > 0 && !scoped.includes(sourceKey)) return undefined;
  if (fault.consume !== false) {
    await consumeSettleFaultFile(projectRoot);
  }
  if (fault.mode === "readback_null") return null;
  // mismatch：返回空度量集，独立源文件仍在盘上，触发「读回与接受口径不一致」。
  return [];
}

export type SemanticExecutionReleasePatch = {
  semanticExecutionStatus?: SemanticExecutionStatus;
  semanticExecution?: SemanticExecutionDetails;
};

type UpdateReleaseRecordFn = (
  projectRoot: string,
  releaseId: string,
  patch: SemanticExecutionReleasePatch
) => Promise<unknown>;

export type SettlementOutcome = {
  status: "confirmed" | "failed";
  detail?: string;
  reloadRequestId: string;
  windowStartedAt: string;
  windowFinishedAt: string;
  reloadScheduled?: boolean;
  targetGeneration?: number;
};

let settlementInFlight = false;

/** 是否已有一次装载结算在途（重试路由的 already_running 判定）。 */
export function isSemanticExecutionSettlementInFlight(): boolean {
  return settlementInFlight;
}

export type SemanticExecutionSettleInput = {
  /** Mode captured under the publish lock, including the empty change set. */
  managedAtLock?: boolean;
  reconfirmation?: import("./semantic-execution-proof.js").IndexReconfirmation & {
    receipt: import("./ktx.js").IngestResult;
  };
  projectRoot: string;
  releaseId: string;
  actor: string;
  trigger: "publish" | "restore" | "manual_reindex" | "retry";
  /** 度量定义有变的源；确认与拦截都以它为准。 */
  changed: string[];
  /** 每个度量定义有变的源在发布接受内容里的定义。 */
  acceptedBySource: Record<string, SemanticMeasureDef[]>;
  manifests?: PublicationManifests;
  described: string[];
  describedTotal: number;
  readbackTruncated?: boolean;
  updateReleaseRecord: UpdateReleaseRecordFn;
};

async function readbackSourceDefinitions(
  projectRoot: string,
  sourceKey: string,
  deadlineAt: number
): Promise<SemanticMeasureDef[] | null> {
  const { callUpstreamTool } = await import("./admin/mcp-runtime-reload.js");
  const separator = sourceKey.indexOf("/");
  if (separator <= 0) return null;
  const connectionId = sourceKey.slice(0, separator);
  const sourceName = sourceKey.slice(separator + 1);
  // 直连 KTX upstream（:7878）：工具名是 sl_read_source，不是 Lucy Proxy 包装名 lucy_read_source。
  // 误用 lucy_read_source 会得到「Tool not found」→ call.ok=false → 「内部读回未取得度量定义」。
  const call = await callUpstreamTool(
    "sl_read_source",
    { connectionId, sourceName },
    deadlineAt
  );
  const reject = (reason: string): never => {
    throw new SettleFailed(`源 ${sourceKey} 的内部读回未取得度量定义（${reason}）`);
  };
  if (Date.now() >= deadlineAt) return reject("window_exhausted");
  if (!call.ok) return reject(call.kind === "unavailable" ? "call_timeout" : "upstream_error");
  // sl_read_source returns the source identity and YAML even for a table
  // without measures. An empty expected set must not make missing evidence pass.
  const record = call.payload as { sourceName?: unknown; yaml?: unknown } | undefined;
  if (record?.sourceName !== sourceName) return reject("source_mismatch");
  if (typeof record.yaml !== "string" || !record.yaml.trim()) return reject("empty_source");
  const measures = verifiedSourceMeasures(record.yaml, sourceName);
  if (typeof measures === "string") return reject(measures);
  return measures;
}

/**
 * 一次装载结算：重载执行层 → 内部读回逐源比对 → 落盘问数面状态与拦截。
 * 重载窗从进入本函数一直握到读回结束；结束（无论成败）才放开。
 */
async function settleSemanticExecutionNow(
  input: SemanticExecutionSettleInput
): Promise<SettlementOutcome> {
  if (input.managedAtLock ?? managedExecution()) {
    try {
      const {settleCommitted}=await import("./semantic-execution-proof.js");
      return await settleCommitted(input);
    } finally { settlementInFlight=false; }
  }
  const { projectRoot, releaseId } = input;
  const startedAt = new Date().toISOString();
  const windowStartedAt = startedAt;
  const deadlineAt = Date.now() + 60_000;
  const stageMs: Record<string, number> = {};
  let phase = "admission";
  let phaseStart = performance.now();
  const advance = (next: string) => {
    const now = performance.now();
    stageMs[phase] = Math.round(now - phaseStart);
    phase = next;
    phaseStart = now;
  };
  let verifiedSources = 0;
  const reloadRequestId = `ser-${randomUUID()}`;
  // 确认集为空时没有可读回的证据，不得确认（SC-07：只改 Schema Manifest 的
  // 重试也不得变成 confirmed）。落盘 failed，避免状态悬空成 unknown 后 409。
  if (input.changed.length === 0 && input.described.length === 0) {
    const windowFinishedAt = new Date().toISOString();
    const detail = "确认集为空，未发起执行层装载";
    await input.updateReleaseRecord(projectRoot, releaseId, {
      semanticExecutionStatus: "failed",
      semanticExecution: {
        changedSources: [],
        describedSources: [],
        describedTotal: 0,
        reloadRequestId,
        windowStartedAt,
        windowFinishedAt,
        lastAttemptAt: startedAt,
        detail
      }
    });
    return {
      status: "failed",
      detail,
      reloadRequestId,
      windowStartedAt,
      windowFinishedAt
    };
  }
  try {
    await input.updateReleaseRecord(projectRoot, releaseId, {
      semanticExecutionStatus: "unconfirmed"
    });
  } catch (error) {
    settlementInFlight = false;
    throw error;
  }
  let lease: McpReloadLease | undefined;
  let status: "confirmed" | "failed" = "failed";
  let detail: string | undefined;
  let windowFinishedAt = "";
  /** 失败时武装 STALE 的源：度量变更 ∪ 接受口径未落在独立源文件的源（SC-07）。 */
  const gateSources = new Set<string>(input.changed);
  /** REQ-0292 — accepted definitions per source, used to record the waiting digest. */
  const acceptedForGate: Record<string, SemanticMeasureDef[]> = { ...input.acceptedBySource };
  const skipReload = Boolean(settleTestHooks?.skipReload);
  try {
    if (!skipReload) {
      try {
        lease = acquireMcpReloadWindow(reloadRequestId, deadlineAt);
      } catch (error) {
        detail = error instanceof Error ? error.message : String(error);
        throw new SettleAborted(detail);
      }
    }
    // SC-02：窗一开始就把 reloadRequestId / windowStartedAt 落盘，便于窗内
    // 503 的 requestId 对齐；windowFinishedAt 仍在 finally 写入。
    await input.updateReleaseRecord(projectRoot, releaseId, {
      semanticExecutionStatus: "unconfirmed",
      semanticExecution: {
        changedSources: input.changed,
        describedSources: input.described,
        describedTotal: input.describedTotal,
        ...(input.readbackTruncated ? { readbackTruncated: true } : {}),
        reloadRequestId,
        windowStartedAt,
        lastAttemptAt: startedAt
      }
    });
    if (!skipReload && lease) {
      advance("drain");
      const drainMs = Math.min(20_000, Number(process.env.LUCY_KTX_RELOAD_DRAIN_TIMEOUT_MS) || reloadInflightGraceMs());
      const drained = await lease.waitForIdle(Math.min(drainMs, Math.max(0, deadlineAt - Date.now())));
      if (!drained) {
        detail = "执行层重载等待在途查询结束超时；未停止执行层";
        throw new SettleAborted(detail);
      }
      lease.assertCanProceed();
      // 监管通道优先；不支持监管通道的部署回退 CLI stop/start。两条通道都
      // 接受外部租约：重载窗由本函数持有，不在重载函数返回时放掉。
      advance("reloadAndVerify");
      const { reloadExecutionRuntime } = await import("./admin/mcp-runtime-reload.js");
      const supervisor = await reloadExecutionRuntime({
        projectRoot,
        deadlineAt,
        leaseOverride: lease
      });
      let reloaded = false;
      if (supervisor.reloadStatus === "unsupported") {
        const { reloadKtxMcpExecutionRuntime } = await import("./ktx-mcp-reload.js");
        const fallback = await reloadKtxMcpExecutionRuntime(projectRoot, { deadlineAt, leaseOverride: lease });
        reloaded = fallback.status === "reloaded" || fallback.status === "started";
        detail = fallback.detail;
      } else {
        reloaded =
          supervisor.reloadStatus === "succeeded" &&
          supervisor.configVerification === "verified" &&
          (supervisor.activation ?? "current") === "current";
        detail = supervisor.detail ||
          (supervisor.reloadStatus === "succeeded" ? "执行层重载未取得当前配置验证" : "");
      }
      if (!reloaded) {
        detail = detail || "执行层重载未完成";
        throw new SettleAborted(detail);
      }
      lease.assertCanProceed();
    }

    // 内部读回：度量定义有变的源 + 纯描述变更的源，逐源比对。
    // 重试路径的接受口径从盘面取（失败不回滚 YAML）。
    advance("prepareDefinitions");
    const settleKeys = [...input.changed, ...input.described];
    const missing = settleKeys.filter((key) => !(key in input.acceptedBySource));
    const accepted = {
      ...(await readAcceptedDefinitionsFromDisk(projectRoot, missing, input.manifests)),
      ...input.acceptedBySource
    };
    for (const [key, defs] of Object.entries(accepted)) {
      if (!(key in acceptedForGate)) acceptedForGate[key] = defs;
    }
    // Spec：确认证据必须来自独立源文件；只写在 Manifest 的度量不得 confirmed，
    // 并须武装 SEMANTIC_EXECUTION_STALE（即使本轮只进了 described）。
    const overlayBySource = await readOverlayMeasuresFromDisk(projectRoot, settleKeys);
    advance("readback");
    for (const sourceKey of settleKeys) {
      if (Date.now() >= deadlineAt) throw new SettleFailed("内部读回超出重载窗口（window_exhausted）");
      lease?.assertCanProceed();
      const expected = accepted[sourceKey] ?? [];
      const overlayMeasures = overlayBySource[sourceKey] ?? [];
      if (
        expected.length > 0 &&
        !independentOverlayCoversAccepted(overlayMeasures, expected)
      ) {
        gateSources.add(sourceKey);
        detail = `源 ${sourceKey} 的度量定义未写在独立源文件中，不得确认问数面已装载`;
        throw new SettleFailed(detail);
      }
      const hookReadback = settleTestHooks?.readbackOverride?.(sourceKey);
      const faultReadback =
        hookReadback === undefined
          ? await forcedReadbackFromFault(projectRoot, sourceKey)
          : undefined;
      const readback =
        hookReadback !== undefined
          ? hookReadback
          : faultReadback !== undefined
            ? faultReadback
            : await readbackSourceDefinitions(projectRoot, sourceKey, deadlineAt);
      if (readback === null) {
        detail = `源 ${sourceKey} 的内部读回未取得度量定义`;
        throw new SettleFailed(detail);
      }
      // Coverage alone accepts a stale superset, even after the last measure was deleted.
      if ((gateSources.has(sourceKey) && readback.length !== expected.length) ||
          !readbackCoversAccepted(readback, expected)) {
        detail = `源 ${sourceKey} 的读回度量定义与发布接受内容不一致`;
        throw new SettleFailed(detail);
      }
      verifiedSources += 1;
    }
    if (Date.now() >= deadlineAt) throw new SettleFailed("内部读回超出重载窗口（window_exhausted）");
    status = "confirmed";
  } catch (error) {
    if (error instanceof SettleAborted) {
      status = "failed";
      detail = detail ?? error.message;
    } else if (error instanceof SettleFailed) {
      status = "failed";
      detail = error.message;
    } else {
      status = "failed";
      // A successful reload message is not the cause of a later verification failure.
      detail = phase === "prepareDefinitions" || phase === "readback"
        ? `执行层内部核验失败（${phase}）`
        : detail ?? (error instanceof Error ? error.message : String(error));
    }
  } finally {
    advance("persist");
    windowFinishedAt = new Date().toISOString();
    try {
      if (status === "confirmed") {
        // 先落盘 confirmed，再清拦截：清拦截失败只会让拦截多留一阵
        // （宁可错拦，不可把旧编译当新口径放行）。
        try {
          await input.updateReleaseRecord(projectRoot, releaseId, {
            semanticExecutionStatus: status,
            semanticExecution: {
              changedSources: input.changed,
              describedSources: input.described,
              describedTotal: input.describedTotal,
              ...(input.readbackTruncated ? { readbackTruncated: true } : {}),
              reloadRequestId,
              windowStartedAt,
              windowFinishedAt,
              lastAttemptAt: startedAt,
              ...(detail ? { detail } : {})
            }
          });
        } catch {
          // Route a lost durable acknowledgement through the normal failure
          // path. Never reopen the switch on an in-memory verdict alone.
          status = "failed";
          detail = "执行层确认记录未能保存";
        }
      }
      if (status === "confirmed") {
        try {
          await clearSemanticExecutionStale(projectRoot, [
            ...new Set([...input.changed, ...input.described])
          ]);
        } catch (gateError) {
          console.error(
            `[lucy-semantic] release ${releaseId} confirmed but failed to clear the semantic execution gate; ` +
              "the affected sources stay gated until the next settlement:",
            gateError instanceof Error ? gateError.message : gateError
          );
        }
      } else {
        // 先武装拦截，再落盘 failed：拦截落盘失败只留日志；failed 记录
        // 必须落盘，否则重试被 not_failed 挡成死路。
        try {
          // REQ-0292 — record what the gated sources are waiting for without
          // changing the fail-closed decision. A source whose definitions
          // could not be read earlier still gets a per-source digest over the
          // on-disk accepted definitions (best effort; empty => digest of []).
          const missingDigestKeys = [...gateSources].filter((key) => !(key in acceptedForGate));
          if (missingDigestKeys.length > 0) {
            try {
              const diskAccepted = await readAcceptedDefinitionsFromDisk(projectRoot, missingDigestKeys);
              for (const key of missingDigestKeys) acceptedForGate[key] = diskAccepted[key] ?? [];
            } catch {
              for (const key of missingDigestKeys) acceptedForGate[key] = [];
            }
          }
          const armMetadata: Record<string, StaleArmMetadata> = {};
          for (const key of gateSources) {
            armMetadata[key] = {
              waitingDigest: computeSemanticDefinitionsDigest(acceptedForGate[key] ?? []),
              waitingGeneration: `gen-${releaseId}`
            };
          }
          await armSemanticExecutionStale(projectRoot, releaseId, [...gateSources], armMetadata);
        } catch (gateError) {
          console.error(
            `[lucy-semantic] release ${releaseId} failed to persist the semantic execution gate:`,
            gateError instanceof Error ? gateError.message : gateError
          );
        }
        await input.updateReleaseRecord(projectRoot, releaseId, {
          semanticExecutionStatus: status,
          semanticExecution: {
            changedSources: input.changed,
            describedSources: input.described,
            describedTotal: input.describedTotal,
            ...(input.readbackTruncated ? { readbackTruncated: true } : {}),
            reloadRequestId,
            windowStartedAt,
            windowFinishedAt,
            lastAttemptAt: startedAt,
            ...(detail ? { detail } : {})
          }
        });
      }
    } catch (recordError) {
      console.error(
        `[lucy-semantic] release ${releaseId} failed to persist its semantic execution state:`,
        recordError instanceof Error ? recordError.message : recordError
      );
    }
    advance("audit");
    console.info("[lucy-semantic] settlement", JSON.stringify({
      reloadRequestId, status, stageMs, verifiedSources,
      expectedSources: input.changed.length + input.described.length
    }));
    await recordConfigChange({
      filePath: "semantic-layer/",
      changeType: "semantic_execution_settlement",
      assetKind: "publish",
      actor: input.actor,
      actorType: "ui_admin",
      source: "semantic_publish_settlement",
      targetId: releaseId,
      operation: input.trigger === "retry" ? "semantic_execution_retry" : "semantic_execution_settle",
      oldSummary: { releaseId },
      newSummary: {
        releaseId,
        trigger: input.trigger,
        semanticExecutionStatus: status,
        reloadRequestId,
        windowStartedAt,
        windowFinishedAt,
        changedSourceCount: input.changed.length,
        describedSourceCount: input.described.length,
        ...(detail ? { detail } : {})
      }
    }).catch((auditError) => {
      console.error(
        `[lucy-semantic] release ${releaseId} settlement audit failed:`,
        auditError instanceof Error ? auditError.message : auditError
      );
    });
    lease?.release(status === "confirmed" ? "ok" : "failed"); // 重载窗只在读回与状态落盘结束后放开。
    settlementInFlight = false;
  }
  return { status, detail, reloadRequestId, windowStartedAt, windowFinishedAt };
}

export async function settleSemanticExecution(
  input: SemanticExecutionSettleInput
): Promise<SettlementOutcome> {
  const managedAtLock = input.managedAtLock ?? managedExecution();
  input = { ...input, managedAtLock };
  if (input.reconfirmation) {
    if (!managedAtLock || input.trigger !== "manual_reindex" || input.changed.length || input.described.length)
      throw new Error("unexpected_execution_reconfirmation");
    const { canReconfirmIndex } = await import("./semantic-execution-proof.js");
    if (await canReconfirmIndex(input.projectRoot, input.reconfirmation)) {
      // No daemon restart to schedule. The publication lock and index barrier
      // remain held; settleCommitted takes the exclusive runtime lease.
      settlementInFlight = true;
      const outcome = await settleSemanticExecutionNow(input);
      return { ...outcome, reloadScheduled: false };
    }
    input = { ...input, reconfirmation: undefined };
  }
  if (!managedAtLock && input.changed.length === 0 && input.described.length === 0) {
    return settleSemanticExecutionNow(input);
  }
  const changeType =
    input.trigger === "manual_reindex"
      ? "manual_reindex"
      : input.trigger === "retry"
        ? "semantic_publish_retry"
        : input.trigger === "restore"
          ? "semantic_restore"
          : "semantic_publish";
  let captured: SettlementOutcome | undefined;
  settlementInFlight = true;
  try {
    const scheduled = await scheduleConfigReload(
      input.projectRoot,
      { changeType, actor: input.actor, targetScope: input.releaseId },
      async () => {
        captured = await settleSemanticExecutionNow(input);
        return {
          status: captured.status === "confirmed" ? "reloaded" : "failed",
          detail: captured.detail ?? ""
        };
      },
      { exclusive: true }
    );
    if (captured) {
      captured = {
        ...captured,
        ...(scheduled.reloadScheduled !== undefined ? { reloadScheduled: scheduled.reloadScheduled } : {}),
        ...(scheduled.targetGeneration !== undefined ? { targetGeneration: scheduled.targetGeneration } : {})
      };
    }
  } catch (error) {
    settlementInFlight = false;
    throw error;
  }
  if (!captured) {
    settlementInFlight = false;
    throw new Error("semantic execution settlement returned without an outcome");
  }
  return captured;
}

class SettleAborted extends Error {}
class SettleFailed extends Error {}

/**
 * 重试一条 failed release 的装载。护栏（Spec SC-05）：
 * 仅 failed 可重试；冷却 60 秒；在途 already_running；不第二次停止。
 */
export async function retrySemanticExecution(input: {
  projectRoot: string;
  release: {
    id: string;
    semanticExecutionStatus?: SemanticExecutionStatus;
    semanticExecution?: SemanticExecutionDetails;
  };
  actor: string;
  updateReleaseRecord: UpdateReleaseRecordFn;
  now?: () => Date;
}): Promise<
  | { kind: "not_failed" }
  | { kind: "cooling_down"; retryAfterSeconds: number }
  | { kind: "already_running" }
  | { kind: "settled"; outcome: SettlementOutcome }
> {
  const now = input.now ?? (() => new Date());
  // 在途判定先于 not_failed：结算开始时记录先写成 unconfirmed，此时第二次
  // 重试必须看到 already_running，而不是 409（Spec SC-05）。
  if (isSemanticExecutionSettlementInFlight()) {
    return { kind: "already_running" };
  }
  if (input.release.semanticExecutionStatus !== "failed") {
    return { kind: "not_failed" };
  }
  const lastAttemptAt = input.release.semanticExecution?.lastAttemptAt;
  if (lastAttemptAt) {
    const elapsedMs = now().getTime() - new Date(lastAttemptAt).getTime();
    const cooldownMs = 60_000;
    if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
      return { kind: "cooling_down", retryAfterSeconds: Math.ceil((cooldownMs - elapsedMs) / 1000) };
    }
  }
  const changed = input.release.semanticExecution?.changedSources ?? [];
  const described = input.release.semanticExecution?.describedSources ?? [];
  // 失败不回滚 YAML：接受口径由结算函数从盘面读取。只改 Schema Manifest 的
  // 度量重试也不会变 confirmed —— 读回对不上独立源文件缺失的定义。
  if (managedExecution()) {
    const {withPublishCoordinator}=await import("./publish-coordinator.js");
    const {readCommittedExecutionInput}=await import("./publish-authority.js");
    return withPublishCoordinator("manual_reindex",async ()=>{
      const active=await readCommittedExecutionInput(input.projectRoot);
      if (active.state!=="committed" || active.release.id!==input.release.id ||
          active.release.semanticExecutionStatus!=="failed" ||
          active.release.semanticExecution?.revision!==input.release.semanticExecution?.revision)
        return {kind:"not_failed" as const};
      return {kind:"settled" as const,outcome:await settleSemanticExecution({
        projectRoot:input.projectRoot,releaseId:active.release.id,actor:input.actor,trigger:"retry",
        changed,described,describedTotal:described.length,acceptedBySource:{},updateReleaseRecord:input.updateReleaseRecord})};
    },{projectRoot:input.projectRoot});
  }
  const outcome = await settleSemanticExecution({
    projectRoot: input.projectRoot,
    releaseId: input.release.id,
    actor: input.actor,
    trigger: "retry",
    changed,
    acceptedBySource: {},
    described,
    describedTotal: input.release.semanticExecution?.describedTotal ?? described.length,
    readbackTruncated: input.release.semanticExecution?.readbackTruncated,
    updateReleaseRecord: input.updateReleaseRecord
  });
  return { kind: "settled", outcome };
}

/** 测试与诊断用：确认拦截文件在盘面上存在。 */
export async function staleGateFileExists(projectRoot: string): Promise<boolean> {
  try {
    await stat(path.resolve(projectRoot, STALE_FILE_REL));
    return true;
  } catch {
    return false;
  }
}
