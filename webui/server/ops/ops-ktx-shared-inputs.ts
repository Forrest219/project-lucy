/**
 * REQ-0173 T07（Spec「Ops 批量」/ SC-07）＋ REQ-0161 §4.1「问数可用性」的窄助手。
 *
 * **T07 阶段共享输入**：`lucy_ops_connection_tables` 的计划、锁内执行与恢复核验
 * 各阶段把共享的 `ktx.yaml` 文本**只解析一次**（{@link parseKtxConnectionStates}），
 * 磁盘目录按规范连接每阶段现取一次再复用（{@link createPhaseCatalogLoader}）。
 * 调用计数暴露给专项测试（SC-07 计数证据）。
 *
 * **§4.1 保留查询守卫**：启用表整表替换／移除 Schema 会收紧 ACL
 * `isInEnabledTableRange`（Spec 182）的判定输入。守卫对每个既有 Agent 复用
 * **现有** ACL 编译口径比较已提交态与候选态：两侧都走管理面正式批量入口
 * `buildAdminPermissionContext` + `resolveEffectivePermissionsBatchForAdmin`
 * （与运行时共用 `resolveEffectivePermissions`），主体取自**整条当前 Agent 记录**
 * （`createAgentMetaIndex` → `buildAgentMeta`），含旧式 `allow`、`workloadClass`、
 * `delegated_from`、`constraints`，不做任何字段重建；每侧批量解析自带共享
 * Role memo（`roleCompileMemo` + 同角色集主体去重），逐角色只编译一次。
 *
 * - 只有被**显式停用**的目标允许失去访问（当前启用 ∩ 候选不再启用的集合）；
 * - 其他仍保留的查询／行能力——跨该 Agent 的全部 Role——一律不得丢失，
 *   包括「另一个选择器在候选态零匹配导致整个 Role 编译失败」的连带丢失；
 * - 证据不可用（access.yaml 或来源图无法可靠取得）时对受影响变更**安全失败**。
 *
 * 守卫对外只暴露本次操作范围内的目标与可重试的下一步，**不暴露**任何
 * Agent／Role 身份。为了不在模块加载期把重型 ACL 模块引入 Ops 批量适配器
 * （也避免 `proxy/acl.js` 与 `ops/*` 之间的静态环），ACL／身份模块在守卫
 * 实际触发时动态加载。
 *
 * **REQ-0171 T08 / REQ-0173 T07（数据面运行时 hook）**：调用方显式携带
 * `dataPlane` 时，守卫的身份证据改为 hook 的「已验证当前 AccessConfig」
 * （`currentAccessConfig()`），**禁止**回落 `getAccessConfig()` YAML；hook 读不到
 * 当前权威（返回 `null`／抛错）即按证据不可用安全失败。来源图证据仍只认
 * `loadSourceMapSnapshot({ fresh: true })` 的现取结果，两侧依旧只经
 * `buildAdminPermissionContext` 编译——hook 只替换身份证据锚点，不改变语义图
 * 取证与 ACL 编译口径。hook 缺省 → 旧路径逐字节不变。
 */

import { parseDocument } from "yaml";
import { scannedTableCatalog, type ScannedTableCatalog } from "../enabled-tables.js";
import { normalizeSourceRef } from "../source-name-registry.js";
import type { AccessConfig } from "../proxy/identity.js";
import type { EffectiveCapability } from "../proxy/acl.js";
import type { OpsDataPlaneRuntimeHook } from "./ops-batch.js";

/** §4.1 守卫稳定拒绝码：候选会使现有问数 Agent 失去仍保留的合法查询。 */
export const OPS_RETAINED_QUERY_DENIED = "ops_retained_query_denied";
/** §4.1 守卫稳定拒绝码：判定所需证据不可用，安全失败（可重试）。 */
export const OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE = "ops_retained_query_evidence_unavailable";

export type OpsRetainedQueryGuardCode =
  | typeof OPS_RETAINED_QUERY_DENIED
  | typeof OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE;

export type OpsRetainedQueryGuardVerdict =
  | { ok: true }
  | {
      ok: false;
      code: OpsRetainedQueryGuardCode;
      /**
       * - `retained_capability_loss`：存在不在显式停用范围内的能力丢失；
       * - `retained_resolution_loss`：候选使主体整体编译失败，且不能证明
       *   其现有能力全部位于显式停用范围内；
       * - `evidence_unavailable`：配置／来源图证据不可用，安全失败。
       */
      reason: "retained_capability_loss" | "retained_resolution_loss" | "evidence_unavailable";
    };

// ---------------------------------------------------------------------------
// 专项计数缝（SC-07 证据用；生产路径不得改写）。
// ---------------------------------------------------------------------------

const counters = {
  /** `parseKtxConnectionStates` 对 ktx.yaml 文本的解析次数。 */
  ktxTextParses: 0,
  /** 阶段目录加载器实际触发的磁盘目录扫描次数。 */
  diskCatalogScans: 0,
  /** 守卫对 ACL 编译入口的实际解析次数（每主体已提交态 + 候选态各一次）。 */
  guardSubjectResolutions: 0
};

export function opsKtxSharedInputCountsForTests(): Readonly<typeof counters> {
  return { ...counters };
}

export function resetOpsKtxSharedInputCountsForTests(): void {
  counters.ktxTextParses = 0;
  counters.diskCatalogScans = 0;
  counters.guardSubjectResolutions = 0;
}

// ---------------------------------------------------------------------------
// T07：ktx.yaml 单次解析 → 全连接状态索引。
// ---------------------------------------------------------------------------

export interface KtxConnectionState {
  enabledTables: string[];
  schemas: string[];
  driver: string;
}

interface YamlMapLike {
  get?: (key: string, keepScalar?: boolean) => unknown;
  items?: unknown[];
}

function connectionStateFromPair(conn: YamlMapLike | undefined): KtxConnectionState | undefined {
  if (!conn || typeof conn.get !== "function") return undefined;
  const seqOf = (key: string): string[] => {
    const node = conn.get?.(key, true) as { items?: unknown[] } | undefined;
    if (!node || !Array.isArray(node.items)) return [];
    return node.items
      .map((item) => {
        if (typeof item === "string") return item;
        const value = (item as { value?: unknown } | undefined)?.value;
        return typeof value === "string" ? value : null;
      })
      .filter((value): value is string => value !== null);
  };
  const driverNode = conn.get("driver");
  const driver = typeof driverNode === "string" ? driverNode : "";
  return { enabledTables: seqOf("enabled_tables"), schemas: seqOf("schemas"), driver };
}

/**
 * 一次解析整份 ktx.yaml 文本，产出 `连接 ID → 状态` 索引。
 * 与既有 `readConnectionState` 相同的取值口径；重复 key 时与 `YAMLMap.get` 一致取首个。
 */
export function parseKtxConnectionStates(text: string): ReadonlyMap<string, KtxConnectionState> {
  counters.ktxTextParses += 1;
  const doc = parseDocument(text, { keepSourceTokens: true });
  const states = new Map<string, KtxConnectionState>();
  const connections = doc.get("connections", true) as YamlMapLike | undefined;
  if (!connections || typeof connections.get !== "function" || !Array.isArray(connections.items)) {
    return states;
  }
  for (const pair of connections.items) {
    const key = (pair as { key?: unknown } | undefined)?.key;
    const connId = typeof key === "string" ? key : ((key as { value?: unknown } | undefined)?.value as unknown);
    if (typeof connId !== "string" || states.has(connId)) continue;
    const conn = (pair as { value?: unknown } | undefined)?.value as YamlMapLike | undefined;
    const state = connectionStateFromPair(conn);
    if (state) states.set(connId, state);
  }
  return states;
}

// ---------------------------------------------------------------------------
// T07：磁盘目录按规范连接每阶段一次。
// ---------------------------------------------------------------------------

/**
 * 阶段级目录加载器：同一 `projectRoot` 的同一连接在一阶段内只现取一次磁盘目录，
 * 之后复用同一 Promise。写前校验仍直扫磁盘、不经读入口短缓存（REQ-0158 不变）。
 */
export function createPhaseCatalogLoader(
  projectRoot: string
): (connectionId: string) => Promise<ScannedTableCatalog> {
  const memo = new Map<string, Promise<ScannedTableCatalog>>();
  return (connectionId: string) => {
    let pending = memo.get(connectionId);
    if (!pending) {
      counters.diskCatalogScans += 1;
      pending = scannedTableCatalog(projectRoot, connectionId);
      memo.set(connectionId, pending);
    }
    return pending;
  };
}

// ---------------------------------------------------------------------------
// 启用表集合：与 ACL `loadEnabledTablesByConnection` 完全同源的规范化。
// ---------------------------------------------------------------------------

/**
 * `连接 ID（规范化）→ 已启用表（规范化集合）`。
 * 与 `proxy/acl.ts` 的 `loadEnabledTablesByConnection` 逐项同源：
 * `normalizeRef(connId)` 作键、`normalizeRef(entry)` 去空白后过滤空串。
 * `overrides` 提供某些连接候选态的启用列表（原样字符串，仍按同一口径规范化）。
 */
export function normalizedEnabledTablesByConnection(
  states: ReadonlyMap<string, KtxConnectionState>,
  overrides?: ReadonlyMap<string, readonly string[]>
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const [connId, state] of states) {
    const list = overrides?.get(connId) ?? state.enabledTables;
    map.set(
      normalizeSourceRef(connId),
      new Set(list.map((table) => normalizeSourceRef(table)).filter(Boolean))
    );
  }
  return map;
}

export interface OpsEnabledListChange {
  /** 每个被触碰连接的最终启用列表（与合并补丁同序：先整表替换，再按 Schema 前缀裁剪）。 */
  overrides: Map<string, string[]>;
  /** 显式停用集合：`连接 ID（规范化）→ 规范化条目`，即当前启用 ∩ 候选不再启用。 */
  removed: ReadonlyMap<string, Set<string>>;
}

/**
 * 由当前状态＋本批目标重放「启用列表」的最终形态。
 * 与 executeGroup 的合并补丁**完全同序**：先应用全部 `enabledTables` 整表替换，
 * 再逐一按 `removeSchema` 的 `<schema>.` 前缀裁剪（`patchRemoveSchemaYaml` 同款规则）。
 */
export function planEnabledListChanges(
  states: ReadonlyMap<string, KtxConnectionState>,
  targets: ReadonlyArray<{
    connectionId: string;
    enabledTables?: string[];
    removeSchema?: string;
  }>
): OpsEnabledListChange {
  const overrides = new Map<string, string[]>();
  for (const target of targets) {
    if (target.enabledTables === undefined) continue;
    overrides.set(target.connectionId, [...target.enabledTables]);
  }
  for (const target of targets) {
    if (!target.removeSchema) continue;
    const prefix = `${target.removeSchema}.`;
    const currentList = overrides.get(target.connectionId) ?? [
      ...(states.get(target.connectionId)?.enabledTables ?? [])
    ];
    overrides.set(
      target.connectionId,
      currentList.filter((entry) => !entry.startsWith(prefix))
    );
  }
  const removed = new Map<string, Set<string>>();
  for (const [connId, finalList] of overrides) {
    const finalNorm = new Set(finalList.map((entry) => normalizeSourceRef(entry)).filter(Boolean));
    for (const entry of states.get(connId)?.enabledTables ?? []) {
      const norm = normalizeSourceRef(entry);
      if (!norm || finalNorm.has(norm)) continue;
      const key = normalizeSourceRef(connId);
      let bucket = removed.get(key);
      if (!bucket) {
        bucket = new Set<string>();
        removed.set(key, bucket);
      }
      bucket.add(norm);
    }
  }
  return { overrides, removed };
}

// ---------------------------------------------------------------------------
// §4.1 保留查询守卫
// ---------------------------------------------------------------------------

function capabilityGrantToken(grant: EffectiveCapability["rowGrant"]): string {
  // 与 `proxy/acl.ts` 的 grantDigestToken / capabilityDigest 完全相同的三元组口径。
  return grant.kind === "all" ? "TRUE" : grant.digest;
}

/**
 * 比较「已提交启用表态」与「候选启用表态」下全部既有 Agent 的有效能力。
 *
 * 解析口径（REQ-0173 SC-07 终稿修正）：
 * - 主体为 `access.yaml` 中**整条当前 Agent 记录**（首个匹配 id 生效，禁用主体跳过）——
 *   旧式 `allow`／`workloadClass`／`delegated_from`／`constraints` 全部按真实配置参与编译；
 * - 两侧上下文只钉住同一份身份配置与来源图快照，唯一变量是启用表集合
 *   （`buildAdminPermissionContext(config, { sourceMap, enabledTables })`）；
 * - 每侧一次 `resolveEffectivePermissionsBatchForAdmin`：内部共享 Role memo 编译，
 *   解析次数不随 Agent 数线性放大；
 * - 保留效果无法证明时**安全失败**（fail closed）。
 *
 * 判定规则（AC10 / §4.1）：
 * 1. `removed` 为空 ⇒ 候选人畜无害，直接放行（不读任何配置／来源图）。
 * 2. 每个当前可编译 Agent：候选态丢失的能力必须全部落在显式停用集合内；
 *    description 匹配 `tool | connectionId | schema | sourceName | physicalTable | grant`
 *    ——与运行时 `capabilityDigest` 同一元组。
 * 3. 候选态整体编译失败时，只有当该 Agent **全部**现有能力都在显式停用集合内
 *    才放行；否则按「保留能力被连带丢失」阻断。
 * 4. 身份配置／来源图取不到或带编译错误 ⇒ `evidence_unavailable` 安全失败。
 *
 * 身份证据锚点（REQ-0171 T08 / REQ-0173 T07）：显式 `dataPlane` 在场时改为 hook 的
 * 「已验证当前 AccessConfig」，禁止 YAML 回落；锚点改变**不**改上面的判定规则。
 */
export async function evaluateRetainedQueryGuard(input: {
  current: ReadonlyMap<string, Set<string>>;
  candidate: ReadonlyMap<string, Set<string>>;
  removed: ReadonlyMap<string, Set<string>>;
  /**
   * 数据面运行时 hook（可选；REQ-0171 T08 / REQ-0173 T07）。在场时身份证据一律取
   * `dataPlane.currentAccessConfig()`（已验证**当前**配置），**禁止**
   * `getAccessConfig()` YAML 回落；hook 读不到当前权威（`null`／抛错）→ 证据不可用
   * 安全失败。来源图照旧现取（`loadSourceMapSnapshot({ fresh: true })`）并经
   * `buildAdminPermissionContext` 编译。hook 缺省 → 旧 YAML 路径逐字节不变。
   */
  dataPlane?: OpsDataPlaneRuntimeHook;
}): Promise<OpsRetainedQueryGuardVerdict> {
  const removesAnything = [...input.removed.values()].some((set) => set.size > 0);
  if (!removesAnything) return { ok: true };

  const evidenceUnavailable: OpsRetainedQueryGuardVerdict = {
    ok: false,
    code: OPS_RETAINED_QUERY_EVIDENCE_UNAVAILABLE,
    reason: "evidence_unavailable"
  };

  let acl: typeof import("../proxy/acl.js");
  try {
    acl = await import("../proxy/acl.js");
  } catch {
    return evidenceUnavailable;
  }

  let config: AccessConfig;
  if (input.dataPlane !== undefined) {
    // 显式数据面 hook 在场：身份证据只认 hook 注入的「已验证当前 AccessConfig」——
    // 绝不回落运行时 YAML；读不到当前权威即证据不可用（safe fail）。
    let current: AccessConfig | null = null;
    try {
      current = await input.dataPlane.currentAccessConfig();
    } catch {
      return evidenceUnavailable;
    }
    if (!current) return evidenceUnavailable;
    config = current;
  } else {
    let identity: typeof import("../proxy/identity.js");
    try {
      identity = await import("../proxy/identity.js");
    } catch {
      return evidenceUnavailable;
    }
    try {
      config = await identity.getAccessConfig({ fresh: true });
    } catch {
      return evidenceUnavailable;
    }
  }
  let sourceMap: Awaited<ReturnType<typeof acl.loadSourceMapSnapshot>>;
  try {
    sourceMap = await acl.loadSourceMapSnapshot({ fresh: true });
  } catch {
    return evidenceUnavailable;
  }
  if (sourceMap.compileError) return evidenceUnavailable;

  const isAllowedLoss = (capability: EffectiveCapability): boolean =>
    input.removed.get(capability.connectionId)?.has(normalizeSourceRef(capability.physicalTable)) === true;
  const capabilityKey = (capability: EffectiveCapability): string =>
    `${capability.tool}|${acl.canonicalSourceKeyDisplay(capability)}|${capabilityGrantToken(capability.rowGrant)}`;

  // 参与比较的主体：整条现有 Agent 记录（首个匹配 id 生效，与 `createAgentMetaIndex` 同口径）。
  // 禁用主体没有「仍保留」的能力可比，直接跳过。
  const userIds: string[] = [];
  const seenUserIds = new Set<string>();
  for (const user of config.users ?? []) {
    if (!user || typeof user.id !== "string" || user.id.length === 0) continue;
    if (user.enabled === false) continue;
    if (seenUserIds.has(user.id)) continue;
    seenUserIds.add(user.id);
    userIds.push(user.id);
  }

  // 固定侧上下文：同一份身份配置 + 同一份来源图快照；唯一差异是启用表集合。
  // 每侧批量解析各自建共享 Role memo（含已提交角色索引种子与同角色集去重），
  // 逐主体结果按 userId 回取。
  let currentBatch: Awaited<ReturnType<typeof acl.resolveEffectivePermissionsBatchForAdmin>>;
  let candidateBatch: Awaited<ReturnType<typeof acl.resolveEffectivePermissionsBatchForAdmin>>;
  try {
    const [currentContext, candidateContext] = await Promise.all([
      acl.buildAdminPermissionContext(config, {
        sourceMap,
        enabledTables: input.current as Map<string, Set<string>>
      }),
      acl.buildAdminPermissionContext(config, {
        sourceMap,
        enabledTables: input.candidate as Map<string, Set<string>>
      })
    ]);
    [currentBatch, candidateBatch] = await Promise.all([
      acl.resolveEffectivePermissionsBatchForAdmin(userIds, currentContext),
      acl.resolveEffectivePermissionsBatchForAdmin(userIds, candidateContext)
    ]);
    counters.guardSubjectResolutions += userIds.length * 2;
  } catch {
    return evidenceUnavailable;
  }

  for (const userId of userIds) {
    const currentResolution = currentBatch.get(userId);
    const candidateResolution = candidateBatch.get(userId);
    // 批量入口对请求的每个 id 都登记结果；缺结果即证据不完整，安全失败。
    if (!currentResolution || !candidateResolution) return evidenceUnavailable;
    // 当前已不可用的主体没有「仍保留」的能力可失去（既有失败不因此豁免，也不因此放大）。
    if (!currentResolution.ok) continue;
    if (!candidateResolution.ok) {
      if (currentResolution.permissions.capabilities.every(isAllowedLoss)) continue;
      return { ok: false, code: OPS_RETAINED_QUERY_DENIED, reason: "retained_resolution_loss" };
    }
    const candidateKeys = new Set(candidateResolution.permissions.capabilities.map(capabilityKey));
    for (const capability of currentResolution.permissions.capabilities) {
      if (candidateKeys.has(capabilityKey(capability))) continue;
      if (isAllowedLoss(capability)) continue;
      return { ok: false, code: OPS_RETAINED_QUERY_DENIED, reason: "retained_capability_loss" };
    }
  }
  return { ok: true };
}
