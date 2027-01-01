/**
 * REQ-0400 — 访问关系图按审计证据呈现风险与闲置授权：纯逻辑模块。
 *
 * Authority: `docs/specs/lucy-20270101-access-map-evidence-spec.md`
 *
 * 本模块只做纯计算，不依赖 React／DOM，保证图例、画布、悬停、键盘入口、
 * 抽屉、摘要与无障碍说明共用同一套判定：
 *
 *   1. 整体模式优先序：授权不可用 > 审计不可用（访问未知）> 授权部分缺失 > 正常。
 *   2. 单边证据判定（互斥）：证据不一致 > 确凿越权 > 需复核 > 无异常信号。
 *   3. 折叠聚合：先用未折叠原边判定，再按 render.nodes 的 foldedMemberIds
 *      映射到显示端点，合并取最高等级，保留子项依据；无法对应时不猜成员。
 *   4. 余量：正常态 = max(0, grantPaths - accessPaths)；授权部分缺失或访问未知
 *      时余量未知（null），不得当作 0 或闲置。
 *   5. 闲置清单：仅在正常态，原始集合中有授权、所有入边均无已确认访问的
 *      表，按直接父节点聚合、按表 ID 去重。
 *   6. 摘要：用未折叠原边互斥计边；覆盖率先沿用服务端分子分母，分母为 0 显示不适用。
 */
import type {
  AccessMapCoverage,
  AccessMapEdge,
  AccessMapEdgeState,
  AccessMapMeta,
  AccessMapNode,
  AccessMapSnapshotEvaluation,
  AccessMapSnapshotReason,
  AccessMapSnapshotResult
} from "./AccessMapTypes";

/** 整体呈现模式。 */
export type AccessMapEvidenceMode =
  | "grant_unavailable"
  | "access_unknown"
  | "grant_partial"
  | "ok";

/** 单边证据结论（互斥）。 */
export type AccessMapEvidenceSignal =
  | "confirmed_unauthorized"
  | "evidence_inconsistent"
  | "needs_review"
  | "none";

export type AccessMapCurrentDiffKind = "no_grant" | "access_exceeds_grant" | null;

export type AccessMapEdgeContradiction =
  | "confirmed_flag_without_path"
  | "confirmed_path_without_flag"
  | "confirmed_path_without_call_evidence"
  | "call_evidence_contradicts_path_result"
  | "covered_path_without_covered_evidence"
  | "missing_call_evidence"
  | "call_count_mismatch";

export type AccessMapEvidenceOptions = {
  mode: AccessMapEvidenceMode;
  accessOk: boolean;
  grantPartial: boolean;
  grantUnavailable: boolean;
};

export type AccessMapEdgeEvidence = {
  edgeId: string;
  edge: AccessMapEdge;
  /** 访问可判定时才给出风险结论；访问未知时为 none（不残留危险信号）。 */
  signal: AccessMapEvidenceSignal;
  currentDiff: AccessMapCurrentDiffKind;
  /** 是否允许呈现风险结论（访问面可用且授权未不可用）。 */
  riskApplicable: boolean;
  usagePaths: number;
  /** 余量路径数；null 表示未知（授权部分缺失／访问未知），不是 0。 */
  remainderPaths: number | null;
  remainderKnown: boolean;
  hasUsage: boolean;
  hasIdleRemainder: boolean;
  allPaths: AccessMapSnapshotEvaluation[];
  confirmedPaths: AccessMapSnapshotEvaluation[];
  coveredPaths: AccessMapSnapshotEvaluation[];
  unknownPaths: AccessMapSnapshotEvaluation[];
  contradictions: AccessMapEdgeContradiction[];
  evidenceInconsistent: boolean;
  confirmedCallEvidenceCount: number;
  unknownCallEvidenceCount: number;
  coveredCallEvidenceCount: number;
};

export type AccessMapEvidenceSummary = {
  mode: AccessMapEvidenceMode;
  accessOk: boolean;
  grantPartial: boolean;
  totalEdges: number;
  counts: {
    confirmedUnauthorized: number;
    needsReview: number;
    evidenceInconsistent: number;
    noSignal: number;
    dormant: number;
    withRemainder: number;
  };
  confirmedEdgeIds: string[];
  reviewEdgeIds: string[];
  inconsistentEdgeIds: string[];
  byId: Map<string, AccessMapEdgeEvidence>;
};

export type AccessMapRenderEdgeEvidence = {
  renderEdge: AccessMapEdge;
  /** 对应的未折叠原始边证据；合并边可有多条。 */
  members: AccessMapEdgeEvidence[];
  /** 合并取最高等级。 */
  signal: AccessMapEvidenceSignal;
  currentDiff: AccessMapCurrentDiffKind;
  contradictions: AccessMapEdgeContradiction[];
  /** 渲染边无法从原始边对应到成员（缺折叠映射等）。 */
  unmapped: boolean;
};

export type AccessMapUnmappedReason = "endpoint_unmapped" | "render_edge_missing";

export type AccessMapFoldedEvidence = {
  options: AccessMapEvidenceOptions;
  original: Map<string, AccessMapEdgeEvidence>;
  renderEdges: Map<string, AccessMapRenderEdgeEvidence>;
  memberToRenderEdgeId: Map<string, string>;
  unmappedOriginalEdges: AccessMapEdgeEvidence[];
  unmappedReasons: Map<string, AccessMapUnmappedReason>;
  totalOriginalEdges: number;
};

export type AccessMapIdleGroup = {
  nodeId: string;
  parentId: string;
  tableIds: string[];
  tableEdges: AccessMapEdge[];
};

const CONTRADICTION_ORDER: AccessMapEdgeContradiction[] = [
  "confirmed_flag_without_path",
  "confirmed_path_without_flag",
  "confirmed_path_without_call_evidence",
  "call_evidence_contradicts_path_result",
  "covered_path_without_covered_evidence",
  "missing_call_evidence",
  "call_count_mismatch"
];

function uniqueContradictions(
  values: AccessMapEdgeContradiction[]
): AccessMapEdgeContradiction[] {
  const set = new Set(values);
  return CONTRADICTION_ORDER.filter((item) => set.has(item));
}

/** 由响应 meta 判定整体模式；授权不可用优先于审计不可用。 */
export function accessMapEvidenceMode(meta: AccessMapMeta | null | undefined): AccessMapEvidenceMode {
  if (!meta) return "ok";
  if (meta.grant?.state === "unavailable") return "grant_unavailable";
  if (meta.access?.state !== "ok") return "access_unknown";
  if (meta.grant?.state === "partial") return "grant_partial";
  return "ok";
}

export function accessMapEvidenceOptions(
  meta: AccessMapMeta | null | undefined
): AccessMapEvidenceOptions {
  const mode = accessMapEvidenceMode(meta);
  return {
    mode,
    accessOk: mode === "ok" || mode === "grant_partial",
    grantPartial: mode === "grant_partial",
    grantUnavailable: mode === "grant_unavailable"
  };
}

export function accessMapEvidenceOptionsForAccessOk(
  accessOk: boolean,
  grantPartial = false,
  mode?: AccessMapEvidenceMode
): AccessMapEvidenceOptions {
  const resolvedMode: AccessMapEvidenceMode =
    mode ?? (!accessOk ? "access_unknown" : grantPartial ? "grant_partial" : "ok");
  return {
    mode: resolvedMode,
    accessOk: resolvedMode === "ok" || resolvedMode === "grant_partial",
    grantPartial: resolvedMode === "grant_partial",
    grantUnavailable: resolvedMode === "grant_unavailable"
  };
}

/**
 * 单边证据矛盾检测。
 *
 * 确证由服务端给出，前端不得按当前差异重算历史结论；但必须核对：
 *   - 原边 confirmedUnauthorized 应等于存在 confirmed_unauthorized 路径；
 *   - 路径确证须有对应调用依据（逐次 evidence 中存在 confirmed_unauthorized）；
 *   - 路径结果应与逐次调用依据一致。
 */
export function findAccessMapEdgeContradictions(
  edge: AccessMapEdge
): AccessMapEdgeContradiction[] {
  const contradictions: AccessMapEdgeContradiction[] = [];
  const evaluations = Array.isArray(edge.reviewEvaluations) ? edge.reviewEvaluations : [];
  const confirmedPaths = evaluations.filter(
    (evaluation) => evaluation.result === "confirmed_unauthorized"
  );
  const hasConfirmedPath = confirmedPaths.length > 0;

  if (edge.confirmedUnauthorized && !hasConfirmedPath) {
    contradictions.push("confirmed_flag_without_path");
  }
  if (!edge.confirmedUnauthorized && hasConfirmedPath) {
    contradictions.push("confirmed_path_without_flag");
  }

  for (const evaluation of evaluations) {
    const evidence = Array.isArray(evaluation.evidence) ? evaluation.evidence : [];
    const confirmedCalls = evidence.filter(
      (item) => item.result === "confirmed_unauthorized"
    );
    const allCoveredCalls =
      evidence.length > 0 && evidence.every((item) => item.result === "covered_at_call_time");

    if (evaluation.result === "confirmed_unauthorized") {
      if (confirmedCalls.length === 0) {
        contradictions.push("confirmed_path_without_call_evidence");
      }
    } else if (confirmedCalls.length > 0) {
      contradictions.push("call_evidence_contradicts_path_result");
    }

    if (evaluation.result === "covered_at_call_time") {
      if (!allCoveredCalls) {
        contradictions.push("covered_path_without_covered_evidence");
      }
    } else if (
      evaluation.result !== "confirmed_unauthorized" &&
      confirmedCalls.length === 0 &&
      allCoveredCalls
    ) {
      contradictions.push("call_evidence_contradicts_path_result");
    }

    if (typeof evaluation.calls === "number" && evaluation.calls > 0 && evidence.length === 0) {
      contradictions.push("missing_call_evidence");
    }
    if (
      Array.isArray(evaluation.evidence) &&
      typeof evaluation.calls === "number" &&
      evaluation.calls !== evaluation.evidence.length
    ) {
      contradictions.push("call_count_mismatch");
    }
  }

  return uniqueContradictions(contradictions);
}

/** 当前差异种类（用于区分「当前无对应授权」与「访问路径更多」）。 */
export function accessMapCurrentDiffOf(edge: AccessMapEdge): AccessMapCurrentDiffKind {
  if (edge.state === "needs_review") return "no_grant";
  if (edge.state === "overflow") return "access_exceeds_grant";
  return null;
}

/** 单边综合证据判定。访问未知时不产生风险结论，余量为未知。 */
export function evaluateAccessMapEdgeEvidence(
  edge: AccessMapEdge,
  options: AccessMapEvidenceOptions
): AccessMapEdgeEvidence {
  const evaluations = Array.isArray(edge.reviewEvaluations) ? edge.reviewEvaluations : [];
  const confirmedPaths = evaluations.filter(
    (evaluation) => evaluation.result === "confirmed_unauthorized"
  );
  const coveredPaths = evaluations.filter(
    (evaluation) => evaluation.result === "covered_at_call_time"
  );
  const unknownPaths = evaluations.filter((evaluation) => evaluation.result === "unknown");
  const contradictions = options.accessOk
    ? findAccessMapEdgeContradictions(edge)
    : [];

  let signal: AccessMapEvidenceSignal = "none";
  if (options.accessOk) {
    if (contradictions.length > 0) {
      signal = "evidence_inconsistent";
    } else if (edge.confirmedUnauthorized) {
      signal = "confirmed_unauthorized";
    } else if (edge.state === "needs_review" || edge.state === "overflow") {
      signal = "needs_review";
    }
  }

  const usagePaths = Math.max(0, Number(edge.accessPaths) || 0);
  const grantPaths = Math.max(0, Number(edge.grantPaths) || 0);
  let remainderPaths: number | null;
  if (options.mode === "ok") {
    remainderPaths = Math.max(0, grantPaths - usagePaths);
  } else {
    // 授权部分缺失／审计未知／授权不可用：余量未知，不得当作 0。
    remainderPaths = null;
  }

  let confirmedCallEvidenceCount = 0;
  let unknownCallEvidenceCount = 0;
  let coveredCallEvidenceCount = 0;
  for (const evaluation of evaluations) {
    for (const item of evaluation.evidence ?? []) {
      if (item.result === "confirmed_unauthorized") confirmedCallEvidenceCount += 1;
      else if (item.result === "covered_at_call_time") coveredCallEvidenceCount += 1;
      else unknownCallEvidenceCount += 1;
    }
  }

  return {
    edgeId: edge.id,
    edge,
    signal,
    currentDiff: options.accessOk ? accessMapCurrentDiffOf(edge) : null,
    riskApplicable: options.accessOk,
    usagePaths,
    remainderPaths,
    remainderKnown: remainderPaths !== null,
    hasUsage: usagePaths > 0,
    hasIdleRemainder: options.mode === "ok" && remainderPaths !== null && remainderPaths > 0,
    allPaths: evaluations,
    confirmedPaths,
    coveredPaths,
    unknownPaths,
    contradictions,
    evidenceInconsistent: contradictions.length > 0 && options.accessOk,
    confirmedCallEvidenceCount,
    unknownCallEvidenceCount,
    coveredCallEvidenceCount
  };
}

/** 未折叠原边互斥汇总（按上表逐边一条结论）。 */
export function evaluateAccessMapEdges(
  edges: AccessMapEdge[],
  meta: AccessMapMeta | null | undefined
): AccessMapEvidenceSummary {
  const options = accessMapEvidenceOptions(meta);
  const byId = new Map<string, AccessMapEdgeEvidence>();
  const confirmedEdgeIds: string[] = [];
  const reviewEdgeIds: string[] = [];
  const inconsistentEdgeIds: string[] = [];
  let confirmedUnauthorized = 0;
  let needsReview = 0;
  let evidenceInconsistent = 0;
  let noSignal = 0;
  let dormant = 0;
  let withRemainder = 0;

  for (const edge of edges) {
    const evidence = evaluateAccessMapEdgeEvidence(edge, options);
    byId.set(edge.id, evidence);
    if (evidence.signal === "confirmed_unauthorized") {
      confirmedUnauthorized += 1;
      confirmedEdgeIds.push(edge.id);
    } else if (evidence.signal === "needs_review") {
      needsReview += 1;
      reviewEdgeIds.push(edge.id);
    } else if (evidence.signal === "evidence_inconsistent") {
      evidenceInconsistent += 1;
      reviewEdgeIds.push(edge.id);
      inconsistentEdgeIds.push(edge.id);
    } else {
      noSignal += 1;
    }
    if (options.mode === "ok" && edge.state === "dormant") dormant += 1;
    if (evidence.hasIdleRemainder) withRemainder += 1;
  }

  return {
    mode: options.mode,
    accessOk: options.accessOk,
    grantPartial: options.grantPartial,
    totalEdges: edges.length,
    counts: {
      confirmedUnauthorized,
      needsReview,
      evidenceInconsistent,
      noSignal,
      dormant,
      withRemainder
    },
    confirmedEdgeIds,
    reviewEdgeIds,
    inconsistentEdgeIds,
    byId
  };
}

export function accessMapSignalRank(signal: AccessMapEvidenceSignal): number {
  if (signal === "confirmed_unauthorized") return 3;
  if (signal === "needs_review" || signal === "evidence_inconsistent") return 2;
  return 1;
}

/** 合并取最高等级：确证 > 复核（含证据不一致）> 无信号。 */
export function highestAccessMapEvidenceSignal(
  evidences: AccessMapEdgeEvidence[]
): AccessMapEvidenceSignal {
  let highest: AccessMapEvidenceSignal = "none";
  let highestRank = 1;
  let hasInconsistent = false;
  for (const evidence of evidences) {
    if (evidence.signal === "evidence_inconsistent") hasInconsistent = true;
    const rank = accessMapSignalRank(evidence.signal);
    if (rank > highestRank) {
      highestRank = rank;
      highest = evidence.signal;
    }
  }
  if (highestRank === 2) {
    return hasInconsistent ? "evidence_inconsistent" : "needs_review";
  }
  return highest;
}

/**
 * 折叠聚合：先把原边两端按 render.nodes 的 foldedMemberIds 映射到显示节点
 * （未合并端保留原 ID），再按有向端点配对；合并取最高等级并保留成员依据。
 * 无法对应时披露范围，不猜成员。
 */
export function aggregateAccessMapEvidence(input: {
  renderNodes: AccessMapNode[];
  renderEdges: AccessMapEdge[];
  scopeEdges: AccessMapEdge[];
  meta?: AccessMapMeta | null;
  options?: AccessMapEvidenceOptions;
}): AccessMapFoldedEvidence {
  const options = input.options ?? accessMapEvidenceOptions(input.meta);
  const original = new Map<string, AccessMapEdgeEvidence>();
  for (const edge of input.scopeEdges) {
    original.set(edge.id, evaluateAccessMapEdgeEvidence(edge, options));
  }

  const renderNodeIds = new Set(input.renderNodes.map((node) => node.id));
  // null 表示同一成员被多个折叠节点声明（映射冲突），不猜归属。
  const foldedMembers = new Map<string, string | null>();
  for (const node of input.renderNodes) {
    for (const memberId of node.meta.foldedMemberIds ?? []) {
      // 未合并端保留原 ID：若成员本身仍是显示节点，不覆盖。
      if (renderNodeIds.has(memberId)) continue;
      const existing = foldedMembers.get(memberId);
      if (existing === undefined) {
        foldedMembers.set(memberId, node.id);
      } else if (existing !== node.id) {
        foldedMembers.set(memberId, null);
      }
    }
  }
  const resolveEndpoint = (id: string): string | null => {
    if (renderNodeIds.has(id)) return id;
    return foldedMembers.get(id) ?? null;
  };

  const pairKey = (source: string, target: string): string => `${source}\u0000${target}`;
  const groups = new Map<string, AccessMapEdgeEvidence[]>();
  const unmappedReasons = new Map<string, AccessMapUnmappedReason>();
  const unmappedOrder: string[] = [];

  for (const evidence of original.values()) {
    const source = resolveEndpoint(evidence.edge.source);
    const target = resolveEndpoint(evidence.edge.target);
    if (!source || !target) {
      unmappedReasons.set(evidence.edgeId, "endpoint_unmapped");
      unmappedOrder.push(evidence.edgeId);
      continue;
    }
    const key = pairKey(source, target);
    const list = groups.get(key) ?? [];
    list.push(evidence);
    groups.set(key, list);
  }

  const renderEdgeKeys = new Set<string>();
  const renderEdges = new Map<string, AccessMapRenderEdgeEvidence>();
  const memberToRenderEdgeId = new Map<string, string>();

  for (const renderEdge of input.renderEdges) {
    const key = pairKey(renderEdge.source, renderEdge.target);
    renderEdgeKeys.add(key);
    const members = groups.get(key) ?? [];
    if (members.length > 0) {
      const contradictions = uniqueContradictions(
        members.flatMap((member) => member.contradictions)
      );
      const signal = highestAccessMapEvidenceSignal(members);
      const currentDiff = members.find((member) => member.currentDiff)?.currentDiff ?? null;
      renderEdges.set(renderEdge.id, {
        renderEdge,
        members,
        signal,
        currentDiff,
        contradictions,
        unmapped: false
      });
      for (const member of members) {
        memberToRenderEdgeId.set(member.edgeId, renderEdge.id);
      }
      continue;
    }
    // 渲染边找不到任何可对应原始边：不猜成员，也不以自身字段冒充确证或覆盖原边。
    renderEdges.set(renderEdge.id, {
      renderEdge,
      members: [],
      signal: "none",
      currentDiff: null,
      contradictions: [],
      unmapped: true
    });
  }

  for (const [key, members] of groups) {
    if (renderEdgeKeys.has(key)) continue;
    for (const member of members) {
      if (unmappedReasons.has(member.edgeId)) continue;
      unmappedReasons.set(member.edgeId, "render_edge_missing");
      unmappedOrder.push(member.edgeId);
    }
  }

  const unmappedOriginalEdges: AccessMapEdgeEvidence[] = [];
  const seenUnmapped = new Set<string>();
  for (const edgeId of unmappedOrder) {
    if (seenUnmapped.has(edgeId)) continue;
    const evidence = original.get(edgeId);
    if (!evidence) continue;
    seenUnmapped.add(edgeId);
    unmappedOriginalEdges.push(evidence);
  }

  return {
    options,
    original,
    renderEdges,
    memberToRenderEdgeId,
    unmappedOriginalEdges,
    unmappedReasons,
    totalOriginalEdges: input.scopeEdges.length
  };
}

/**
 * 幽灵带（授权余量示意）路径数；返回 0 表示不画。
 *   - 正常：max(0, grant - access)（部分使用只标余量）
 *   - 访问未知：仅画授权示意（grant），不称闲置
 *   - 授权部分缺失／不可用：暂停余量与闲置判定
 */
export function accessMapGhostPaths(
  edge: AccessMapEdge,
  options: AccessMapEvidenceOptions
): number {
  const grantPaths = Math.max(0, Number(edge.grantPaths) || 0);
  if (options.mode === "ok") {
    const accessPaths = Math.max(0, Number(edge.accessPaths) || 0);
    return Math.max(0, grantPaths - accessPaths);
  }
  if (options.mode === "access_unknown") return grantPaths;
  return 0;
}

/**
 * 闲置授权聚合：仅正常态；原始集合中有授权且所有入边均无已确认访问的表，
 * 按表的直接父节点聚合，按表 ID 去重。Schema 层父节点为 Schema，自然按 Schema 聚合。
 */
export function deriveAccessMapIdleGroups(input: {
  censusNodes: AccessMapNode[];
  censusEdges: AccessMapEdge[];
  options: AccessMapEvidenceOptions;
}): AccessMapIdleGroup[] {
  const { censusNodes, censusEdges, options } = input;
  if (options.mode !== "ok") return [];
  const byId = new Map(censusNodes.map((node) => [node.id, node]));
  // 「无已确认访问」按入边判定：任一入边有访问路径（accessPaths > 0），该表即使用表。
  const usedTargets = new Set(
    censusEdges.filter((edge) => edge.accessPaths > 0).map((edge) => edge.target)
  );

  type GroupAcc = {
    tableIds: string[];
    tableIdSet: Set<string>;
    edges: AccessMapEdge[];
    edgeTableKey: Set<string>;
  };
  const groups = new Map<string, GroupAcc>();
  // 按表 ID 去重（跨父节点也确保同一张表只进入一份清单）。
  const globalTableIds = new Set<string>();

  for (const edge of censusEdges) {
    if (edge.grantPaths <= 0) continue;
    const table = byId.get(edge.target);
    const parent = byId.get(edge.source);
    if (!table || !parent) continue;
    if (table.kind !== "table") continue;
    if (parent.kind === "table" || parent.kind === "token") continue;
    if (usedTargets.has(table.id)) continue;

    const group = groups.get(parent.id) ?? {
      tableIds: [],
      tableIdSet: new Set<string>(),
      edges: [],
      edgeTableKey: new Set<string>()
    };
    const tableIds =
      table.meta.foldedMemberIds && table.meta.foldedMemberIds.length > 0
        ? table.meta.foldedMemberIds
        : [table.id];
    for (const tableId of tableIds) {
      if (group.tableIdSet.has(tableId)) continue;
      if (globalTableIds.has(tableId)) continue;
      globalTableIds.add(tableId);
      group.tableIdSet.add(tableId);
      group.tableIds.push(tableId);
      // 同一父节点下同表多入边只保留一条可读行，按表 ID 去重。
      if (!group.edgeTableKey.has(tableId)) {
        group.edgeTableKey.add(tableId);
        group.edges.push(edge);
      }
    }
    if (group.tableIds.length > 0) groups.set(parent.id, group);
  }

  const out: AccessMapIdleGroup[] = [];
  for (const [parentId, group] of groups) {
    if (group.tableIds.length === 0) continue;
    out.push({
      nodeId: `idle-agg:${parentId}`,
      parentId,
      tableIds: group.tableIds,
      tableEdges: group.edges
    });
  }
  return out.sort((a, b) => a.nodeId.localeCompare(b.nodeId));
}

export function accessMapReasonLabel(reason: AccessMapSnapshotReason | null | undefined): string {
  switch (reason) {
    case "snapshot_missing":
      return "快照缺失";
    case "snapshot_invalid":
      return "快照无效（解析失败）";
    case "snapshot_identity_mismatch":
      return "身份不匹配";
    default:
      return "证据不足";
  }
}

export function accessMapCurrentDiffLabel(diff: AccessMapCurrentDiffKind): string {
  if (diff === "no_grant") return "当前无对应授权";
  if (diff === "access_exceeds_grant") return "访问路径多于当前授权";
  return "暂无当前差异提示";
}

export function accessMapSignalLabel(
  signal: AccessMapEvidenceSignal,
  _options?: { aggregate?: boolean }
): string {
  switch (signal) {
    case "confirmed_unauthorized":
      return "确凿越权（调用当时授权亦不覆盖）";
    case "evidence_inconsistent":
      return "证据不一致，待复核";
    case "needs_review":
      return "需复核";
    default:
      return "无异常信号";
  }
}

/** 详情中的路径结论；证据不一致时停用确证措辞。 */
export function accessMapEvaluationResultLabel(
  evaluation: AccessMapSnapshotEvaluation,
  suppressConfirmed: boolean
): string {
  if (evaluation.result === "confirmed_unauthorized") {
    if (suppressConfirmed) return "证据不一致，待复核（未采信确证结论）";
    const unknownCalls = (evaluation.evidence ?? []).filter(
      (item) => item.result === "unknown"
    ).length;
    const suffix =
      unknownCalls > 0
        ? `；仅已确认部分计为确证，另有 ${unknownCalls} 次调用未知仍为未知`
        : "";
    return `确凿越权（调用当时授权亦不覆盖）${suffix}`;
  }
  if (evaluation.result === "covered_at_call_time") {
    return "调用当时授权已覆盖（当时有授权）";
  }
  return `需复核（${accessMapReasonLabel(evaluation.reason)}）`;
}

export function accessMapCallEvidenceLabel(
  result: AccessMapSnapshotResult,
  reason: AccessMapSnapshotReason | null,
  suppressConfirmed: boolean
): string {
  if (result === "confirmed_unauthorized") {
    return suppressConfirmed
      ? "证据不一致（原始标记为已确证，未采信）"
      : "确凿越权（调用当时授权亦不覆盖）";
  }
  if (result === "covered_at_call_time") {
    return "调用当时授权已覆盖（当时有授权）";
  }
  return `未知（${accessMapReasonLabel(reason)}）`;
}

/** 证据不一致的人类可读原因。 */
export function accessMapContradictionLabel(
  contradiction: AccessMapEdgeContradiction
): string {
  switch (contradiction) {
    case "confirmed_flag_without_path":
      return "原边确证标志为真，但没有任何路径给出确证结论";
    case "confirmed_path_without_flag":
      return "路径给出确证结论，但原边确证标志为假";
    case "confirmed_path_without_call_evidence":
      return "路径给出确证结论，但缺少对应的逐次调用依据";
    case "call_evidence_contradicts_path_result":
      return "逐次调用依据与路径结论不一致";
    case "covered_path_without_covered_evidence":
      return "路径声称调用当时已覆盖，但缺少全部已覆盖的调用依据";
    case "missing_call_evidence":
      return "路径有调用数，但缺少逐次调用依据";
    case "call_count_mismatch":
      return "路径调用数与逐次调用依据数量不一致";
    default:
      return "证据不一致";
  }
}

/** 模式感知的状态标签：授权部分缺失时不得把 dormant 写成「闲置授权」。 */
export function accessMapEdgeStateLabelForMode(
  state: AccessMapEdgeState,
  options: AccessMapEvidenceOptions
): string {
  if (!options.accessOk) return "访问情况暂不可用";
  if (options.grantPartial && state === "dormant") return "授权余量未知（需核查）";
  switch (state) {
    case "dormant":
      return "闲置授权";
    case "needs_review":
      return "需复核";
    case "overflow":
      return "访问路径多于当前授权（需复核）";
    default:
      return "正常";
  }
}

/** 覆盖率文本：沿用服务端分子分母；分母为 0 显示不适用。 */
export function accessMapEvidenceCoverageText(
  coverage: AccessMapCoverage | null | undefined
): string {
  if (!coverage || coverage.reviewPaths <= 0) {
    return "快照覆盖率：不适用（无可评估路径）";
  }
  const percent = Math.round(coverage.ratio * 100);
  return `快照覆盖率：${coverage.matched}/${coverage.reviewPaths}（${percent}%，按访问路径去重）`;
}

/** 可见使用流带数（不把折叠/截断后的可见带数冒充原边总数）。 */
export function countAccessMapVisibleBands(
  renderEdges: AccessMapEdge[],
  options: AccessMapEvidenceOptions
): number {
  if (options.mode === "access_unknown" || options.mode === "grant_unavailable") return 0;
  return renderEdges.filter((edge) => (edge.accessPaths ?? 0) > 0).length;
}

export function buildAccessMapEvidenceSummary(input: {
  meta: AccessMapMeta | null | undefined;
  summary: AccessMapEvidenceSummary;
  visibleBandCount: number;
  coverage?: AccessMapCoverage | null;
  folded?: { nodes: number; edges: number } | null;
  truncated?: boolean;
}): string {
  const { meta, summary, visibleBandCount } = input;
  if (summary.mode === "grant_unavailable") {
    return "访问关系图：授权不可用，无法判定访问差异、风险或闲置授权。";
  }
  if (summary.mode === "access_unknown") {
    return `访问关系图：原边总数 ${summary.totalEdges} 条，授权仅示意；审计数据不可用，访问情况未知，不呈现风险或余量结论。`;
  }
  const parts: string[] = [];
  parts.push(`访问关系图：原边总数 ${summary.totalEdges} 条`);
  parts.push(`可见带 ${visibleBandCount} 条`);
  parts.push(`无异常信号 ${summary.counts.noSignal} 条`);
  const reviewTotal = summary.counts.needsReview + summary.counts.evidenceInconsistent;
  parts.push(
    `需复核 ${reviewTotal} 条${
      summary.counts.evidenceInconsistent > 0
        ? `（其中证据不一致 ${summary.counts.evidenceInconsistent} 条）`
        : ""
    }`
  );
  parts.push(`确凿越权 ${summary.counts.confirmedUnauthorized} 条`);
  const coverage = input.coverage ?? meta?.snapshotCoverage ?? null;
  parts.push(accessMapEvidenceCoverageText(coverage));
  if (summary.mode === "grant_partial") {
    const failures = meta?.grant?.failures?.length ?? 0;
    parts.push(`授权部分缺失 ${failures} 项，授权余量与闲置清单暂停判定，缺失的当前授权需核查`);
  }
  const unconfirmed = meta?.access?.unconfirmedCalls ?? 0;
  if (unconfirmed > 0) {
    parts.push(`另有 ${unconfirmed} 次未确认关联调用未计入（候选不计入访问路径）`);
  }
  if (input.folded && input.folded.nodes > 0) {
    parts.push(`已折叠 ${input.folded.nodes} 个节点，原边结论按未折叠集合计`);
  }
  if (input.truncated) {
    parts.push("图列或明细存在截断，范围以范围提示为准");
  }
  return `${parts.join("；")}。`;
}

/**
 * 悬停结论（证据判定版）。
 * 需复核一律不出现「越权」；证据不一致不出现确证措辞。
 */
export function accessMapEvidenceHoverConclusion(
  evidence: AccessMapEdgeEvidence,
  options: AccessMapEvidenceOptions
): string {
  if (!options.accessOk) return "授权面可读，调用情况暂不可用";
  if (evidence.signal === "evidence_inconsistent") {
    return "窗口内有调用，证据不一致，待复核";
  }
  if (evidence.signal === "confirmed_unauthorized") {
    const base =
      evidence.edge.state === "overflow"
        ? "窗口内有调用，且超出当前授权"
        : evidence.edge.state === "needs_review"
          ? "窗口内有调用，当前授权对不上（需复核）"
          : "有授权，窗口内有调用";
    return `${base}（确凿越权：调用当时授权亦不覆盖）`;
  }
  if (evidence.signal === "needs_review") {
    if (evidence.currentDiff === "access_exceeds_grant") {
      return "窗口内有调用，且超出当前授权（需复核）";
    }
    return "窗口内有调用，当前授权对不上（需复核）";
  }
  if (evidence.edge.state === "dormant") {
    return options.grantPartial ? "授权余量未知，需核查" : "有授权，窗口内未调用";
  }
  return "有授权，窗口内有调用";
}

export function accessMapUncoveredRangeNote(unmappedCount: number, totalCount: number): string {
  return `折叠映射无法对应的原始边共 ${unmappedCount} 条（原边总数 ${totalCount} 条）；已保留原边清单，不猜测所属显示节点。`;
}
