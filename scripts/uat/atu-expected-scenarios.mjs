#!/usr/bin/env node
/**
 * REQ-0220 — ATU-v043 prewritten scenario plan + expected.json builder.
 *
 * Contract: docs/qa/uat/suites/audit-inquiry-trace-upgrade/suite.md
 *   §「expected.json 必填合同与预写场景」
 *
 * 生成顺序（禁止环）：
 *   1. buildPreWrittenScenarioPlan() → scenario plan file（写入前持久化）
 *   2. expected.json 以 seedPlanSha256 = sha256(plan file bytes) 冻结期望清单
 *
 * 本模块只从 Spec v1.3.2 / suite.md / 夹具计划推导期望，不调用任何产品 API
 * 或读取产品筛选／计数／对账结果；数据库分配的事件 ID / 数字问询 ID 由播种回执的
 * objectBindings 映射到场景 ID，不写入本文件。
 *
 * CLI:
 *   node scripts/uat/atu-expected-scenarios.mjs build \
 *     --run-id <runId> --candidate-digest <sha256:...> --data-fingerprint <sha256:...> \
 *     --baseline-json <baseline/csv-base-hashes.json> \
 *     --out-plan <scenario-plan.prewritten.json> --out-expected <expected.json>
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ATU_CASE_SET,
  ATU_DEFERRED_043_CASES,
  ATU_NON_EXIT_SCENARIO_IDS,
  ATU_REQUIRED_SCENARIO_IDS,
  ATU_RESULT_SLOT,
  ATU_SCHEMA_VERSION,
  validateExpectedManifest
} from "./atu-fixtures.mjs";
import { ATU_SEED_PREFIX, SCENARIO_GROUPS } from "./atu-seed.mjs";

export const ATU_EXPECTED_SPEC_VERSION = "v1.3.2";
export const ATU_EXPECTED_REQUIRED_COUNT = 113;
export const ATU_EXPECTED_NON_EXIT_COUNT = 4;

const REQUIRED_SCENARIO_KEYS = Object.freeze([
  "caseIds",
  "setupInputs",
  "identityLabel",
  "plannedTimeRange",
  "expectedMembership",
  "expectedCounts",
  "expectedFields",
  "expectedError",
  "oracleMethod",
  "evidenceSlots"
]);

export const ORACLE_METHOD =
  "prewritten scenario plan + isolation audit.sqlite raw row facts (SQL) + independent client/DB oracle; never product list/facets/counter responses";

const CASE_IDS = Object.freeze([...ATU_CASE_SET]);

function sha256Hex(text) {
  return createHash("sha256").update(text).digest("hex");
}

function dayOffsetFor(group, scenarioId) {
  const ids = SCENARIO_GROUPS[group]?.ids ?? [];
  const idx = ids.indexOf(scenarioId);
  return idx < 0 ? 0 : (idx * 7) % 30;
}

function plannedRange(group, scenarioId, note = null) {
  const out = {
    anchor: "run-now",
    relativeDaysAgo: dayOffsetFor(group, scenarioId),
    granularity: "hour",
    note: note ?? "deterministic dayOffset=(ordinal*7)%30; seeded timestamp = seed time - relativeDaysAgo days"
  };
  return out;
}

function evidenceSlotsFor(scenarioId, caseIds, extra = []) {
  const slots = [`fixture-evidence/${scenarioId}.json`];
  for (const caseId of caseIds) slots.push(`runner/case-results/${caseId}.json`);
  for (const slot of extra) slots.push(slot);
  return [...new Set(slots)];
}

const NESTED_NULL_REASONS = {
  "setupInputs.questionText": "question text suppressed by fixture (questionTextSuppressed=true); null is the expected stored value",
  "expectedFields.questionText": "question text suppressed by fixture (questionTextSuppressed=true); expectedFields.questionText is null",
  "setupInputs.accessClass": "legacy unclassified fixture: access class is not stored on the legacy row; null is the expected state",
  "setupInputs.deliveryTerminalState": "SQL-seeded shape fixture carries no REQ-0219 delivery terminal state (seed gap G2); shape derivation relies on outcome/truncated facts only",
  "expectedFields.deliveryStateRequiredForShape": "shape combination does not require delivery terminal state under D4; null means not required"
};

function collectNullPaths(value, prefix, out) {
  if (value === null) {
    out.push(prefix);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectNullPaths(item, `${prefix}[${index}]`, out));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      collectNullPaths(child, prefix ? `${prefix}.${key}` : key, out);
    }
  }
}

/**
 * @param {object} def
 * @returns {object} 完整场景条目（10 个必填键 + nullReasons + 附加说明）
 */
function mk(def) {
  const scenario = {
    scenarioId: def.scenarioId,
    group: def.group,
    caseIds: [...def.caseIds],
    setupInputs: def.setupInputs,
    identityLabel: def.identityLabel,
    plannedTimeRange: def.plannedTimeRange,
    expectedMembership: def.expectedMembership,
    expectedCounts: def.expectedCounts,
    expectedFields: def.expectedFields,
    expectedError: def.expectedError,
    oracleMethod: def.oracleMethod ?? ORACLE_METHOD,
    evidenceSlots: evidenceSlotsFor(def.scenarioId, def.caseIds, def.extraEvidenceSlots ?? [])
  };
  const nullReasons = { ...(def.nullReasons ?? {}) };
  for (const key of REQUIRED_SCENARIO_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(scenario, key)) {
      throw new Error(`scenario ${def.scenarioId} missing required key ${key}`);
    }
    if (scenario[key] === null && !nullReasons[key]) {
      nullReasons[key] = "not applicable to this scenario (see setupInputs / oracleMethod)";
    }
  }
  const nestedNullPaths = [];
  for (const key of ["setupInputs", "expectedMembership", "expectedCounts", "expectedFields"]) {
    collectNullPaths(scenario[key], key, nestedNullPaths);
  }
  for (const nullPath of nestedNullPaths) {
    if (nullReasons[nullPath]) continue;
    nullReasons[nullPath] = NESTED_NULL_REASONS[nullPath]
      ?? "not applicable to this scenario (see setupInputs / oracleMethod)";
  }
  if (Object.keys(nullReasons).length > 0) scenario.nullReasons = nullReasons;
  for (const extraKey of ["exitScope", "deferredCaseRef", "shapeRuleNote", "baseLegacyIdentity", "specRefs", "requiresFixtures"]) {
    if (def[extraKey] !== undefined) scenario[extraKey] = def[extraKey];
  }
  return scenario;
}

function idsOf(group) {
  return [...(SCENARIO_GROUPS[group]?.ids ?? [])];
}

function buildSrcScenarios() {
  const FIXTURE_ID = "fixture:atu-atu-seed (SQL-seeded rows; user_id=atu_agent_001)";
  return idsOf("SRC").map((scenarioId) => {
    const caseIds = scenarioId === "SRC-LEGACY-01"
      ? ["ATU-01", "ATU-02", "ATU-09"]
      : ["ATU-01", "ATU-02"];
    const range = plannedRange("SRC", scenarioId);
    if (scenarioId === "SRC-G-01") {
      return mk({
        scenarioId, group: "SRC", caseIds, identityLabel: FIXTURE_ID, plannedTimeRange: range,
        setupInputs: {
          prewrittenMarker: `atu-atu-${scenarioId}`,
          workloadIdentity: "integration",
          sessions: 1,
          callsInSession: 30,
          accessClass: "integration",
          evalMark: false
        },
        expectedMembership: {
          inquiryRows: [scenarioId],
          callRows: [`${scenarioId}:calls-01..30`],
          defaultInteractiveFilterIncludesInquiry: false,
          integrationFilterIncludesInquiry: true,
          allCallsFilterIncludesCalls: true
        },
        expectedCounts: { turns: 1, calls: 30, hiddenCountsContribution: { integration: 1 } },
        expectedFields: { accessClass: "integration", callAccessClass: "integration", sessionCount: 1, callsPerSession: 30 },
        expectedError: null,
        nullReasons: { expectedError: "positive classification fixture; no request error expected" },
        extraEvidenceSlots: ["browser/atu-01-class-filter.png"]
      });
    }
    if (scenarioId.startsWith("SRC-P")) {
      return mk({
        scenarioId, group: "SRC", caseIds, identityLabel: FIXTURE_ID, plannedTimeRange: range,
        setupInputs: {
          prewrittenMarker: `atu-atu-${scenarioId}`,
          evalMark: true,
          probeMarker: "connectionId=demo-mysql (probe classification marker)",
          callsPerScenario: 1,
          note: "Src requires 5 probe calls total across SRC-P-01..05"
        },
        expectedMembership: { inquiryRows: [], callRows: [scenarioId], allCallsFilterIncludesCalls: true },
        expectedCounts: { turns: 0, calls: 1, hiddenCountsContribution: { probe: 0 } },
        expectedFields: { callAccessClass: "probe", evalMark: true, appearsInCallsList: true, appearsInInquiryList: false },
        expectedError: null,
        nullReasons: { expectedError: "positive probe classification fixture; no request error expected" }
      });
    }
    if (scenarioId.startsWith("SRC-MIX")) {
      return mk({
        scenarioId, group: "SRC", caseIds, identityLabel: FIXTURE_ID, plannedTimeRange: range,
        setupInputs: {
          prewrittenMarker: `atu-atu-${scenarioId}`,
          inquiryBaseAccessClass: "interactive",
          linkedCallAccessClass: "probe",
          calls: 1,
          derivationRule: "inquiry class = probe when any linked in-bound call is probe; otherwise immutable inquiry_base_access_class"
        },
        expectedMembership: {
          inquiryRows: [scenarioId],
          callRows: [`${scenarioId}:probe-call`],
          defaultInteractiveFilterIncludesInquiry: true,
          probeInquiryFilterIncludesInquiry: true,
          probeCallFilterIncludesCall: true
        },
        expectedCounts: { turns: 1, calls: 1, probeCalls: 1 },
        expectedFields: { accessClass: "probe", callAccessClass: "probe", inquiryLevelDerivedClass: "probe", callLevelClass: "probe" },
        expectedError: null,
        nullReasons: { expectedError: "positive mixed-class fixture; no request error expected" }
      });
    }
    if (scenarioId === "SRC-LEGACY-01") {
      return mk({
        scenarioId, group: "SRC", caseIds, identityLabel: `${FIXTURE_ID}; plus real Base v0.42.3 rows by atu_base_legacy`,
        plannedTimeRange: range,
        baseLegacyIdentity: "atu_base_legacy",
        setupInputs: {
          prewrittenMarker: `atu-atu-${scenarioId}`,
          preUpgrade: "missing new fields",
          accessClass: null,
          baseImage: "project-lucy:uat-baseline-atu-arm64-0.42.3-20261218-cdca3651 (v0.42.3 @ cdca3651)",
          baseLegacyLiveRows: { turns: 3, calls: 7, note: "written on Base image against retained volume before candidate upgrade" }
        },
        expectedMembership: { inquiryRows: [scenarioId], legacyBaseRows: [`base:${scenarioId}`], unclassifiedFilterIncludesInquiry: true },
        expectedCounts: { turns: 1, calls: 0, hiddenCountsContribution: { unclassified: 1 } },
        expectedFields: {
          accessClass: "unclassified",
          questionState: "legacy",
          legacyMarker: "改造前记录，未采集",
          legacyErrorTextLabel: "改造前记录",
          noBlankNoError: true
        },
        expectedError: null,
        nullReasons: { expectedError: "legacy rows render honest placeholder, not an error" }
      });
    }
    const unreported = scenarioId === "SRC-I-05" || scenarioId === "SRC-I-06";
    return mk({
      scenarioId, group: "SRC", caseIds, identityLabel: FIXTURE_ID, plannedTimeRange: range,
      setupInputs: {
        prewrittenMarker: `atu-atu-${scenarioId}`,
        questionSource: unreported ? "unreported" : "reported_tool",
        questionText: unreported ? null : `交互式问询 ${scenarioId}`,
        accessClass: "interactive",
        calls: 1
      },
      expectedMembership: { inquiryRows: [scenarioId], callRows: [scenarioId], defaultInteractiveFilterIncludesInquiry: true, allCallsFilterIncludesCall: true },
      expectedCounts: { turns: 1, calls: 1, hiddenCountsContribution: { interactive: 1 } },
      expectedFields: {
        accessClass: "interactive",
        callAccessClass: "interactive",
        questionState: unreported ? "unreported" : "reported",
        questionText: unreported ? null : `交互式问询 ${scenarioId}`,
        reportedVsUnreportedBadgeDistinct: true
      },
      expectedError: null,
      nullReasons: { expectedError: "positive classification fixture; no request error expected" },
      extraEvidenceSlots: ["browser/atu-01-class-filter.png"]
    });
  });
}

function buildFuScenarios() {
  const FIXTURE_ID = "fixture:atu-atu-seed (SQL-seeded rows; user_id=atu_agent_001)";
  const defs = {
    "FU-CHAIN-01": {
      setupInputs: { prewrittenMarker: "atu-atu-FU-CHAIN-01", session: "same-session", order: 1, questionText: "第一行\n\n第二行   含连续空格", followUpDeclared: false },
      membership: { chain: "FU same-session 3-turn chain", chainPosition: 1, previousJumpAvailable: false, includedInDrawer: true },
      counts: { turns: 1, calls: 0 },
      fields: { questionState: "reported", originalTextPreservedExactly: true, newlineAndConsecutiveSpacesPreserved: true, fullTextNotSummarized: true }
    },
    "FU-CHAIN-02": {
      setupInputs: { prewrittenMarker: "atu-atu-FU-CHAIN-02", session: "same-session", order: 2, followUpDeclared: true, previousScenario: "FU-CHAIN-01", questionText: "追问二（显式 followUp）" },
      membership: { chain: "FU same-session 3-turn chain", chainPosition: 2, previousScenario: "FU-CHAIN-01", previousInStore: true, previousJumpAvailable: true },
      counts: { turns: 1, calls: 0 },
      fields: { questionState: "reported", followUp: true, previousJumpAvailable: true, previousRef: "FU-CHAIN-01" }
    },
    "FU-CHAIN-03": {
      setupInputs: { prewrittenMarker: "atu-atu-FU-CHAIN-03", session: "same-session", order: 3, followUpDeclared: false, questionText: "独立问询三（不声明追问）" },
      membership: { chain: "FU same-session 3-turn chain", chainPosition: 3, relationUndeclared: true, includedInDrawer: true },
      counts: { turns: 1, calls: 0 },
      fields: { questionState: "reported", followUpDeclared: false, relationLabel: "未声明追问关系", showsOwnInquiryId: true, noAutoAttribution: true }
    },
    "FU-SUPPRESSED": {
      setupInputs: { prewrittenMarker: "atu-atu-FU-SUPPRESSED", privacyCollectionDisabled: true, questionTextStored: false },
      membership: { includedInDrawer: true, questionStateFilter: "未存储", rawTextNotStored: true },
      counts: { turns: 1, calls: 0 },
      fields: { questionState: "suppressed", originalTextLabel: "原文未存储", questionText: null, notMisreportedAsEmptyString: true }
    },
    "FU-TRUNCATED": {
      setupInputs: { prewrittenMarker: "atu-atu-FU-TRUNCATED", truncated: true, storedPrefix: "被截断的原文前缀……", configuredTextCap: "REQ-0218 configured cap" },
      membership: { includedInDrawer: true, truncatedFilter: "是", truncatedFilterValue: true },
      counts: { turns: 1, calls: 0 },
      fields: { questionState: "reported", truncated: true, truncationLabelShown: true, storedPrefix: "被截断的原文前缀……" }
    },
    "FU-EXPIRED": {
      setupInputs: { prewrittenMarker: "atu-atu-FU-EXPIRED", followUpDeclared: true, previousFixture: "atu-atu-FU-EXPIRED-PREV-GONE", previousExistsInDb: false, questionText: "前序已过期的追问" },
      membership: { includedInDrawer: true, previousPurged: true, previousJumpAvailable: false },
      counts: { turns: 1, calls: 0 },
      fields: { questionState: "reported", followUp: true, previousInquiryIdSnapshot: "atu-atu-FU-EXPIRED-PREV-GONE", previousJumpAvailable: false, showsTextOnly: true }
    }
  };
  return idsOf("FU").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: "FU", caseIds: ["ATU-04", "ATU-06"], identityLabel: FIXTURE_ID,
      plannedTimeRange: plannedRange("FU", scenarioId),
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: null,
      nullReasons: { expectedError: "positive follow-up fixture; no request error expected" },
      extraEvidenceSlots: ["browser/atu-04-followup-drawer.png"]
    });
  });
}

function buildShScenarios() {
  const FIXTURE_ID = "fixture:atu-atu-seed (SQL-seeded rows; user_id=atu_agent_001)";
  const tables = {
    "SH-01": { label: "先失败后成功", shapeKey: "fail_then_ok", calls: [{ outcome: "failed", truncated: 0 }, { outcome: "ok", truncated: 0 }], delivery: null, shapes: ["fail_then_ok"], membership: ["fail_then_ok"] },
    "SH-02": { label: "全部失败", shapeKey: "all_failed", calls: [{ outcome: "failed", truncated: 0 }, { outcome: "failed", truncated: 0 }], delivery: null, shapes: ["all_failed"], membership: ["all_failed"] },
    "SH-03": { label: "最后一次预算终止", shapeKey: "budget_stop", calls: [{ outcome: "budget_exhausted", truncated: 0 }], delivery: null, shapes: ["budget_stop"], membership: ["budget_stop"] },
    "SH-04": { label: "预算耗尽后续成功", shapeKey: null, calls: [{ outcome: "budget_exhausted", truncated: 0 }, { outcome: "ok", truncated: 0 }], delivery: null, shapes: [], membership: [] },
    "SH-05": { label: "只有权限拒绝", shapeKey: "all_failed", calls: [{ outcome: "denied", truncated: 0 }], delivery: null, shapes: ["all_failed"], membership: ["all_failed"] },
    "SH-06": { label: "只有数据库执行失败", shapeKey: "all_failed", calls: [{ outcome: "failed", truncated: 0 }], delivery: null, shapes: ["all_failed"], membership: ["all_failed"] },
    "SH-07": { label: "成功且截断且交付终态 delivered", shapeKey: "truncated_delivery", calls: [{ outcome: "ok", truncated: 1 }], delivery: "delivered", shapes: ["truncated_delivery"], membership: ["truncated_delivery"] },
    "SH-08": { label: "成功且截断且交付终态 failed", shapeKey: null, calls: [{ outcome: "ok", truncated: 1 }], delivery: "failed", shapes: [], membership: [] },
    "SH-09": { label: "成功且截断且交付终态 pending", shapeKey: null, calls: [{ outcome: "ok", truncated: 1 }], delivery: "pending", shapes: [], membership: [] },
    "SH-10": { label: "同一接收时间两次调用", shapeKey: "same_time", calls: [{ outcome: "ok", truncated: 0 }, { outcome: "ok", truncated: 0 }], delivery: null, shapes: [], membership: [] },
    "SH-11": { label: "跨时间范围的问询", shapeKey: "cross_range", calls: [{ outcome: "ok", truncated: 0 }], delivery: null, shapes: [], membership: [] }
  };
  return idsOf("SH").map((scenarioId) => {
    const range = plannedRange("SH", scenarioId);
    if (scenarioId.startsWith("SH-NOQUERY")) {
      return mk({
        scenarioId, group: "SH", caseIds: ["ATU-03"], identityLabel: FIXTURE_ID, plannedTimeRange: range,
        setupInputs: { prewrittenMarker: `atu-atu-${scenarioId}`, queryCalls: 0, nonQueryCalls: [{ tool: "wiki_search", outcome: "ok" }] },
        expectedMembership: { unlabeledInquiry: true, inShapeFilters: [], includedInAllInteractive: true },
        expectedCounts: { turns: 1, queryCalls: 0, quickFilterMembershipContribution: 0 },
        expectedFields: { resultShapes: [], noQueryCallMeansNoShapeLabel: true },
        expectedError: null,
        nullReasons: { expectedError: "negative shape control; no request error expected" }
      });
    }
    const key = scenarioId.split("-").slice(0, 2).join("-");
    const t = tables[key];
    const variant = scenarioId.endsWith("-B") ? "B" : "A";
    const sameTime = key === "SH-10";
    return mk({
      scenarioId, group: "SH", caseIds: ["ATU-03"], identityLabel: FIXTURE_ID, plannedTimeRange: range,
      setupInputs: {
        prewrittenMarker: `atu-atu-${scenarioId}`,
        shapeKey: key,
        shapeLabel: t.label,
        variant,
        calls: sameTime
          ? t.calls.map((c) => ({ outcome: c.outcome, truncated: c.truncated, receivedAt: "same timestamp" }))
          : t.calls.map((c, i) => ({ outcome: c.outcome, truncated: c.truncated, receivedAtOffsetSeconds: i })),
        deliveryTerminalState: t.delivery,
        note: "A/B pair gives >=2 fixtures for this SC-03 combination"
      },
      expectedMembership: {
        shapeFilterMembership: t.membership,
        resultShapesExpected: t.shapes,
        includedInAllInteractive: true,
        excludedFromQuickFiltersExcept: t.membership,
        pageAndCountsSameWatermark: true
      },
      expectedCounts: {
        turns: 1,
        queryCalls: t.calls.length,
        quickFilterMembershipContribution: t.membership.length > 0 ? 1 : 0,
        shapeCombinationIndexA: 1,
        shapeCombinationIndexB: 2
      },
      expectedFields: {
        resultShapes: t.shapes,
        derivationRule: "D4: query-type calls only (lucy_query / lucy_certified_route / lucy_report_template), ordered by (entry receive time, access_log.id); truncated_delivery requires ok + truncated + delivery delivered",
        deliveryStateRequiredForShape: t.delivery,
        pendingDoesNotCountAsDelivered: key === "SH-09" ? true : undefined
      },
      expectedError: null,
      nullReasons: { expectedError: "positive shape fixture; no request error expected" },
      shapeRuleNote: key === "SH-04"
        ? "budget_exhausted 不是错误或拒绝 → fail_then_ok 不成立；保留为 SC-03 组合夹具，四快捷筛选均不命中"
        : key === "SH-08" || key === "SH-09"
          ? "截断但交付终态非 delivered → 不进入 truncated_delivery"
          : key === "SH-10"
            ? "同接收时刻仍按 (received time, access_log.id) 稳定排序并完整分页"
            : key === "SH-11"
              ? "形态基于该问询全部查数类调用，不受调用级筛选与时间范围截断影响"
              : t.label,
      extraEvidenceSlots: ["browser/atu-03-shape-filter.png", "browser/atu-03-member-page.png"]
    });
  });
}

function buildStepScenarios() {
  const FIXTURE_ID = "fixture:atu-atu-seed (SQL-seeded rows; user_id=atu_agent_001)";
  const defs = {
    "STEP-OK": {
      caseIds: ["ATU-05", "ATU-06"],
      setupInputs: { stepClass: "successful query", outcome: "ok", sqlSent: true, sqlExec: "ok", argsExec: "recorded", attempts: "recorded", outputSummary: "recorded", sentinelCell: "UAT_ATU_CELL_<random-suffix>" },
      membership: { stepVisibleInDrawer: true, sharedWithCallsRowExpansion: true },
      counts: { steps: 1, attemptsCount: 1 },
      fields: { outcome: "ok", sqlSent: true, sqlExec: "ok", argsExecRecorded: true, attemptsRecorded: true, outputSummaryRecorded: true, deliveryNotice: null, sentinelCellLeakedToPageOrNetwork: false },
      nullReasons: { "expectedFields.deliveryNotice": "delivered 状态不显示提示（D7 ④）" }
    },
    "STEP-DBFAIL": {
      caseIds: ["ATU-05", "ATU-06"],
      setupInputs: { stepClass: "database execution failure", outcome: "failed", sqlSent: true, sqlExec: "failed", externalErrorText: "UAT external error text (must not be shown raw on new rows)" },
      membership: { stepVisibleInDrawer: true, sharedWithCallsRowExpansion: true },
      counts: { steps: 1 },
      fields: { outcome: "failed", sqlExec: "failed", sqlSent: true, externalErrorTextRendering: "placeholder (new row)", rawExternalErrorTextNotShown: true, resultCellValuesExposed: false }
    },
    "STEP-DENIED": {
      caseIds: ["ATU-05", "ATU-06"],
      setupInputs: { stepClass: "denied", outcome: "denied", upstreamStatus: "not_called", attempts: [] },
      membership: { stepVisibleInDrawer: true, sharedWithCallsRowExpansion: true },
      counts: { steps: 1, attemptsCount: 0 },
      fields: { outcome: "denied", upstreamStatus: "not_called", attempts: [], sqlSent: false, deliveryNotice: null },
      nullReasons: { "expectedFields.deliveryNotice": "准入拒绝直接写出（D7 ④）不显示提示" }
    },
    "STEP-RECOVER": {
      caseIds: ["ATU-05", "ATU-06"],
      setupInputs: { stepClass: "session recovery resend", outcome: "ok", attempts: [{ attempt: 1, result: "session_recovered" }, { attempt: 2, result: "ok" }] },
      membership: { stepVisibleInDrawer: true, sharedWithCallsRowExpansion: true },
      counts: { steps: 1, attemptsCount: 2 },
      fields: { attemptsCount: 2, resendAfterSessionRecovery: true, stepIdentityStable: true, argsAndSqlThreeColumnsMatchFixture: true }
    },
    "STEP-PRESEND": {
      caseIds: ["ATU-05"],
      setupInputs: { deliverySample: "submission-gate limit exceeded, error sent instead", deliveryState: "failed", reasonGroup: "pre_send", exampleReason: "response_too_large" },
      membership: { stepVisibleInDrawer: true },
      counts: { steps: 1 },
      fields: { deliveryState: "failed", deliveryReasonGroup: "pre_send", deliveryNotice: "客户端未收到以下内容（处理方准备的响应）", reasonCodeShown: true }
    },
    "STEP-MIDSEND": {
      caseIds: ["ATU-05"],
      setupInputs: { deliverySample: "connection closed mid-send", deliveryState: "failed", reason: "client_closed_before_finish" },
      membership: { stepVisibleInDrawer: true },
      counts: { steps: 1 },
      fields: { deliveryState: "failed", deliveryReason: "client_closed_before_finish", deliveryNotice: "交付未确认完成，以下为处理方准备的响应", reasonCodeShown: true }
    },
    "STEP-PENDING": {
      caseIds: ["ATU-05"],
      setupInputs: { deliverySample: "projection scheduler paused (REQ-0219)", deliveryState: "pending", projectionPaused: true },
      membership: { stepVisibleInDrawer: true },
      counts: { steps: 1 },
      fields: { deliveryState: "pending", deliveryNotice: "交付终态待定（在途或投影未追平）", reasonCodeShown: true }
    },
    "STEP-DIRECT": {
      caseIds: ["ATU-05"],
      setupInputs: { deliverySample: "admission rejection direct write", deliveryState: "unknown", reason: "admission_direct_write" },
      membership: { stepVisibleInDrawer: true },
      counts: { steps: 1 },
      fields: { deliveryState: "unknown", deliveryReason: "admission_direct_write", deliveryNotice: null },
      nullReasons: { "expectedFields.deliveryNotice": "D7 ④：unknown(admission_direct_write) 不显示提示" }
    },
    "STEP-LEGACY": {
      caseIds: ["ATU-05", "ATU-09"],
      setupInputs: { deliverySample: "pre-upgrade row", preUpgrade: true, deliveryState: "unknown", reason: "legacy", missingFields: ["argsExec", "attempts", "sql", "outputSummary"] },
      membership: { stepVisibleInDrawer: true, legacyRecord: true },
      counts: { steps: 1 },
      fields: { deliveryState: "unknown", deliveryReason: "legacy", deliveryNotice: null, missingFieldText: "改造前记录，未采集", legacyErrorTextLabel: "改造前记录", missingReasonsRecorded: true, timeoutDiagnosticsLegacyMapper: true },
      nullReasons: { "expectedFields.deliveryNotice": "D7 ④：unknown(legacy) 不显示提示" },
      baseLegacyIdentity: "atu_base_legacy"
    }
  };
  return idsOf("STEP").map((scenarioId) => {
    const def = defs[scenarioId];
    const extraEvidence = ["evidence-oracle/sql-oracle.json", "browser/atu-05-step-expand.png"];
    return mk({
      scenarioId, group: "STEP", caseIds: def.caseIds, identityLabel: FIXTURE_ID,
      plannedTimeRange: plannedRange("STEP", scenarioId),
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: null,
      nullReasons: { ...(def.nullReasons ?? {}), expectedError: "step detail fixture; no request error expected" },
      baseLegacyIdentity: def.baseLegacyIdentity,
      extraEvidenceSlots: extraEvidence
    });
  });
}

function buildGapScenarios() {
  const FIXTURE_ID = "fixture:atu-atu-seed (audit_maintenance_log rows; actor=atu-atu-seed)";
  const defs = {
    "GAP-CURRENT": {
      setupInputs: { maintenanceEventType: "projection_write_failed", scanned: 0, matched: 0, updated: 0, faultToggle: "projection write failure point on then off" },
      membership: { completenessBlock: "currentWriteHealth", noticeVisibleDuringFault: true },
      counts: { scanned: 0, matched: 0, updated: 0, windowMinutes: 15 },
      fields: { currentWriteHealthFailuresWhileFaulted: ">0", noticeAppearsWithFault: true, noticeDisappearsWithinMinutesAfterRecovery: 15, observedAtOwnField: true }
    },
    "GAP-HISTORICAL": {
      setupInputs: { maintenanceEventType: "historical_missed", scanned: 30, matched: 5, updated: 0, backfillScenario: "GAP-METADATA" },
      membership: { completenessBlock: "historical", persistsAfterRecovery: true },
      counts: { scanned: 30, matched: 5, updated: 0, historicalMissingBeforeBackfill: 5, historicalMissingAfterBackfill: 0 },
      fields: { historicalMissingShownAfterRecovery: true, afterMetadataBackfillMissingZero: true, metadataOnlyCountShownAfterBackfill: 4 }
    },
    "GAP-METADATA": {
      setupInputs: { maintenanceEventType: "metadata_backfill", scanned: 30, matched: 0, updated: 4 },
      membership: { completenessBlock: "historical.metadataOnly", label: "仅补元数据" },
      counts: { scanned: 30, matched: 0, updated: 4, metadataOnly: 4 },
      fields: { metadataOnlyNoticeShown: true, metadataOnlyCount: 4, historicalMissingCleared: true }
    },
    "GAP-PENDING": {
      setupInputs: { maintenanceEventType: "unsettled_window", scanned: 1, matched: 0, updated: 0, hours: "earlier hour still in-flight, middle settled, selected range partially covers hour with pending window" },
      membership: { completenessBlock: "historical.pendingWindows", listedPerSegment: true },
      counts: { scanned: 1, pendingWindowsListed: 1 },
      fields: { pendingWindows: "list of {since,until,reason,earliestIngressAt}", allowedReasons: ["in_flight", "cursor_lag"], hourBoundaries: "whole-hour", earliestIngressAtNullOrTimestamp: true, hourBoundariesMatchFixturePlan: true }
    },
    "GAP-NOEVICTION": {
      setupInputs: { maintenanceEventType: "no_eviction", scanned: 30, matched: 0, updated: 0, instanceAge: "less than one year", evictionTouched: false },
      membership: { completenessBlock: "evictions", noticeVisible: false },
      counts: { scanned: 30, matched: 0, updated: 0, evictionRanges: 0 },
      fields: { evictionNoticeVisible: false, evictionsRanges: [], notInferredFromInstanceAgeOrFileSize: true }
    },
    "GAP-EVICTION": {
      setupInputs: { maintenanceEventType: "eviction_reached", scanned: 366, matched: 12, updated: 12, instanceAge: "under one year but hit cap (covered)" },
      membership: { completenessBlock: "evictions", noticeVisible: true },
      counts: { scanned: 366, matched: 12, updated: 12, evictionCount: 12 },
      fields: { evictionNoticeVisible: true, evictionCountMatchesFixture: 12, evictionRangeAndCountShown: true, includesUnderOneYearCapCase: true }
    }
  };
  return idsOf("GAP").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: "GAP", caseIds: ["ATU-07"], identityLabel: FIXTURE_ID,
      plannedTimeRange: plannedRange("GAP", scenarioId),
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: null,
      nullReasons: { expectedError: "maintenance-log fixture; no request error expected" },
      requiresFixtures: ["projection write failure fault point (isolated stack)", "maintenance-log replicas"],
      extraEvidenceSlots: ["browser/atu-07-completeness-notice.png", "environment/fault-toggle-verification.json"]
    });
  });
}

function buildExpScenarios(frozenBase) {
  const FIXTURE_ID = "fixture:atu-atu-seed + auditReader (export UI)";
  const fb = frozenBase ?? {};
  const frozenHashes = {
    frozenBaseExport: {
      fixedExportUntil: fb.fixedExportUntil ?? null,
      fixedExportSince: fb.fixedExportSince ?? null,
      user: fb.user ?? "atu_base_legacy",
      turnsCsvSha256: fb.turnsSha256 ?? null,
      callsCsvSha256: fb.callsSha256 ?? null,
      filenamePattern: "audit-<kind>-<timestamp>-<seq>.csv"
    }
  };
  const defs = {
    "EXP-N": {
      setupInputs: { exportKind: "calls", pageLimitN: "N = LUCY_AUDIT_EXPORT_MAX_ROWS (default 10000)", rowsInScope: "N", expectedNextPage: false },
      membership: { firstPageRows: "all N", nextPageExists: false },
      counts: { rowsInScope: "N", nextPageRows: 0 },
      fields: { continuationHintShown: false, noNextCursorHeader: true, filenamePatternPresent: true, frozenBase: frozenHashes.frozenBaseExport }
    },
    "EXP-N1": {
      setupInputs: { exportKind: "calls", pageLimitN: "N (default 10000)", rowsInScope: "N+1", expectedNextPage: true },
      membership: { firstPageRows: "N", nextPageRows: ["row N+1 only"] },
      counts: { rowsInScope: "N+1", remainingCount: 1, nextPageRows: 1 },
      fields: { continuationHintShown: true, hintRemainingCountMatchesPlan: 1, hintOffersNextPageDownload: true, nextPageContainsOnlyRemainingRow: true }
    },
    "EXP-LARGE-MORE": {
      setupInputs: { exportKind: "calls", rowsInScope: "> large-file threshold", hasNextPage: true },
      membership: { firstPageRows: "up to page limit", nextPageRows: ["subsequent rows"] },
      counts: { hasNextPage: true },
      fields: { continuationHintShown: true, largeFileNoticeShown: true, bothNoticesTogether: true, nextPageContainsOnlySubsequentRows: true }
    },
    "EXP-LARGE-END": {
      setupInputs: { exportKind: "calls", rowsInScope: "> large-file threshold", hasNextPage: false },
      membership: { firstPageRows: "all rows in scope", nextPageRows: [] },
      counts: { hasNextPage: false },
      fields: { largeFileNoticeShown: true, continuationHintShown: false }
    },
    "EXP-SAME-TIME": {
      setupInputs: { exportKind: "calls", rowsInScope: "> N", identicalTimestampForAllRows: true, cursorTieBreak: "(ts,id)" },
      membership: { pagesDrainAllRows: true, duplicates: 0, missing: 0 },
      counts: { rowsInScope: "> N", pagesExpected: "ceil(rows/N)" },
      fields: { sameTimestampRowsPagedCompletely: true, cursorIncludesIdTieBreak: true, noDuplicateOrMissingRows: true }
    },
    "EXP-LATE": {
      setupInputs: { exportKind: "calls", frozenBaseRows: true, lateRowWrittenBetweenFirstAndSecondRequest: true, lateRowTsEarlierThanUntil: true, expectedExclusion: true },
      membership: { firstFileIncludes: "rows visible at frozen first-request snapshot", nextPageIncludes: "only rows within frozen upper edge", lateRowExcluded: true },
      counts: { lateRowsSwallowed: 0 },
      fields: { lateRowNotInCurrentFile: true, lateRowNotInContinuationPage: true, frozenBaseHashes: frozenHashes.frozenBaseExport }
    },
    "EXP-FILTER-CHANGE": {
      setupInputs: { exportKind: "calls", responseDelayFault: "export response delayed", filterChanges: ["after hint shown", "while request in flight before response"] },
      membership: { oldResponseDoesNotOverrideNewFilter: true },
      counts: { exportRequests: 2 },
      fields: { hintDisappearsAfterFilterChange: true, staleResponseDoesNotShowHint: true, noWriteRequests: true }
    }
  };
  return idsOf("EXP").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: "EXP", caseIds: ["ATU-08"], identityLabel: FIXTURE_ID,
      plannedTimeRange: plannedRange("EXP", scenarioId),
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: null,
      nullReasons: { expectedError: "export fixture; no request error expected" },
      requiresFixtures: ["export delay fault point (isolated stack)", "frozen Base CSV hashes"],
      extraEvidenceSlots: ["browser/atu-08-export-hint.png", "baseline/csv-base-hashes.json"]
    });
  });
}

function buildReadScenarios() {
  const READER = "auditReader";
  const defs = {
    "READ-PROBE": {
      setupInputs: { arm: "Wm-A", barrier: "list response then facets request", action: "append real probe call to a listed interactive inquiry after list" },
      membership: { oldViewTicket: "inquiry stays interactive; counts unchanged; new probe call excluded by maxCallId", refresh: "inquiry becomes probe; hiddenCounts/total sync" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { oldTokenClassStable: "interactive", refreshedClass: "probe", oldTokenNotInvalidatedByOrdinaryAppend: true, hiddenCountsAndTotalSyncedOnRefresh: true },
      error: null
    },
    "READ-APPEND": {
      setupInputs: { arm: "Wm-B", action: "append ordinary call and a new inquiry after list response" },
      membership: { oldViewTicket: "new inquiry/call id not present; old members unchanged", refresh: "includes new rows" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { oldTokenExcludesNewIds: true, refreshIncludesNewIds: true, no409: true },
      error: null
    },
    "READ-LATE-SOP": {
      setupInputs: { arm: "Wm-C", action: "pause projection then resume with late delivered terminal", projectionPaused: true },
      membership: { oldViewTicket: "delivery state/membership unchanged", refresh: "converges to delivered" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { lateDeliveredNotIncludedInOldViewTicket: true, refreshConverges: true, deliveredNotReversed: true },
      error: null
    },
    "READ-PURGE": {
      setupInputs: { arm: "Wm-D", action: "real retention cleanup removes a listed row after list response", writeVia: "isolated retention helper" },
      membership: { oldViewTicket: "invalidated; must not return old total with missing page", refresh: "consistent membership/counts" },
      counts: { oldTokenStatus: 409, autoRefreshMax: 1 },
      fields: { oldTotalWithMissingPageForbidden: true, secondConflictStopsAutoRefresh: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_INVALIDATED" }
    },
    "READ-REBIND": {
      setupInputs: { arm: "Wm-E", action: "modify old attribution / backfill old ownership", writeVia: "isolated attribution mutation helper" },
      membership: { oldViewTicket: "invalidated after generation change", refresh: "consistent" },
      counts: { oldTokenStatus: 409, autoRefreshMax: 1 },
      fields: { generationBumped: true, noStalePageWithOldTotal: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_INVALIDATED" }
    },
    "READ-REBUILD": {
      setupInputs: { arm: "Wm-E", action: "rebuild inferred association of listed inquiry", writeVia: "isolated rebuild helper" },
      membership: { oldViewTicket: "invalidated; old rebuilt membership not mixed", refresh: "consistent" },
      counts: { oldTokenStatus: 409, autoRefreshMax: 1 },
      fields: { generationBumped: true, consistentRefreshOnce: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_INVALIDATED" }
    },
    "READ-TWO-CONFLICTS": {
      setupInputs: { arm: "Wm-F", action: "two consecutive actual membership changes (cleanup/rebind) across list/facets round" },
      membership: { firstConflict: "one round refresh list+facets with new token", secondConflict: "no automatic new round" },
      counts: { conflicts: 2, autoRefreshRoundsMax: 1, facetRefetchPerRound: 1 },
      fields: { secondConflictStopsAutoRefresh: true, keepsExistingListAndFilters: true, manualRefreshOffered: true, noPollingOrMcpReplay: true },
      error: { secondConflictStatus: 409, code: "AUDIT_READ_VIEW_INVALIDATED" }
    },
    "READ-BASE": {
      setupInputs: { arm: "Wm-G", action: "reported inquiry with zero associated calls uses immutable inquiry_base_access_class; legacy null base stays null" },
      membership: { reportedZeroCallsClass: "from inquiry_base_access_class (interactive or integration)", legacyNullClass: "unclassified" },
      counts: { reportedZeroCallsRows: 1, legacyNullRows: 1 },
      fields: { usesImmutableBaseClassOnly: true, forbidsMaterializedInquiryAccessClass: true, legacyNullDisplaysUnclassified: true },
      error: null
    },
    "READ-LEGACY-BASE": {
      setupInputs: { arm: "Wm-G", action: "legacy rows with null base class (including Base v0.42.3 pre-upgrade rows) read as unclassified" },
      membership: { legacyRows: ["SRC-LEGACY-01", "base:atu_base_legacy"], displayedClass: "unclassified" },
      counts: { legacyNullRows: ">=1" },
      fields: { displayedClass: "unclassified", legacyMarker: "改造前记录，未采集", notLeakingCurrentClass: true },
      error: null
    },
    "READ-CLOSE-NORMAL": {
      setupInputs: { arm: "Wm-H", action: "normal close of in-flight operation under same SOP cursor after list" },
      membership: { oldViewTicket: "delivery terminal state/membership/counts unchanged", refresh: "reflects close per new watermark" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { oldTokenDeliveryStateUnchanged: true, refreshReflectsNewFacts: true, endSeqIsFirstCloseOnly: true },
      error: null
    },
    "READ-CLOSE-NO-TERMINAL": {
      setupInputs: { arm: "Wm-H", action: "close without terminal state under same SOP cursor after list" },
      membership: { oldViewTicket: "terminal state/membership/counts unchanged", refresh: "interprets per new watermark" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { oldTokenStable: true, refreshAppliesNewWatermarkRules: true },
      error: null
    },
    "READ-CLOSE-IDEMPOTENT": {
      setupInputs: { arm: "Wm-H", action: "duplicate close of same operation; compare endSeq and close history" },
      membership: { oldViewTicket: "endSeq unchanged after duplicate close", closeHistory: "single entry" },
      counts: { closeHistoryAppendCount: 1 },
      fields: { startSeqRecordedOnce: true, endSeqUnchangedOnDuplicateClose: true, noNewCloseHistoryEntry: true },
      error: null
    },
    "READ-SETTLE-15M": {
      setupInputs: { arm: "Wm-I", action: "advance past window end + 15 minutes after list" },
      membership: { oldViewTicket: "settled-window interpretation frozen by old token", refresh: "uses new asOfNow >= windowEnd+15m" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { usesFrozenAsOfNowNotLaterNow: true, refreshReevaluatesWindowSettlement: true },
      error: null
    },
    "READ-CUTOFF-365D": {
      setupInputs: { arm: "Wm-I", action: "advance past 365-day cutoff after list" },
      membership: { oldViewTicket: "frozen asOfNow cutoff unchanged", refresh: "reevaluates cutoff with new asOfNow" },
      counts: { oldTokenStatus: 200, autoRefreshRounds: 0 },
      fields: { cutoffUsesFrozenAsOfNow: true, refreshReevaluatesCutoff: true },
      error: null
    },
    "READ-FUTURE-LIVE": {
      setupInputs: { arm: "Wm-J", action: "emit live event with seq greater than maxLedgerSeq / liveReadSeq after list" },
      membership: { oldViewTicket: "future live event excluded from old base", refresh: "visible per new watermark" },
      counts: { oldTokenStatus: 200, futureLiveIncluded: 0 },
      fields: { futureLiveNotBackfilled: true, liveReadSeqFrozenAtCapture: true },
      error: null
    },
    "READ-FUTURE-LEDGER": {
      setupInputs: { arm: "Wm-J", action: "emit ledger event with seq > maxLedgerSeq after list" },
      membership: { oldViewTicket: "future ledger event excluded", refresh: "visible per new watermark" },
      counts: { oldTokenStatus: 200, futureLedgerIncluded: 0 },
      fields: { futureLedgerNotBackfilled: true, maxLedgerSeqStrictUpperBound: true },
      error: null
    },
    "READ-CROSS-BOUND": {
      setupInputs: { arm: "Wm-J", action: "received seq > maxLedgerSeq new operation at same list request boundary" },
      membership: { oldViewTicket: "cross-bound operation excluded from maxCallId base; must not be labeled legacy", refresh: "included under new watermark" },
      counts: { crossBoundMislabeledLegacy: 0 },
      fields: { excludedFromBase: true, notMislabeledLegacy: true, genuinePreLedgerRowsKeepLegacy: true },
      error: null
    },
    "READ-HISTORY-OVERFLOW": {
      setupInputs: { arm: "Wm-K", action: "fill close history beyond 32768 so capacity eviction hits old watermark" },
      membership: { oldViewTicket: "explicit 409 invalidated or stable within capacity exception; never silently changed", refresh: "recovery bounded, no fake empty live" },
      counts: { closeHistoryCapacity: 32768, oldTokenStatus: 409 },
      fields: { noFakeEmptyLive: true, noFrequentGlobalBump: true, explicit409Only: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_INVALIDATED" }
    },
    "READ-LONG-SSE": {
      setupInputs: { arm: "Wm-K/L", action: "long SSE active stream observed across >120s token TTL and close-history capacity pressure" },
      membership: { sseActive: "not deleted by TTL; monotonic drain preserved" },
      counts: { closeHistoryCapacity: 32768, tokenTtlMs: 120000 },
      fields: { longSseNotDeletedByTokenTtl: true, monotonicTtlEvictionForCloseHistory: true, boot409OnRestart: true },
      error: null
    },
    "READ-SOP-OLD-STATE": {
      setupInputs: { arm: "Wm-M", action: "more recent seq overwrote current SOP state; reader must restore old state from seq <= min(maxLedgerSeq, sopCursor) events" },
      membership: { oldStateRestored: true, tailBoundedFill: "records in (sopCursor, maxLedgerSeq] filled by seq primary key", missingSopNotTreatedAsNoIngress: true },
      counts: { lastSeqUpperBound: "min(maxLedgerSeq, sopCursor)", wildJsonScan: 0 },
      fields: { restoreOldMergeSemantics: true, lastSeqLeqL: true, missingSopNotNoIngress: true, boundedBudgetOrLocalUnavailable: true },
      error: null
    },
    "READ-TAIL": {
      setupInputs: { arm: "Wm-M", action: "unprojected tail (sopCursor, maxLedgerSeq] completed via seq primary key bounded read" },
      membership: { tailCandidates: "canonical bounded read", budgetInsufficient: "local unavailable + original list" },
      counts: { wildJsonScan: 0 },
      fields: { boundedTailFillBySeqPk: true, missingSopNotNoIngress: true, budgetInsufficientReturnsLocalUnavailable: true },
      error: null
    },
    "READ-BUDGET": {
      setupInputs: { arm: "Wm-M", action: "reader budget insufficient when covering old state/tail" },
      membership: { localUnavailable: true, originalListReachable: true },
      counts: { wildJsonScan: 0 },
      fields: { noWildJsonScan: true, noWideNodeScan: true, localUnavailableWithReason: true, originalListReachable: true },
      error: null
    },
    "READ-ADAPTER-COMBINED": {
      setupInputs: { arm: "Wm-N", action: "default combined process (buildProxy) positive control with same-owner read adapter" },
      membership: { traceEnhancedListAvailable: true },
      counts: { traceSchemaExpected: 1 },
      fields: { traceReadBlockPresent: true, watermarkFieldsPresent: ["maxCallId", "maxInquiryNo", "maxAuthFailureId", "maxLedgerSeq", "sopCursor", "asOfNow", "liveReadSeq", "membershipGeneration", "bootId", "issuedAt", "expiresAt"], legacyFieldsPreserved: true },
      error: null
    },
    "READ-ADAPTER-MISSING": {
      setupInputs: { arm: "Wm-N", action: "same-owner adapter missing (split-form negative control)" },
      membership: { enhancedUnavailable: true, originalListWithoutTraceSchemaReachable: true, legitMcpQueryWorks: true },
      counts: { enhancedStatus: 503 },
      fields: { originalListReachable: true, noTreatingUnknownLiveAsEmpty: true, legitMcpQueryUnaffected: true },
      error: { status: 503, code: "AUDIT_TRACE_READ_UNAVAILABLE" }
    },
    "READ-FIRST-FALLBACK": {
      setupInputs: { arm: "Wm-N", action: "first read has no prior list and adapter unavailable or consecutive 409" },
      membership: { enhancedUnavailable: true, fallbackOriginalListReachable: true },
      counts: { fallbackExplicit: true },
      fields: { noPriorListRequiredForFallback: true, representableFiltersPreserved: true, enhancedCountsExplicitlyUnavailable: true, legitMcpQueryWorks: true },
      error: { trigger: "adapter unavailable or consecutive 409", fallbackEndpoint: "/api/admin/audit/turns without traceSchema", fallbackStatus: 200 }
    }
  };
  return idsOf("READ").map((scenarioId) => {
    const def = defs[scenarioId];
    const caseIds = ["READ-ADAPTER-COMBINED", "READ-ADAPTER-MISSING", "READ-FIRST-FALLBACK"].includes(scenarioId)
      ? ["ATU-02", "ATU-D"]
      : ["READ-BASE", "READ-LEGACY-BASE"].includes(scenarioId)
        ? ["ATU-02", "ATU-03"]
        : ["ATU-02", "ATU-03", "ATU-D"];
    return mk({
      scenarioId, group: "READ", caseIds, identityLabel: READER,
      plannedTimeRange: {
        anchor: "first list request",
        window: "default 7d or explicit selected range",
        asOfNow: "frozen at first list response",
        monotonicDeadlineMs: 120000
      },
      setupInputs: {
        watermarkInvariants: {
          beforeAfter: "record before/after call/ledger/SOP upper bounds",
          asOfNow: "required UTC RFC3339 ms",
          liveReadSeq: "required non-negative safe integer",
          historyFloorSeq: "required non-negative safe integer",
          monotonicDeadline: "first capture monotonic ms + 120000",
          tokenBodyPersisted: false
        },
        ...def.setupInputs
      },
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: def.error,
      nullReasons: def.error === null ? { expectedError: "watermark race arm expects valid read or bounded refresh, not a request error" } : {},
      requiresFixtures: ["Wm watermark race driver", "isolated fault points", "independent client/DB oracle"],
      extraEvidenceSlots: ["race-evidence/" + scenarioId + ".json"]
    });
  });
}

function buildTokenScenarios() {
  const defs = {
    "TOKEN-LENGTH": {
      setupInputs: { boundaryBytes: 2048, cases: ["<=2048 accepted", ">2048 rejected"] },
      membership: { acceptedWithinTtl: true, rejectedOverLimit: true },
      counts: { maxTokenBytes: 2048 },
      fields: { boundaryAcceptedAt2048: true, rejectedAt2049: true, asciiByteLength: true },
      error: { status: 400, code: "AUDIT_READ_TOKEN_INVALID" }
    },
    "TOKEN-FORGE": {
      setupInputs: { tamper: "forge HMAC signature / body scalar", tokenSecretInResponse: false },
      membership: { noDataReturned: true },
      counts: { responseContainsSensitiveField: 0 },
      fields: { rejectedExplicitly: true, secretNeverInBodyOrLog: true },
      error: { status: 400, code: "AUDIT_READ_TOKEN_INVALID" }
    },
    "TOKEN-EXPIRE": {
      setupInputs: { ttlMs: 120000, clock: "same boot monotonic clock" },
      membership: { expiredTokenRefused: true },
      counts: { ttlMs: 120000 },
      fields: { expiryByMonotonicDeadline: true, expiresAtPublicIsIssuedAtPlus120s: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_EXPIRED" }
    },
    "TOKEN-WALL-JUMP": {
      setupInputs: { wallClockJumps: ["forward", "backward"], clockUnderTest: "monotonic deadline", oracleUtcClocks: true },
      membership: { noTtlExtension: true },
      counts: { ttlMs: 120000 },
      fields: { wallForwardDoesNotExtend: true, wallBackwardDoesNotExtend: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_EXPIRED" }
    },
    "TOKEN-HISTORY-TTL": {
      setupInputs: { closeHistoryCapacity: 32768, condition: "monotonic TTL eviction / history floor advanced beyond liveReadSeq" },
      membership: { explicit409Only: true },
      counts: { closeHistoryCapacity: 32768 },
      fields: { historyFloorRule: "liveReadSeq < historyFloorSeq => 409", explicit409NotSilentChange: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_INVALIDATED" }
    },
    "TOKEN-BOOT": {
      setupInputs: { action: "restart process / bootId change after token issued" },
      membership: { oldTokenRefusedAfterBootChange: true },
      counts: { tokenTtlMs: 120000 },
      fields: { bootBoundToProcessPrivateRandomMaterial: true, bootChangeExplicit409: true },
      error: { status: 409, code: "AUDIT_READ_VIEW_EXPIRED" }
    },
    "TOKEN-SUBJECT": {
      setupInputs: { actor: "authenticated subject other than issuer", action: "reuse another subject's readToken" },
      membership: { noDataReturned: true },
      counts: { subjectHashBound: true },
      fields: { subjectHashMismatchExplicit: true, noReuse: true },
      error: { status: 403, code: "AUDIT_READ_TOKEN_SUBJECT_MISMATCH" }
    },
    "TOKEN-FILTER": {
      setupInputs: { mismatches: ["filterHash mismatch", "view mismatch", "drop required filter"] },
      membership: { invalidTokenRejected: true },
      counts: { noAutoRetry: true },
      fields: { filterHashAndViewBound: true, noSilentNewWatermark: true },
      error: { status: 400, code: "AUDIT_READ_TOKEN_INVALID" }
    },
    "TOKEN-AUTH": {
      setupInputs: { unauthenticatedRequestWithValidIssuedTicket: true, tokenCarriesPermissions: false },
      membership: { originalAuthRunsFirst: true },
      counts: { permissionStringsInIssuedTicket: 0 },
      fields: { unauthReturns401BeforeTokenValidation: true, tokenIsNotPermission: true, noTokenValidityLeakToUnauthorized: true },
      error: { status: 401, code: "AUTH_REQUIRED" }
    }
  };
  return idsOf("TOKEN").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: "TOKEN", caseIds: ["ATU-D"], identityLabel: "auditReader (token boundary probes)",
      plannedTimeRange: { anchor: "token issue time", window: "within 120s TTL unless expiry case", monotonicDeadlineMs: 120000 },
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: def.error,
      requiresFixtures: ["DTO/token contract fixture", "independent monotonic + UTC clock oracle", "request byte-length oracle"],
      extraEvidenceSlots: ["contract-evidence/" + scenarioId + ".json"]
    });
  });
}

function buildMiscScenarios() {
  const defs = {
    "READONLY-MCP": {
      group: "MISC", caseIds: ["ATU-11"], identityLabel: "auditReader + interactiveMcp",
      setupInputs: {
        networkPanelCapture: true,
        auditPageActions: ["list load", "facet counts", "drawer open", "export", "concurrent REQ-0219 cleanup"],
        concurrentMcp: "parallel pure MCP lucy_query inquiries during page actions"
      },
      membership: { noWriteRequests: true, mcpAllSucceed: true },
      counts: { writeHttpRequests: 0, concurrentMcpAttempted: ">=1", concurrentMcpSucceededEqualsAttempted: true },
      fields: { pageOperationsReadOnly: true, parallelMcpQueriesAllCompleted: true },
      error: null,
      nullReasons: { expectedError: "read-only observation scenario; no error expected" }
    },
    "TRANSLATE-POSITIVE": {
      group: "MISC", caseIds: ["ATU-12"], identityLabel: "auditReader + Tr translation fixture",
      setupInputs: {
        trFixture: "plain Chinese explanatory paragraph visible on page",
        browserTranslation: "Chrome full-page translation rendered to English first",
        preservedTokens: ["SQL text", "args JSON", "table names", "field names", "tool names", "inquiry ID", "correlation key", "call trace ID"]
      },
      membership: { translatedParagraphObserved: true, tokensPreserved: true },
      counts: { preservedTokenCategories: 8 },
      fields: { translatedPlainText: true, preservedTechnicalTokensUnchanged: true },
      error: null,
      nullReasons: { expectedError: "translation positive control; no error expected" }
    },
    "EMPTY": {
      group: "MISC", caseIds: ["ATU-E", "ATU-02"], identityLabel: "auditReader",
      setupInputs: { timeRange: "selected window with zero inquiries at all", activeView: "问询记录" },
      membership: { emptyRange: true, zeroRows: true },
      counts: { rows: 0 },
      fields: { emptyRangeText: "当前范围无记录", suggestsAdjustTimeRange: true, distinctFromZeroMatchCopy: true },
      error: null,
      nullReasons: { expectedError: "empty range is a valid empty state, not an error" }
    },
    "ZERO-MATCH": {
      group: "MISC", caseIds: ["ATU-E"], identityLabel: "auditReader",
      setupInputs: { range: "populated range", filterCombo: "fixture-verified zero-hit combination", views: ["问询记录", "调用流水"] },
      membership: { zeroRows: true, zeroMatchComboVerifiedByPlan: true },
      counts: { rows: 0 },
      fields: { zeroMatchTurnsText: "没有符合筛选条件的问询", zeroMatchCopyDistinctPerPageTab: true, providesClearFilterAction: true },
      error: null,
      nullReasons: { expectedError: "zero match is a valid empty state, not an error" }
    },
    "FAULT-LIST": {
      group: "MISC", caseIds: ["ATU-E", "ATU-02"], identityLabel: "auditReader (isolated fault point)",
      setupInputs: { faultPoint: "list API failure", toggle: "on then off" },
      membership: { listFailed: true, filtersRetained: true },
      counts: { facetRequestsThisRound: 0 },
      fields: { listAreaExplainsReason: true, keepsFilterConditions: true, noFacetRequestsWhenListFails: true },
      error: { injectedFault: true, uiExpectation: "列表区说明原因并保留筛选条件" }
    },
    "FAULT-FACET": {
      group: "MISC", caseIds: ["ATU-E", "ATU-02"], identityLabel: "auditReader (isolated fault point)",
      setupInputs: { faultPoints: ["list and drawer delay", "facet count delay then success", "single facet timeout"], perFacetTimeoutMs: 2000 },
      membership: { listUsableBeforeFacets: true, staleResponseDiscarded: true },
      counts: { perFacetTimeoutMs: 2000, unavailableValuesRepresentation: "null (not 0)" },
      fields: { listFirstOperable: true, delayedFacetFillsLater: true, singleTimeoutMarksOnlyThatFacet: true, unavailableIsNullNotZero: true, staleResponseAfterFilterChangeDiscarded: true, noRetryLoop: true },
      error: { timeoutStatus: "facet pending/unavailable", uiExpectation: "单项提示，其它项与列表可操作" }
    },
    "FAULT-STEP": {
      group: "MISC", caseIds: ["ATU-E", "ATU-05"], identityLabel: "auditReader (isolated fault point)",
      setupInputs: { faultPoint: "single step detail failure", toggle: "on then off" },
      membership: { onlyThatStepShowsError: true },
      counts: { failedSteps: 1 },
      fields: { onlyFailedStepPrompted: true, otherStepsAndDrawerRemainUsable: true },
      error: { injectedFault: true, uiExpectation: "单步详情失败只在该步提示" }
    }
  };
  return idsOf("MISC").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: def.group, caseIds: def.caseIds, identityLabel: def.identityLabel,
      plannedTimeRange: plannedRange("MISC", scenarioId),
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: def.error,
      nullReasons: def.nullReasons,
      requiresFixtures: ["isolated fault points (list/drawer delay, facet timeout, step failure) default off"],
      extraEvidenceSlots: ["browser/" + scenarioId.toLowerCase() + ".png"]
    });
  });
}

function buildDeeplinkScenarios() {
  const defs = {
    "DEEPLINK-KEY": {
      setupInputs: { linkType: "correlation key (lucy_...) as turnId deep link", target: "integration inquiry with lucy_ correlation key" },
      membership: { switchesTo: "问询记录", opensDrawer: true, showsTemporaryAllAccessClassesHint: true, noticeWhenFilterExcludesTarget: "当前筛选未包含该记录" },
      counts: { targets: 1 },
      fields: { tab: "问询记录", drawerOpened: true, temporaryHint: "已临时显示全部接入类别" },
      error: null
    },
    "DEEPLINK-NO": {
      setupInputs: { linkType: "numeric inquiry ID / lucy_rec_ key as turnId deep link", target: "integration inquiry (lucy_rec_ ...)" },
      membership: { switchesTo: "问询记录", opensDrawer: true, showsTemporaryAllAccessClassesHint: true },
      counts: { targets: 1 },
      fields: { tab: "问询记录", drawerOpened: true, numericAndRecordKeyBothResolve: true },
      error: null
    },
    "DEEPLINK-EVENT": {
      setupInputs: { linkType: "eventId deep link", target: "call belonging to an inquiry", extra: "other events sharing ID prefix" },
      membership: { switchesTo: "调用流水", exactRowExpanded: true, otherPrefixEventsNotExpanded: true, canJumpToOwningInquiry: true },
      counts: { expandedRows: 1 },
      fields: { exactEventIdOnly: true, noSecondStepPath: true, jumpToOwningInquiryOpensDrawer: true },
      error: null
    },
    "DEEPLINK-CONFLICT": {
      setupInputs: { linkType: "link with conflicting tab and without target time range", conflict: "tab=调用流水 + range excludes target" },
      membership: { stillDirectToTarget: true, noticeText: "当前筛选未包含该记录" },
      counts: { targets: 1 },
      fields: { targetLinkWinsOverConflictingTab: true, noticeShown: true, filtersPreserved: true },
      error: null
    },
    "DEEPLINK-MISSING": {
      setupInputs: { linkType: "link pointing to deleted/expired record", targetExists: false },
      membership: { notFoundText: "记录已过期或不存在", otherListContentKept: true },
      counts: { recordsFound: 0 },
      fields: { showsRecordGoneCopy: true, doesNotClearOtherList: true },
      error: { status: 404, code: "AUDIT_RECORD_NOT_FOUND" }
    }
  };
  return idsOf("DEEPLINK").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: "DEEPLINK", caseIds: ["ATU-13"], identityLabel: "auditReader",
      plannedTimeRange: plannedRange("DEEPLINK", scenarioId),
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: def.error,
      nullReasons: def.error === null ? { expectedError: "valid deep link; no error expected" } : {},
      extraEvidenceSlots: ["browser/" + scenarioId.toLowerCase() + ".png"]
    });
  });
}

function buildPerfScenarios() {
  const defs = {
    "PERF-BASE": { setupInputs: { arm: "pre-change baseline image", workload: "same workload (all access classes)", runsMin: 5, metrics: ["page interactive", "API first page"] }, membership: { nonExitDebug: true, countedIn043Exit: false }, counts: { runsMin: 5 }, fields: { browserAndApiSeparate: true, d14BudgetRef: "Spec D14" } },
    "PERF-CANDIDATE": { setupInputs: { arm: "candidate image same workload", workload: "same workload (all access classes)", runsMin: 5, metrics: ["page interactive", "API first page"] }, membership: { nonExitDebug: true, countedIn043Exit: false }, counts: { runsMin: 5 }, fields: { browserAndApiSeparate: true, firstPaintNotWorseThan20Percent: true } },
    "PERF-DEFAULT": { setupInputs: { arm: "new default first visit", runsMin: 5, modes: ["first visit default interactive"] }, membership: { nonExitDebug: true, countedIn043Exit: false }, counts: { runsMin: 5 }, fields: { browserAndApiSeparate: true } },
    "PERF-SHAPE": { setupInputs: { arm: "selected truncated_delivery shape", runsMin: 5, scope: ["first screen", "shape facet counts"] }, membership: { nonExitDebug: true, countedIn043Exit: false }, counts: { runsMin: 5 }, fields: { browserAndApiSeparate: true, facetCountsMeasured: true } }
  };
  return idsOf("PERF").map((scenarioId) => {
    const def = defs[scenarioId];
    return mk({
      scenarioId, group: "PERF", caseIds: [], identityLabel: "auditReader + browser harness",
      plannedTimeRange: { anchor: "performance run", window: "same scale tier", runsMin: 5 },
      setupInputs: def.setupInputs,
      expectedMembership: def.membership,
      expectedCounts: def.counts,
      expectedFields: def.fields,
      expectedError: null,
      nullReasons: { expectedError: "non-exit debug fixture (ATU-10 deferred); no request error expected" },
      exitScope: "non_043_debug",
      deferredCaseRef: "ATU-10",
      extraEvidenceSlots: ["perf/" + scenarioId + ".json"]
    });
  });
}

export function buildScenarios({ frozenBase = null } = {}) {
  return [
    ...buildSrcScenarios(),
    ...buildFuScenarios(),
    ...buildShScenarios(),
    ...buildStepScenarios(),
    ...buildGapScenarios(),
    ...buildExpScenarios(frozenBase),
    ...buildReadScenarios(),
    ...buildTokenScenarios(),
    ...buildPerfScenarios(),
    ...buildDeeplinkScenarios(),
    ...buildMiscScenarios()
  ];
}

export function buildPreWrittenScenarioPlan({ runId, seedPrefix = ATU_SEED_PREFIX, frozenBase = null }) {
  if (!runId || typeof runId !== "string" || !runId.trim()) throw new Error("runId is required");
  const scenarios = buildScenarios({ frozenBase });
  const ids = new Set(scenarios.map((s) => s.scenarioId));
  const missing = ATU_REQUIRED_SCENARIO_IDS.filter((id) => !ids.has(id));
  if (missing.length > 0) throw new Error(`scenario plan missing required scenarioIds: ${missing.join(", ")}`);
  const extra = scenarios.filter((s) => !ATU_REQUIRED_SCENARIO_IDS.includes(s.scenarioId) && !ATU_NON_EXIT_SCENARIO_IDS.includes(s.scenarioId));
  if (extra.length > 0) throw new Error(`scenario plan has unexpected scenarioIds: ${extra.map((s) => s.scenarioId).join(", ")}`);
  return {
    schema_version: ATU_SCHEMA_VERSION,
    slot: ATU_RESULT_SLOT,
    kind: "atu-prewritten-scenario-plan",
    runId,
    seedPrefix,
    specVersion: ATU_EXPECTED_SPEC_VERSION,
    caseIds: [...CASE_IDS],
    deferredCases: [...ATU_DEFERRED_043_CASES],
    nonExitScenarioIds: [...ATU_NON_EXIT_SCENARIO_IDS],
    requiredScenarioCount: ATU_EXPECTED_REQUIRED_COUNT,
    nonExitScenarioCount: ATU_EXPECTED_NON_EXIT_COUNT,
    totalScenarioCount: scenarios.length,
    oraclePolicy: ORACLE_METHOD,
    scenarios
  };
}

export function buildExpectedManifest({
  runId,
  seedPlanSha256,
  candidateImageDigest,
  dataSnapshotFingerprint,
  scenarios = null,
  frozenBase = null,
  generatedAt = new Date().toISOString()
}) {
  const list = scenarios ?? buildScenarios({ frozenBase });
  const expected = {
    schema_version: ATU_SCHEMA_VERSION,
    slot: ATU_RESULT_SLOT,
    runId,
    seedPlanSha256,
    candidateImageDigest,
    dataSnapshotFingerprint,
    specVersion: ATU_EXPECTED_SPEC_VERSION,
    seedPrefix: ATU_SEED_PREFIX,
    generatedAt,
    oraclePolicy: ORACLE_METHOD,
    caseIds: [...CASE_IDS],
    deferredCases: [...ATU_DEFERRED_043_CASES],
    nonExitScenarioIds: [...ATU_NON_EXIT_SCENARIO_IDS],
    scenarioCounts: {
      required: ATU_EXPECTED_REQUIRED_COUNT,
      nonExit: ATU_EXPECTED_NON_EXIT_COUNT,
      total: list.length
    },
    expectedFrozenBaseExport: frozenBase ?? null,
    scenarios: list
  };
  const validation = validateExpectedManifest(expected);
  if (!validation.ok) {
    throw new Error(`generated expected.json failed contract validation: ${validation.errors.join("; ")}`);
  }
  return expected;
}

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (!tok.startsWith("--")) continue;
    const key = tok.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else { flags[key] = next; i += 1; }
  }
  return flags;
}

export async function runExpectedCli(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  if (command !== "build") {
    console.error("Usage: atu-expected-scenarios.mjs build --run-id <id> --candidate-digest <sha256:...> --data-fingerprint <sha256:...> --baseline-json <path> --out-plan <path> --out-expected <path>");
    return 2;
  }
  const flags = parseFlags(rest);
  for (const req of ["run-id", "candidate-digest", "data-fingerprint", "out-plan", "out-expected"]) {
    if (!flags[req] || typeof flags[req] !== "string") {
      console.error(`missing required flag --${req}`);
      return 2;
    }
  }
  let frozenBase = null;
  if (flags["baseline-json"] && typeof flags["baseline-json"] === "string") {
    const csv = JSON.parse(await readFile(flags["baseline-json"], "utf8"));
    frozenBase = {
      fixedExportUntil: csv.fixedExportUntil ?? null,
      fixedExportSince: csv.fixedExportSince ?? null,
      user: csv.filter?.user ?? "atu_base_legacy",
      turnsSha256: csv.turnsCsv?.sha256 ?? null,
      callsSha256: csv.callsCsv?.sha256 ?? null
    };
  }
  const plan = buildPreWrittenScenarioPlan({
    runId: flags["run-id"],
    seedPrefix: flags["seed-prefix"] || ATU_SEED_PREFIX,
    frozenBase
  });
  const planText = `${JSON.stringify(plan, null, 2)}\n`;
  const planPath = path.resolve(flags["out-plan"]);
  await mkdir(path.dirname(planPath), { recursive: true });
  await writeFile(planPath, planText, "utf8");
  const seedPlanSha256 = sha256Hex(planText);
  const expected = buildExpectedManifest({
    runId: flags["run-id"],
    seedPlanSha256,
    candidateImageDigest: flags["candidate-digest"],
    dataSnapshotFingerprint: flags["data-fingerprint"],
    scenarios: plan.scenarios,
    frozenBase
  });
  const expectedPath = path.resolve(flags["out-expected"]);
  await mkdir(path.dirname(expectedPath), { recursive: true });
  await writeFile(expectedPath, `${JSON.stringify(expected, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({
    ok: true,
    planPath,
    planSha256: seedPlanSha256,
    expectedPath,
    expectedSha256: sha256Hex(`${JSON.stringify(expected, null, 2)}\n`),
    scenarioCount: expected.scenarios.length,
    requiredScenarioCount: ATU_EXPECTED_REQUIRED_COUNT,
    nonExitScenarioCount: ATU_EXPECTED_NON_EXIT_COUNT,
    caseCount: expected.caseIds.length,
    deferredCases: expected.deferredCases
  }, null, 2));
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const code = await runExpectedCli(process.argv.slice(2));
  process.exit(code);
}
