/**
 * 逻辑表身份与物理对象名的纯函数。
 *
 * Manifest 的 `tables` key（加上 schema 文件名）是逻辑名，例如 `BIDM.hs_sy_company_metric`。
 * 同一条目的 `table:` 是要写入 `enabled_tables`、并交给数据库执行的物理名，
 * 例如 `bidm.dbo.hs_sy_company_metric` 或 `dbo.dm_cpu_asset_cost`。
 * 物理名只从 Manifest 读取，不按段数或文件名猜测。
 */

export type TableIdentityEntry = {
  logicalName: string;
  physicalName: string;
};

export type EnabledTableRewrite = {
  from: string;
  to: string;
};

export type NormalizedEnabledTables = {
  tables: unknown;
  rewritten: EnabledTableRewrite[];
  droppedDuplicates: string[];
  unmapped: string[];
  ambiguous: string[];
};

const IDENTIFIER = "[A-Za-z_][A-Za-z0-9_]*";

/** 合法对象名：两段 `schema.table`，或三段 `database.schema.table`。 */
export const ENABLED_TABLE_NAME_RE = new RegExp(`^${IDENTIFIER}(?:\\.${IDENTIFIER}){1,2}$`);

export function isSqlServerDriver(driver: string | undefined): boolean {
  return driver === "sqlserver";
}

/**
 * 两段启用名的第一段是 Schema。三段名的第一段是数据库，不能当成连接 Schema。
 */
export function schemaInferredFromEnabledTable(table: string): string | null {
  const parts = table.split(".");
  if (parts.length !== 2 || !parts[0]) return null;
  return parts[0];
}

function aliasKey(value: string, caseInsensitive: boolean): string {
  return caseInsensitive ? value.toLowerCase() : value;
}

export function enabledNameMatchesRow(
  enabledName: string,
  logicalName: string,
  physicalName: string,
  caseInsensitive: boolean
): boolean {
  const key = aliasKey(enabledName, caseInsensitive);
  return key === aliasKey(logicalName, caseInsensitive) || key === aliasKey(physicalName, caseInsensitive);
}

export function manifestTableIsEnabled(
  enabledTables: readonly string[],
  logicalName: string,
  physicalName: string,
  caseInsensitive: boolean
): boolean {
  return enabledTables.some((name) =>
    enabledNameMatchesRow(name, logicalName, physicalName, caseInsensitive)
  );
}

/**
 * 匹配／规范化访问计数。
 * REQ-0173 SC-04：1,500→3,000 固定比例夹具的合计访问增长须 ≤ 2.5 倍，
 * 回归成逐表全扫（O(n²)）时计数会按量级超限。
 */
export type EnabledMatchStats = {
  /** aliasKey 规范化计算次数。 */
  normalizations: number;
  /** 键集合探测次数（Set.has 成员判定）。 */
  indexProbes: number;
};

export type ScannedTableEnabledProjection = {
  logicalName: string;
  physicalName: string;
  enabledPersisted: boolean;
  enabledDraft: boolean;
};

/**
 * 一个连接的启用状态投影：persisted / draft 各折叠为一次性 aliasKey 键集合，
 * 逐扫描表只做常数次集合探测，同时把行的逻辑键／物理键并入一个 scannedKeys 集合；
 * 之后每个 raw 启用名各做一次成员判定得到 `invalidCandidates`。
 * 行级检查不回取命中桶，重复／大小写互撞的 raw 别名数量不参与行级成本，
 * 总工作量随行数＋raw 名数线性。命中语义与 `enabledNameMatchesRow` 完全一致：
 * 逻辑名或物理名任一键相等即命中；`invalidCandidates`（已排序）为未命中
 * 任何扫描表的原始启用名（raw 原样保留）。
 */
export function projectScannedTableEnabled(input: {
  logicalNames: readonly string[];
  physicalNames?: Record<string, string>;
  persisted: readonly string[];
  draft: readonly string[];
  caseInsensitive: boolean;
  stats?: EnabledMatchStats;
}): { rows: ScannedTableEnabledProjection[]; invalidCandidates: string[] } {
  const physicalNames = input.physicalNames ?? {};
  const stats = input.stats;
  const normalize = (value: string): string => {
    if (stats) stats.normalizations += 1;
    return aliasKey(value, input.caseInsensitive);
  };
  const keyedNames = (names: readonly string[]): { keys: string[]; set: Set<string> } => {
    const keys: string[] = [];
    const set = new Set<string>();
    for (const name of names) {
      const key = normalize(name);
      keys.push(key);
      set.add(key);
    }
    return { keys, set };
  };
  const persistedKeys = keyedNames(input.persisted);
  const draftKeys = keyedNames(input.draft);
  const probe = (enabledKeys: Set<string>, logicalKey: string, physicalKey: string): boolean => {
    if (stats) stats.indexProbes += 1;
    if (enabledKeys.has(logicalKey)) return true;
    if (physicalKey === logicalKey) return false;
    if (stats) stats.indexProbes += 1;
    return enabledKeys.has(physicalKey);
  };
  const scannedKeys = new Set<string>();
  const rows: ScannedTableEnabledProjection[] = input.logicalNames.map((logicalName) => {
    const physicalName = physicalNames[logicalName] ?? logicalName;
    const logicalKey = normalize(logicalName);
    const physicalKey = normalize(physicalName);
    scannedKeys.add(logicalKey);
    scannedKeys.add(physicalKey);
    return {
      logicalName,
      physicalName,
      enabledPersisted: probe(persistedKeys.set, logicalKey, physicalKey),
      enabledDraft: probe(draftKeys.set, logicalKey, physicalKey)
    };
  });
  const invalidCandidates = new Set<string>();
  const collectInvalid = (names: readonly string[], keys: readonly string[]) => {
    for (let i = 0; i < names.length; i += 1) {
      if (stats) stats.indexProbes += 1;
      if (!scannedKeys.has(keys[i])) invalidCandidates.add(names[i]);
    }
  };
  collectInvalid(input.persisted, persistedKeys.keys);
  collectInvalid(input.draft, draftKeys.keys);
  return { rows, invalidCandidates: Array.from(invalidCandidates).sort() };
}

export type VisibleTableRowRef = {
  logicalName: string;
  qualifiedName: string;
  invalidEnabled: boolean;
};

export type VisibleBatchMode = "selectAll" | "invert";

/**
 * 批量选择／反选的一次性草稿计算。
 * 与旧逐行实现严格等价：按行序对「有序多重集合」做移除／追加——
 * 无效启用项按原始串精确移除，其余按逻辑名或物理名的别名键移除；
 * selectAll 先移除该行的全部匹配再追加 `qualifiedName`；
 * invert 先判定移除前是否已匹配，未匹配才追加。
 * 因此保留未选中范围的既有顺序、历史无效项，以及重复别名出现规则。
 */
export function applyVisibleRowsBatch(
  initialNames: readonly string[],
  rows: readonly VisibleTableRowRef[],
  caseInsensitive: boolean,
  mode: VisibleBatchMode,
  stats?: EnabledMatchStats
): string[] {
  // 追加顺序即输出顺序；alive=false 模拟旧实现 filter 的移除。
  const entries: Array<{ name: string; alive: boolean }> = [];
  const byAlias = new Map<string, Map<string, number[]>>();
  const normalize = (value: string): string => {
    if (stats) stats.normalizations += 1;
    return aliasKey(value, caseInsensitive);
  };
  const push = (name: string) => {
    const key = normalize(name);
    const index = entries.length;
    entries.push({ name, alive: true });
    let bucket = byAlias.get(key);
    if (!bucket) {
      bucket = new Map();
      byAlias.set(key, bucket);
    }
    const list = bucket.get(name);
    if (list) list.push(index);
    else bucket.set(name, [index]);
  };
  const killIndices = (list: number[]) => {
    for (const index of list) entries[index].alive = false;
  };
  for (const name of initialNames) push(name);
  const hasRowMatch = (row: VisibleTableRowRef): boolean => {
    if (row.invalidEnabled) {
      const key = normalize(row.qualifiedName);
      if (stats) stats.indexProbes += 1;
      return (byAlias.get(key)?.get(row.qualifiedName)?.length ?? 0) > 0;
    }
    const logicalKey = normalize(row.logicalName);
    const physicalKey = normalize(row.qualifiedName);
    if (stats) stats.indexProbes += 1;
    const logicalBucket = byAlias.get(logicalKey);
    if (logicalBucket !== undefined && logicalBucket.size > 0) return true;
    if (physicalKey === logicalKey) return false;
    if (stats) stats.indexProbes += 1;
    const physicalBucket = byAlias.get(physicalKey);
    return physicalBucket !== undefined && physicalBucket.size > 0;
  };
  const removeRowMatches = (row: VisibleTableRowRef) => {
    if (row.invalidEnabled) {
      const key = normalize(row.qualifiedName);
      if (stats) stats.indexProbes += 1;
      const bucket = byAlias.get(key);
      const list = bucket?.get(row.qualifiedName);
      if (bucket && list) {
        killIndices(list);
        bucket.delete(row.qualifiedName);
      }
      return;
    }
    const logicalKey = normalize(row.logicalName);
    const physicalKey = normalize(row.qualifiedName);
    if (stats) stats.indexProbes += 1;
    const logicalBucket = byAlias.get(logicalKey);
    if (logicalBucket) {
      for (const list of logicalBucket.values()) killIndices(list);
      byAlias.delete(logicalKey);
    }
    if (physicalKey === logicalKey) return;
    if (stats) stats.indexProbes += 1;
    const physicalBucket = byAlias.get(physicalKey);
    if (physicalBucket) {
      for (const list of physicalBucket.values()) killIndices(list);
      byAlias.delete(physicalKey);
    }
  };
  for (const row of rows) {
    const enabled = mode === "invert" ? hasRowMatch(row) : true;
    removeRowMatches(row);
    if (mode === "selectAll" || !enabled) push(row.qualifiedName);
  }
  return entries.filter((entry) => entry.alive).map((entry) => entry.name);
}

type AliasHit = { physicalName: string; ambiguous: boolean };

function buildAliasIndex(
  entries: readonly TableIdentityEntry[],
  caseInsensitive: boolean
): Map<string, AliasHit> {
  const index = new Map<string, AliasHit>();
  const add = (key: string, physicalName: string) => {
    const prev = index.get(key);
    if (!prev) {
      index.set(key, { physicalName, ambiguous: false });
      return;
    }
    if (prev.physicalName !== physicalName) prev.ambiguous = true;
  };
  for (const entry of entries) {
    const logical = entry.logicalName.trim();
    const physical = entry.physicalName.trim();
    if (!logical || !physical) continue;
    add(aliasKey(logical, caseInsensitive), physical);
    add(aliasKey(physical, caseInsensitive), physical);
  }
  return index;
}

/**
 * 把启用名收成 Manifest 物理名。
 * 映射不到的项原样保留。大小写折叠后指向两张不同物理表的项也不改写。
 * 收成同一物理名的重复项只留第一次出现的权威值。
 */
export function normalizeEnabledTableNames(
  enabledTables: unknown,
  entries: readonly TableIdentityEntry[],
  caseInsensitive: boolean
): NormalizedEnabledTables {
  const rewritten: EnabledTableRewrite[] = [];
  const droppedDuplicates: string[] = [];
  const unmapped: string[] = [];
  const ambiguous: string[] = [];
  if (!Array.isArray(enabledTables)) {
    return { tables: enabledTables, rewritten, droppedDuplicates, unmapped, ambiguous };
  }
  const index = buildAliasIndex(entries, caseInsensitive);
  const seen = new Set<string>();
  const tables: unknown[] = [];
  for (const item of enabledTables) {
    if (typeof item !== "string") {
      tables.push(item);
      continue;
    }
    const trimmed = item.trim();
    const hit = trimmed ? index.get(aliasKey(trimmed, caseInsensitive)) : undefined;
    if (hit?.ambiguous) ambiguous.push(trimmed);
    else if (!hit && trimmed) unmapped.push(trimmed);
    const canonical = hit && !hit.ambiguous ? hit.physicalName : trimmed;
    // Ambiguous keys must stay distinct. Folding them would delete one of the
    // two physical names the index refused to choose between.
    const dedupeKey = hit?.ambiguous ? canonical : aliasKey(canonical, caseInsensitive);
    if (canonical && seen.has(dedupeKey)) {
      droppedDuplicates.push(trimmed);
      continue;
    }
    if (canonical) seen.add(dedupeKey);
    if (canonical !== trimmed) rewritten.push({ from: trimmed, to: canonical });
    tables.push(canonical);
  }
  return { tables, rewritten, droppedDuplicates, unmapped, ambiguous };
}

export function canonicalEnabledTables(
  enabledTables: readonly string[],
  entries: readonly TableIdentityEntry[],
  caseInsensitive: boolean
): string[] {
  const normalized = normalizeEnabledTableNames(enabledTables, entries, caseInsensitive);
  if (!Array.isArray(normalized.tables)) return [...enabledTables];
  return normalized.tables.filter((item): item is string => typeof item === "string");
}

/**
 * 某个 Schema 下的已启用表数。
 * 先按逻辑表计一次（逻辑名或物理名都算同一张），再把仍对不上 Manifest、
 * 但以 `schema.` 开头的历史项按原规则计入，避免把缺 Manifest 的漂移数成 0。
 */
export function countEnabledForSchema(
  schema: string,
  enabledTables: readonly string[],
  tables: ReadonlyArray<{ schema: string; table: string; qualifiedName?: string }>,
  caseInsensitive: boolean
): number {
  const matched = new Set<string>();
  let count = 0;
  for (const table of tables) {
    if (table.schema !== schema) continue;
    const logicalName = `${table.schema}.${table.table}`;
    const physicalName = table.qualifiedName?.trim() || logicalName;
    const hits = enabledTables.filter((name) =>
      enabledNameMatchesRow(name, logicalName, physicalName, caseInsensitive)
    );
    if (hits.length === 0) continue;
    count += 1;
    for (const name of hits) matched.add(name);
  }
  for (const entry of enabledTables) {
    if (matched.has(entry)) continue;
    if (entry.startsWith(`${schema}.`)) count += 1;
  }
  return count;
}
