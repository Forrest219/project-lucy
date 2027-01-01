#!/usr/bin/env node
/**
 * Cross-release PM Live Gap Radar & Checklist Synchronizer (REQ-0195).
 *
 * Read-only by default: dynamically joins SSOTs without duplicating mutable status prose:
 *   1. Release Scope (`docs/releases/<version>-scope.md` + `<version>.json`)
 *   2. Evergreen Backlog (`docs/backlog/README.md` + `archive.md`)
 *   3. Spec Headers (`docs/specs/*-spec.md`)
 *   4. UAT Index (`docs/qa/uat/INDEX.md`)
 *   5. Database Support Matrix & Handbook (`docs/governance/database-support-matrix.md`, `docs/SYSTEM_HANDBOOK.md`)
 *
 * Usage:
 *   node scripts/pm/release-gap-radar.mjs [--version v0.40.0] [--json]
 *   node scripts/pm/release-gap-radar.mjs --sync [--version v0.40.0] [--checklist <relPath>]
 *   node scripts/pm/release-gap-radar.mjs --check [--strict-sync] [--version v0.40.0]
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventoryPrimarySpecRels, inventoryStagePrefix } from "../lint-spec-docs.mjs";
import { classifyVerdict, markdownCells, markdownLines } from "../lint/uat-verdict-gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const RADAR_START = "<!-- PM-AUTO-RADAR:START -->";
export const RADAR_END = "<!-- PM-AUTO-RADAR:END -->";

/** 版本列车 Spec 容量目标水位（DEVELOPMENT「版本列车 Spec 容量」；只黄灯、不阻断）。 */
export const TRAIN_SPEC_CAPACITY = 5;
export const GLOBAL_S4_WIP_LIMIT = 4;
// 2027-01-01 委托人批准：非核心且预估 ≤1 人周的轻量项（须在「优先级」列同时写明两个标记）不计入列车 Spec 容量与全局 S4 并行。
export const LIGHTWEIGHT_MARKER = "轻量≤1人周";
export const NON_CORE_MARKER = "不入既有核心分母";
export function isLightweightItem(entry) {
  const priority = String(entry?.priority ?? "");
  return priority.includes(LIGHTWEIGHT_MARKER) && priority.includes(NON_CORE_MARKER);
}

const MUTABLE_SCOPE_PROSE_PATTERNS = [
  { re: /\bS[0-5](?:\.[a-z0-9]+)?\s*[｜|]/i, label: "阶段码散文（如 S1｜／S4｜）" },
  { re: /\bv\d+\.\d+(?:\.\d+)?-draft\b/i, label: "Spec 草案版本号（如 v0.2-draft）" },
  { re: /\bUAT\s*\**\s*(?:PASS|FAIL|NOT\s+RUN|BLOCKED|NOT\s+PASS)\b/i, label: "UAT 判定句（如 UAT PASS／NOT RUN）" },
];

function stripCodeAndBold(value) {
  return (value ?? "").replace(/[`*]/g, "").trim();
}

function extractReqIds(text) {
  const out = [];
  const seen = new Set();
  for (const m of (text ?? "").matchAll(/\b(REQ-(?:030-)?\d{3,4})\b/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  // Expand shorthand like `REQ-0158／0131／0154` -> REQ-0158, REQ-0131, REQ-0154
  for (const m of (text ?? "").matchAll(/\bREQ-(\d{4})((?:[／/]\d{4})+)/g)) {
    for (const part of m[2].split(/[／/]/).filter(Boolean)) {
      const id = `REQ-${part}`;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

function parseMarkdownSectionTable(text, headingRe) {
  const lines = markdownLines(text);
  const start = lines.findIndex((line) => headingRe.test(line));
  if (start < 0) return { headers: [], rows: [] };
  const startLevel = (lines[start].match(/^#+/) ?? ["##"])[0].length;
  const end = lines.findIndex((line, idx) => {
    if (idx <= start || !line.startsWith("#")) return false;
    const lvl = (line.match(/^#+/) ?? ["##"])[0].length;
    return lvl <= startLevel;
  });
  const slice = lines.slice(start + 1, end < 0 ? undefined : end);
  const tableStart = slice.findIndex((line, idx) => {
    if (!line.startsWith("|")) return false;
    const sep = markdownCells(slice[idx + 1] ?? "");
    return sep.length > 0 && sep.every((cell) => /^:?-{3,}:?$/.test(cell));
  });
  if (tableStart < 0) return { headers: [], rows: [] };
  const headers = markdownCells(slice[tableStart]);
  const rows = [];
  for (const line of slice.slice(tableStart + 2)) {
    if (!line.startsWith("|")) break;
    const cells = markdownCells(line);
    if (cells.length === headers.length) rows.push(cells);
  }
  return { headers, rows };
}

function parseHeaderMetadata(specText) {
  const rawLines = markdownLines(specText).slice(0, 60);
  const firstSectionAt = rawLines.findIndex((line, idx) => idx > 0 && /^#{2,}\s+/.test(line));
  const lines = firstSectionAt > 0 ? rawLines.slice(0, firstSectionAt) : rawLines;
  const map = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.startsWith("|")) continue;
    const cells = markdownCells(line);
    if (cells.length < 2) continue;
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    const key = stripCodeAndBold(cells[0]);
    if (!key || key === "元数据" || key === "字段" || map.has(key)) continue;
    map.set(key, cells[1].trim());
  }
  const rawStage = map.get("阶段") ?? "";
  const stage = rawStage.replace(/[\s*]/g, "");
  const status = map.get("状态") ?? "";
  const versionRaw = map.get("版本") ?? map.get("文档类型 / 版本") ?? map.get("版本 / 日期") ?? "";
  const versionMatch = stripCodeAndBold(versionRaw).match(/\bv\d+(?:\.\d+)*(?:-[a-z0-9.]+)?\b/i);
  const specVersion = versionMatch ? versionMatch[0] : stripCodeAndBold(versionRaw);
  const targetVerRaw = map.get("日期 / 目标版本") ?? map.get("目标版本") ?? "";
  return {
    stage,
    status,
    specVersion,
    targetVerRaw,
    deferredValidation: /(?:验证|实跑|浏览器|Docker)[^。；]*后置|后置[^。；]*(?:验证|实跑)/.test(status),
  };
}

/** 同一套件的多个分组行取最差判定：FAIL/NOT PASS > BLOCKED > SEED_ONLY > NOT RUN > PASS 类。 */
const VERDICT_SEVERITY = Object.freeze({
  "NOT PASS": 6,
  FAIL: 5,
  BLOCKED: 4,
  SEED_ONLY: 3,
  "NOT RUN": 2,
  UNKNOWN: 1,
  "PASS WITH FINDINGS": 0,
  "PASS WITH GAP": 0,
  PASS: 0
});

function parseUatIndexFull(indexText) {
  const byReq = new Map();
  const bySuite = new Map();
  for (const line of markdownLines(indexText)) {
    if (!/^ {0,3}\|/.test(line)) continue;
    const cells = markdownCells(line);
    if (cells.length < 6) continue;
    const [rawId, ledger, , mustEnv, runs, result] = cells;
    const suiteId = stripCodeAndBold(rawId);
    if (!/^UAT-SUITE-[A-Z0-9-]+$/.test(suiteId)) continue;
    const verdict = classifyVerdict(result) ?? "UNKNOWN";
    const combined = `${mustEnv} ${result}`;
    let tier = "unspecified";
    if (/target-10k/i.test(combined)) tier = "target-10k";
    else if (/target-3m/i.test(combined)) tier = "target-3m";
    else if (/规模档|\bscale\b/i.test(combined)) tier = "scale";
    else if (/\blean\b/i.test(combined)) tier = "lean";
    const isOrchestrationOnly = /总册\s*MVP|编排／preflight|总册绿\s*≠\s*消费者/.test(combined);
    const info = {
      suiteId,
      verdict,
      tier,
      isOrchestrationOnly,
      hasRuns: runs.trim() !== "—" && runs.trim() !== "尚无" && runs.trim() !== "",
      summary: stripCodeAndBold(result).slice(0, 110),
    };
    // 同一套件可在 INDEX 中按分组重复出现（如「默认使用业务上下文」子组）。
    // 套件级判定保留首次出现的主行，避免子组的 NOT RUN 覆盖原组已通过的判定。
    if (!bySuite.has(suiteId)) bySuite.set(suiteId, info);
    const ownerLedger = ledger.replace(/（(?:题组来源|来源|依赖|参见)[^）]*）|\((?:题组来源|来源|依赖|参见)[^)]*\)/g, "");
    for (const reqId of extractReqIds(ownerLedger)) {
      if (!byReq.has(reqId)) byReq.set(reqId, []);
      const rows = byReq.get(reqId);
      const existing = rows.find((row) => row.suiteId === info.suiteId);
      if (existing) {
        // 同一套件的分组行（如「默认使用业务上下文」子组）取最差判定，避免子组 NOT RUN 被主行 PASS 覆盖。
        if ((VERDICT_SEVERITY[info.verdict] ?? 1) > (VERDICT_SEVERITY[existing.verdict] ?? 1)) {
          Object.assign(existing, info);
        }
      } else {
        rows.push(info);
      }
    }
  }
  return { byReq, bySuite };
}

function parseDatabaseMatrix(matrixText) {
  const map = new Map();
  const mainTable = parseMarkdownSectionTable(matrixText, /^## 3\.\s*数据库类型支持矩阵/);
  for (const row of mainTable.rows) {
    const [dbName, driver, , , rawStatus, evidence] = row;
    const key = stripCodeAndBold(dbName).replace(/（.*）|\(.*\)/g, "").trim().toLowerCase();
    map.set(key, {
      dbName: stripCodeAndBold(dbName),
      driver: stripCodeAndBold(driver),
      status: stripCodeAndBold(rawStatus),
      uiExposed: true,
      evidence: evidence.trim(),
    });
  }
  const candidateTable = parseMarkdownSectionTable(matrixText, /^### 3\.1\s*KTX 已具备但 Lucy 未开放/);
  for (const row of candidateTable.rows) {
    const [dbName, , uiState, judgement] = row;
    const key = stripCodeAndBold(dbName).replace(/（.*）|\(.*\)/g, "").trim().toLowerCase();
    const statusMatch = judgement.match(/`(verified|gated|experimental|planned|roadmap|unsupported)`/);
    map.set(key, {
      dbName: stripCodeAndBold(dbName),
      driver: key,
      status: statusMatch ? statusMatch[1] : "unopened",
      uiExposed: !/未开放/.test(uiState),
      evidence: stripCodeAndBold(judgement),
    });
  }
  return map;
}

function parseHandbookSupportedDbs(markdownText) {
  if (!markdownText) return [];
  const sectionMatch = markdownText.match(/####\s+数据库类型与只读账号[\r\n]+([\s\S]*?)(?=\r?\n#{2,4}\s|$)/);
  if (!sectionMatch) return [];
  const out = [];
  for (const line of sectionMatch[1].split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cells = trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
    if (cells.length < 5 || cells[0] === "数据库" || cells[0].startsWith("---")) continue;
    out.push({
      label: cells[0].replaceAll("`", "").trim(),
      driver: cells[1].replaceAll("`", "").trim(),
      status: cells[3].replaceAll("`", "").trim(),
      note: cells[4].trim(),
    });
  }
  return out;
}

export function checkScopeHygiene(scopeText) {
  const issues = [];
  const blockerTable = parseMarkdownSectionTable(scopeText, /^## 本次发版阻断项/);
  if (blockerTable.rows.length === 0) {
    issues.push("发版范围单缺少「## 本次发版阻断项」表格或表为空");
    return issues;
  }
  for (const row of blockerTable.rows) {
    const id = stripCodeAndBold(row[0]);
    const note = row[3] ?? "";
    for (const { re, label } of MUTABLE_SCOPE_PROSE_PATTERNS) {
      if (re.test(note)) {
        issues.push(`${id} 范围单阻断表含有易过期的手抄动态状态（${label}），请仅保留静态合同边界`);
      }
    }
  }
  return issues;
}

function parseBacklogEntries(text) {
  const lines = markdownLines(text);
  const rows = [];
  let cols = null;
  for (const line of lines) {
    if (line.startsWith("#")) {
      cols = null;
      continue;
    }
    if (!line.trimStart().startsWith("|")) continue;
    const cells = markdownCells(line);
    if (!cols) {
      const headers = cells.map((c) => stripCodeAndBold(c));
      if (headers[0] !== "稳定 ID") continue;
      cols = {
        title: headers.indexOf("标题"),
        priority: headers.indexOf("优先级"),
        stage: headers.findIndex((h) => /^(?:漏斗阶段|Spec 阶段|归档终态|跟进状态)$/.test(h)),
        targetVersion: headers.indexOf("目标版本"),
        links: headers.findIndex((h) => /^(?:关联文档|关联|关联记录)$/.test(h)),
      };
      continue;
    }
    if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) continue;
    const id = stripCodeAndBold(cells[0]);
    if (!/^(?:REQ-\d{4,}|REQ-030-\d{3}(?:[／/]\d{3})?|REQ-(?:TE|CAL)-\d{3})$/.test(id)) continue;
    rows.push({
      id,
      title: cols.title >= 0 ? (cells[cols.title] ?? "").trim() : id,
      priority: cols.priority >= 0 ? (cells[cols.priority] ?? "").trim() : "",
      stage: cols.stage >= 0 ? (cells[cols.stage] ?? "").trim() : "",
      targetVersion: cols.targetVersion >= 0 ? (cells[cols.targetVersion] ?? "").trim() : "—",
      links: cols.links >= 0 ? (cells[cols.links] ?? "").trim() : "",
    });
  }
  return rows;
}

function isUatPassingVerdict(u) {
  return u?.verdict === "PASS" || u?.verdict === "PASS WITH GAP" || u?.verdict === "PASS WITH FINDINGS";
}

function deriveEffectiveStage(stage, suites) {
  if (stage !== "S4" && stage !== "S4.1" && stage !== "S4.2") return stage;
  if (!suites || suites.length === 0) {
    return stage === "S4.2" ? "S4.2" : "S4.1";
  }
  const hasRedVerdict = suites.some((u) => u.verdict === "FAIL" || u.verdict === "NOT PASS");
  return hasRedVerdict ? "S4.2" : "S4.1";
}

function formatStageLabel(stage, effectiveStage) {
  return effectiveStage && effectiveStage !== stage ? `${stage}→${effectiveStage}` : stage;
}

function suggestNextPatchVersion(version) {
  const m = String(version ?? "").match(/^v(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return `${version}.x`;
  return `v${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

function isS4FamilyStage(code) {
  return code === "S4" || code === "S4.1" || code === "S4.2";
}

export function analyzeRelease({
  version,
  scopeText,
  releaseJsonText,
  backlogTexts,
  indexText,
  matrixText = "",
  helpHandbookText = "",
  closedVersions = [],
  scopeVersions = [],
  readSpec,
}) {
  const demand = new Map();
  const duplicateDemandIds = [];
  for (const invText of backlogTexts) {
    for (const r of parseBacklogEntries(invText)) {
      if (demand.has(r.id)) duplicateDemandIds.push(`${r.id} 在常青需求池重复登记`);
      demand.set(r.id, r);
    }
  }
  const { byReq: uatByReq, bySuite: uatBySuite } = parseUatIndexFull(indexText);
  const dbMatrix = matrixText ? parseDatabaseMatrix(matrixText) : new Map();
  const handbookDbs = parseHandbookSupportedDbs(helpHandbookText);

  let releaseMeta = { commit: "UNKNOWN" };
  if (releaseJsonText) {
    try {
      releaseMeta = JSON.parse(releaseJsonText);
    } catch {
      releaseMeta = { commit: "INVALID_JSON" };
    }
  }

  const blockerTable = parseMarkdownSectionTable(scopeText, /^## 本次发版阻断项/);
  const connectorTable = parseMarkdownSectionTable(scopeText, /^## 连接闸目标矩阵/);
  const nonCoreSectionMatch = scopeText.match(/### 同列车非核心跟踪[\s\S]*?(?=\n## |\s*$)/);
  const nonCoreTrackedIds = new Set(extractReqIds(nonCoreSectionMatch ? nonCoreSectionMatch[0] : ""));

  const hygieneIssues = checkScopeHygiene(scopeText);
  const scopeAlignmentIssues = [...duplicateDemandIds, ...hygieneIssues];

  const blockers = [];
  const blockerIdSet = new Set();
  const journeyFaces = [];

  for (const row of blockerTable.rows) {
    const id = stripCodeAndBold(row[0]);
    const waveGate = stripCodeAndBold(row[1]);
    const category = stripCodeAndBold(row[2]);
    const boundary = row[3]?.trim() ?? "";
    blockerIdSet.add(id);

    const backlogEntry = demand.get(id) ?? null;
    const targetVersion = stripCodeAndBold(backlogEntry?.targetVersion ?? "");
    if (!backlogEntry) {
      scopeAlignmentIssues.push(`${id} 在范围单阻断表中列出，但未在常青需求池登记`);
    } else if (targetVersion !== version) {
      // 已关闭列车的阻断表是开列快照：离车条目须在备注写明去向，视为历史记录而非台账失配。
      const closedWithDisposition = closedVersions.includes(version) && /去向/.test(boundary);
      if (!closedWithDisposition) {
        scopeAlignmentIssues.push(`${id} 在范围单列出，但常青需求池目标版本为 "${targetVersion || "—"} " ≠ ${version}`);
      }
    }

    const specRels = backlogEntry ? inventoryPrimarySpecRels(backlogEntry.links) : [];
    const primarySpecRel = specRels[0] ?? null;
    const isUmbrella = !primarySpecRel && /总册/.test(category);
    const specRaw = primarySpecRel ? readSpec(primarySpecRel) : null;
    const specMeta = specRaw ? parseHeaderMetadata(specRaw) : null;
    const stage = specMeta?.stage || (backlogEntry ? inventoryStagePrefix(backlogEntry.stage) : "MISSING");
    const specVersion = specMeta?.specVersion || (isUmbrella ? "伞形总册，由子 Spec 承载" : (primarySpecRel ? "unknown" : "无独立 Spec"));
    const deferredValidation = Boolean(specMeta?.deferredValidation);
    const specTargetsGatedOnly = Boolean(
      specRaw && /标定为\s*`?gated`?|同步状态为\s*`?gated`?/.test(specRaw) && !/晋级\s*`?verified`?/.test(specRaw)
    );

    if (specRaw && /三面映射/.test(specRaw)) {
      const faceTable = parseMarkdownSectionTable(specRaw, /^###\s+.*三面映射/);
      for (const fRow of faceTable.rows) {
        const faceName = stripCodeAndBold(fRow[0]);
        const reqIds = extractReqIds(fRow[2]);
        for (const rId of reqIds) {
          const rEntry = demand.get(rId);
          const rSpecRel = rEntry ? inventoryPrimarySpecRels(rEntry.links)[0] : null;
          const rSpecRaw = rSpecRel ? readSpec(rSpecRel) : null;
          const rStage = rSpecRaw
            ? parseHeaderMetadata(rSpecRaw).stage
            : (rEntry ? inventoryStagePrefix(rEntry.stage) : "—");
          const rSuites = uatByReq.get(rId) ?? [];
          const rEffectiveStage = deriveEffectiveStage(rStage, rSuites);
          journeyFaces.push({
            face: faceName,
            id: rId,
            title: rEntry?.title ?? rId,
            targetVersion: stripCodeAndBold(rEntry?.targetVersion ?? "—"),
            stage: rStage,
            effectiveStage: rEffectiveStage,
            suites: rSuites,
          });
        }
      }
    }

    const suites = uatByReq.get(id) ?? [];
    const primaryUat =
      suites.find((u) => u.verdict === "FAIL" || u.verdict === "NOT PASS" || u.verdict === "BLOCKED") ??
      suites.find((u) => u.verdict !== "PASS") ??
      suites[0] ??
      null;
    const uatVerdict = primaryUat ? primaryUat.verdict : "not_registered";

    const isFuncClosed = stage === "S5" || stage === "S5.func";
    const allSuitesGreen = suites.length > 0 && suites.every((u) => u.verdict === "PASS" && !u.isOrchestrationOnly);
    const allSuitesPassAny = suites.length > 0 && suites.every((u) => u.verdict === "PASS");
    const uatCoreGreen = allSuitesGreen;
    const effectiveStage = deriveEffectiveStage(stage, suites);

    let health = "RED";
    if (isFuncClosed && uatCoreGreen && !deferredValidation && !specTargetsGatedOnly) {
      health = "GREEN";
    } else if (allSuitesPassAny && (stage === "S4" || stage === "S4.1" || stage === "S4.2" || isFuncClosed)) {
      health = "YELLOW";
    }

    blockers.push({
      id,
      waveGate,
      category,
      boundary,
      primarySpecRel,
      isUmbrella,
      stage,
      effectiveStage,
      specVersion,
      deferredValidation,
      specTargetsGatedOnly,
      uatSuiteId: primaryUat?.suiteId ?? (isUmbrella ? "由子项承载" : "not_registered"),
      uatVerdict: isUmbrella && !primaryUat ? "n/a" : uatVerdict,
      uatTier: primaryUat?.tier ?? "—",
      uatOrchestrationOnly: Boolean(primaryUat?.isOrchestrationOnly),
      health,
    });
  }

  // While the release scope is frozen, the active backlog can record non-core
  // corrections. Never derive approval from an arbitrary mention or change a blocker.
  const corrections = parseMarkdownSectionTable(backlogTexts[0] ?? "", /^### 非核心范围勘误\s*$/);
  const corrected = new Set();
  for (const row of corrections.rows) {
    const [train, id, action, target, reason] = row.map(stripCodeAndBold);
    if (train !== version) continue;
    const current = stripCodeAndBold(demand.get(id)?.targetVersion);
    const add = action === "补列" && target === version && !nonCoreTrackedIds.has(id);
    const defer = action === "顺延" && target !== version && nonCoreTrackedIds.has(id);
    if (!reason || !target || current !== target || blockerIdSet.has(id) || corrected.has(id) || !(add || defer)) {
      scopeAlignmentIssues.push(`${id} 非核心范围勘误与 ${version} 范围单或需求池不一致`);
      continue;
    }
    corrected.add(id);
    if (add) nonCoreTrackedIds.add(id);
    else nonCoreTrackedIds.delete(id);
  }

  for (const [id, entry] of demand.entries()) {
    const tv = stripCodeAndBold(entry.targetVersion);
    if (tv === version && !blockerIdSet.has(id) && !nonCoreTrackedIds.has(id)) {
      scopeAlignmentIssues.push(`${id} 在常青需求池目标版本为 ${version}，但未纳入 ${version}-scope.md（阻断表或同列车非核心跟踪）`);
    }
  }

  const connectors = [];
  for (const row of connectorTable.rows) {
    const engine = stripCodeAndBold(row[0]);
    const ownerId = stripCodeAndBold(row[1]);
    const targetStatus = stripCodeAndBold(row[2]);
    const requirement = row[3]?.trim() ?? "";
    const lookupKey = engine.toLowerCase();
    const matrixRow = dbMatrix.get(lookupKey) ?? {
      dbName: engine,
      status: "unregistered",
      uiExposed: false,
      evidence: "未在 database-support-matrix.md 登记",
    };
    const ownerBlocker = blockers.find((b) => b.id === ownerId) ?? null;
    const hasDedicatedSpec = Boolean(ownerBlocker?.primarySpecRel);
    const uatVerdict = ownerBlocker?.uatVerdict ?? "not_registered";
    const prematureVerified =
      matrixRow.status === "verified" && uatVerdict !== "PASS";
    const ready =
      matrixRow.status === targetStatus &&
      hasDedicatedSpec &&
      !ownerBlocker?.specTargetsGatedOnly &&
      uatVerdict === "PASS";

    connectors.push({
      engine,
      ownerId,
      targetStatus,
      requirement,
      matrixStatus: matrixRow.status,
      uiExposed: matrixRow.uiExposed,
      hasDedicatedSpec,
      ownerStage: ownerBlocker ? formatStageLabel(ownerBlocker.stage, ownerBlocker.effectiveStage) : "—",
      ownerSpecTargetsGatedOnly: Boolean(ownerBlocker?.specTargetsGatedOnly),
      uatVerdict,
      prematureVerified,
      ready,
    });
  }

  const handbookConflicts = [];
  for (const g of handbookDbs) {
    const key = g.label.replace(/（.*）|\(.*\)/g, "").trim().toLowerCase();
    const m = dbMatrix.get(key);
    if (m && m.status !== g.status) {
      handbookConflicts.push({
        engine: g.label,
        driver: g.driver,
        matrixStatus: m.status,
        note: g.note,
      });
    }
  }

  // Synthesize live prioritized Gaps
  const gaps = [];
  for (const issue of scopeAlignmentIssues) {
    gaps.push({ severity: "RED", code: "GAP-LEDGER", item: version, detail: issue });
  }

  for (const b of blockers) {
    if (b.isUmbrella) continue;
    const bStageLabel = formatStageLabel(b.stage, b.effectiveStage);
    if (!b.primarySpecRel) {
      gaps.push({
        severity: "RED",
        code: "GAP-SPEC-MISSING",
        item: b.id,
        detail: `${b.waveGate}（${b.category}）现处 ${bStageLabel}，尚无独立功能 Spec，待拆分／起草并终稿确权`,
      });
      continue;
    }
    if (b.specTargetsGatedOnly) {
      gaps.push({
        severity: "RED",
        code: "GAP-SPEC-MISMATCH",
        item: b.id,
        detail: `${b.waveGate} Spec（${b.specVersion}，${bStageLabel}）出口目标仍写为 \`gated\`，未升版对齐 \`verified\` 及库内发现／读结构闭环`,
      });
    }
    if (b.uatVerdict === "FAIL" || b.uatVerdict === "BLOCKED" || b.uatVerdict === "NOT PASS") {
      gaps.push({
        severity: "RED",
        code: "GAP-UAT-RED",
        item: b.id,
        detail: `${b.waveGate} 开发台 ${bStageLabel}${b.deferredValidation ? "（WebUI/Docker/统一验证后置）" : ""}，测试台 \`${b.uatSuiteId}\` 现行判定 **${b.uatVerdict}**`,
      });
    } else if (b.uatVerdict === "NOT RUN" || b.uatVerdict === "not_registered") {
      gaps.push({
        severity: "RED",
        code: "GAP-UAT-UNRUN",
        item: b.id,
        detail: `${b.waveGate} 开发台 ${bStageLabel}（${b.specVersion}），测试台 \`${b.uatSuiteId}\` 现为 **${b.uatVerdict}**（缺实机／前台浏览器验收证据）`,
      });
    } else if (b.uatVerdict === "PASS" && b.uatOrchestrationOnly) {
      gaps.push({
        severity: "YELLOW",
        code: "GAP-UX-ORCHESTRATION",
        item: b.id,
        detail: `${b.waveGate} 总册编排 preflight 已 PASS（开发台 ${bStageLabel}），但不代表消费者页面在 B 档浏览器 PASS`,
      });
    } else if (b.uatVerdict === "PASS" && b.stage !== "S5" && b.stage !== "S5.func") {
      gaps.push({
        severity: "YELLOW",
        code: "GAP-S4-CLOSURE",
        item: b.id,
        detail: `${b.waveGate} 测试台 \`${b.uatSuiteId}\` 已 PASS，开发台仍处 ${bStageLabel}（待收口记录升 S5）`,
      });
    }
    if (/上限\s*2k[–-]5k/.test(b.boundary)) {
      gaps.push({
        severity: "RED",
        code: "GAP-SCALE-CEILING",
        item: b.id,
        detail: `${b.waveGate} 现行 Spec 合同上限仅 2,000–5,000 表，未覆盖 B 档硬水位 ≥8,000 启用表写韧性与后台有界复验`,
      });
    }
  }

  for (const c of connectors) {
    if (!c.hasDedicatedSpec) {
      gaps.push({
        severity: "RED",
        code: "GAP-CONN-NOSPEC",
        item: `${c.engine} (${c.ownerId})`,
        detail: `目标连接 \`${c.engine}\` 矩阵现为 \`${c.matrixStatus}\`，尚未拆出独立 0.40 功能 Spec 与 Docker 实机／浏览器 UAT`,
      });
    } else if (c.prematureVerified) {
      gaps.push({
        severity: "YELLOW",
        code: "GAP-CONN-PREMATURE",
        item: `${c.engine} (${c.ownerId})`,
        detail: `支持矩阵已标 \`verified\`，但对应 \`${c.ownerId}\` 测试台现行判定为 **${c.uatVerdict}**，连接闸要求严格 \`PASS\``,
      });
    }
  }

  if (handbookConflicts.length > 0) {
    const names = handbookConflicts.map((x) => `${x.engine}(矩阵=${x.matrixStatus})`).join("、");
    gaps.push({
      severity: "RED",
      code: "GAP-DOC-OVERPROMISE",
      item: "SYSTEM_HANDBOOK.md",
      detail: `对外系统手册「数据库类型与只读账号」与支持矩阵不一致：${names}（违反连接闸不通过红线）`,
    });
  }

  if (journeyFaces.length > 0) {
    const nonBTier = journeyFaces.filter(
      (j) => !j.suites.some((s) => s.verdict === "PASS" && s.tier === "target-10k")
    );
    const failingNow = journeyFaces.filter((j) =>
      j.suites.some((s) => s.verdict === "FAIL" || s.verdict === "BLOCKED")
    );
    if (nonBTier.length > 0) {
      gaps.push({
        severity: "RED",
        code: "GAP-UX-BTIER",
        item: "波次 3 消费者旅程",
        detail: `三面 ${nonBTier.length}/${journeyFaces.length} 个代表锚点尚未在 \`target-10k\`（B 档）完成真实前台浏览器复验${
          failingNow.length > 0
            ? `；且现行规模档已有红/黄灯：${failingNow.map((f) => `${f.id}(${f.suites[0]?.verdict})`).join("、")}`
            : ""
        }`,
      });
    }
  }

  if (releaseMeta.commit === "PENDING") {
    gaps.push({
      severity: "YELLOW",
      code: "GAP-REL-LOCK",
      item: `${version}.json`,
      detail: `发版锁仓 \`commit=PENDING\`，Release Gate（原 \`S5.rel\`）发布取证未开（核心分母收口前保持待定）`,
    });
  }

  // Strictly ordered full-backlog funnel counts (S0 -> S1 -> S2 -> S3 -> S4.1 -> S4.2 -> S5) + evidence audit
  const funnel = {
    S0: 0,
    S1: 0,
    S2: 0,
    S3: 0,
    "S4.1": 0,
    "S4.2": 0,
    S5: 0,
    S5UatPass: 0,
    S5UatPassed: 0,
    S5EngOrNoSuite: 0,
    S5EvidenceGap: 0,
    releaseGate: 0,
  };
  const s5EvidenceGaps = [];
  const stagnantNoTrain = [];
  const stagnantClosedTrain = [];
  const stagnantDangling = [];
  for (const [id, entry] of demand.entries()) {
    const rawCode = inventoryStagePrefix(entry.stage) ?? "";
    const specRels = inventoryPrimarySpecRels(entry.links);
    const specRaw = specRels[0] ? readSpec(specRels[0]) : null;
    const code = (specRaw ? parseHeaderMetadata(specRaw).stage : rawCode) || rawCode;
    if (/^S5\.(?:defer|wont|superseded)$/.test(code)) continue;
    const suites = uatByReq.get(id) ?? [];
    if (code === "S3" || code === "S4" || code === "S4.1" || code === "S4.2") {
      const tv = stripCodeAndBold(entry.targetVersion ?? "");
      if (!tv || tv === "—") stagnantNoTrain.push(id);
      else if (closedVersions.includes(tv)) stagnantClosedTrain.push(`${id}（${tv}）`);
      else if (!scopeVersions.includes(tv)) stagnantDangling.push(`${id}（${tv}）`);
    }
    if (code === "S0") funnel.S0 += 1;
    else if (code === "S1") funnel.S1 += 1;
    else if (code === "S2") funnel.S2 += 1;
    else if (code === "S3") funnel.S3 += 1;
    else if (code === "S4" || code === "S4.1" || code === "S4.2") {
      const eff = deriveEffectiveStage(code, suites);
      funnel[eff] += 1;
    } else if (code === "S5" || code === "S5.func") {
      funnel.S5 += 1;
      if (suites.length === 0) {
        funnel.S5EngOrNoSuite += 1;
      } else if (suites.every((u) => isUatPassingVerdict(u))) {
        funnel.S5UatPassed += 1;
        if (suites.every((u) => u.verdict === "PASS")) funnel.S5UatPass += 1;
      } else {
        funnel.S5EvidenceGap += 1;
        s5EvidenceGaps.push({
          id,
          suites: suites.map((u) => `${u.suiteId}=${u.verdict}`),
        });
      }
    } else if (code === "S5.rel") funnel.releaseGate += 1;
  }
  const stagnantTotal = stagnantNoTrain.length + stagnantClosedTrain.length + stagnantDangling.length;
  if (stagnantTotal > 0) {
    const parts = [];
    if (stagnantNoTrain.length > 0) parts.push(`目标版本为空：${stagnantNoTrain.map((x) => `\`${x}\``).join("、")}`);
    if (stagnantClosedTrain.length > 0) parts.push(`目标版本指向已发版列车：${stagnantClosedTrain.map((x) => `\`${x}\``).join("、")}`);
    if (stagnantDangling.length > 0) parts.push(`目标列车未立范围单（去向悬空）：${stagnantDangling.map((x) => `\`${x}\``).join("、")}`);
    gaps.push({
      severity: "YELLOW",
      code: "GAP-STAGNANT",
      item: `S3／S4.x 无去向（${stagnantTotal} 条）`,
      detail: `${parts.join("；")}。须裁定去向：推进（绑定未发版列车）、延期、不做或被取代；「暂缓开发」不算去向`,
    });
  }

  // 前序列车遗留项统一收口：范围单「统一收口清单」逐条须有判定（PASS 记 S5／终态码／改挂其它列车），否则黄灯。
  const closeoutLine = scopeText.split("\n").find((l) => l.includes("统一收口清单"));
  const closeoutIds = closeoutLine ? extractReqIds(closeoutLine) : [];
  const legacyPending = [];
  for (const id of closeoutIds) {
    const entry = demand.get(id);
    if (!entry) {
      legacyPending.push({ id, reason: "未在常青池登记" });
      continue;
    }
    const specRels = inventoryPrimarySpecRels(entry.links);
    const specRaw = specRels[0] ? readSpec(specRels[0]) : null;
    const poolStage = inventoryStagePrefix(entry.stage) ?? "";
    const code = (specRaw ? parseHeaderMetadata(specRaw).stage : poolStage) || poolStage;
    const suites = uatByReq.get(id) ?? [];
    const tv = stripCodeAndBold(entry.targetVersion ?? "");
    if (/^S5\.(?:defer|wont|superseded)$/.test(code)) continue;
    if (code === "S5" || code === "S5.func") {
      if (suites.every((u) => isUatPassingVerdict(u))) continue;
      legacyPending.push({ id, reason: `S5 证据缺口：${suites.map((u) => u.verdict).join("／")}` });
      continue;
    }
    if (/^v\d+\.\d+\.\d+$/.test(tv) && tv !== version && !closedVersions.includes(tv)) continue;
    const verdicts = suites.length ? suites.map((u) => u.verdict).join("／") : "无套件";
    legacyPending.push({ id, reason: `${deriveEffectiveStage(code, suites)}／${verdicts}` });
  }
  const legacyCloseout = {
    total: closeoutIds.length,
    judged: closeoutIds.length - legacyPending.length,
    pending: legacyPending,
  };
  if (legacyPending.length > 0) {
    gaps.push({
      severity: "YELLOW",
      code: "GAP-LEGACY-CLOSEOUT",
      item: `前序列车遗留收口（${legacyPending.length}/${closeoutIds.length} 条未判定）`,
      detail: `锁仓前须逐条判定（复测 PASS 记 S5；否则写明去向：降回 S4.x／S5.defer／S5.wont／改挂其它列车），不得无记录滑入下一列车。未判定：${legacyPending
        .map((p) => `\`${p.id}\`（${p.reason}）`)
        .join("、")}`,
    });
  }

  // 版本列车 Spec 容量（只黄灯；按稳定 ID 计 1；独立 Spec＝inventoryPrimarySpecRels 非空）
  const trainSpecIds = [];
  const globalS4WipIds = [];
  const lightweightExemptIds = [];
  for (const [id, entry] of demand.entries()) {
    const specRels = inventoryPrimarySpecRels(entry.links);
    if (specRels.length === 0) continue;
    if (isLightweightItem(entry)) {
      lightweightExemptIds.push(id);
      continue;
    }
    const tv = stripCodeAndBold(entry.targetVersion ?? "");
    if (tv === version) trainSpecIds.push(id);
    const rawCode = inventoryStagePrefix(entry.stage) ?? "";
    const specRaw = readSpec(specRels[0]);
    const code = (specRaw ? parseHeaderMetadata(specRaw).stage : rawCode) || rawCode;
    if (isS4FamilyStage(code)) globalS4WipIds.push(id);
  }
  if (trainSpecIds.length > TRAIN_SPEC_CAPACITY) {
    const nextPatch = suggestNextPatchVersion(version);
    gaps.push({
      severity: "YELLOW",
      code: "GAP-TRAIN-CAPACITY",
      item: `${version} 列车 Spec 容量（${trainSpecIds.length}/${TRAIN_SPEC_CAPACITY}）`,
      detail: `目标版本 \`${version}\` 下有独立功能 Spec 的条目已 **${trainSpecIds.length}** 条（目标 ≤ ${TRAIN_SPEC_CAPACITY}）。建议收口或解绑后再开 \`${nextPatch}\` 续航；只警报、不阻断。超额 ID：${trainSpecIds
        .map((x) => `\`${x}\``)
        .join("、")}`,
    });
  }
  if (globalS4WipIds.length > GLOBAL_S4_WIP_LIMIT) {
    gaps.push({
      severity: "YELLOW",
      code: "GAP-S4-WIP",
      item: `全局 S4.* 并行（${globalS4WipIds.length}/${GLOBAL_S4_WIP_LIMIT}）`,
      detail: `全仓处于 \`S4\`／\`S4.1\`／\`S4.2\` 且有独立 Spec 的条目已 **${globalS4WipIds.length}** 条（目标 ≤ ${GLOBAL_S4_WIP_LIMIT}；按稳定 ID 计 1）。建议优先收口再扩并行；只警报、不阻断。在途 ID：${globalS4WipIds
        .map((x) => `\`${x}\``)
        .join("、")}`,
    });
  }

  const activeFunnelTotal =
    funnel.S1 + funnel.S2 + funnel.S3 + funnel["S4.1"] + funnel["S4.2"] + funnel.S5;

  const redCount = gaps.filter((g) => g.severity === "RED").length;
  const yellowCount = gaps.filter((g) => g.severity === "YELLOW").length;
  const coreComplete = redCount === 0 && blockers.length > 0 && blockers.every((b) => b.health === "GREEN");

  return {
    version,
    releaseCommit: releaseMeta.commit ?? "UNKNOWN",
    coreComplete,
    scopeAlignmentIssues,
    blockers,
    connectors,
    journeyFaces,
    handbookConflicts,
    uatBySuiteCount: uatBySuite.size,
    gaps,
    s5EvidenceGaps,
    legacyCloseout,
    trainCapacity: {
      version,
      ids: trainSpecIds,
      limit: TRAIN_SPEC_CAPACITY,
      nextPatch: suggestNextPatchVersion(version),
    },
    s4Wip: {
      ids: globalS4WipIds,
      limit: GLOBAL_S4_WIP_LIMIT,
    },
    funnel: { ...funnel, activeTotal: activeFunnelTotal },
    counts: {
      blockersTotal: blockers.length,
      blockersS5: blockers.filter((b) => b.stage === "S5" || b.stage === "S5.func").length,
      blockersUatGreen: blockers.filter((b) => b.uatVerdict === "PASS" && !b.uatOrchestrationOnly).length,
      connectorsReady: connectors.filter((c) => c.ready).length,
      connectorsTotal: connectors.length,
      trainSpecSlots: trainSpecIds.length,
      trainSpecCapacity: TRAIN_SPEC_CAPACITY,
      globalS4Wip: globalS4WipIds.length,
      globalS4WipLimit: GLOBAL_S4_WIP_LIMIT,
      lightweightExempt: lightweightExemptIds.length,
      redGaps: redCount,
      yellowGaps: yellowCount,
    },
  };
}

function healthBadge(health) {
  if (health === "GREEN") return "`[x]` 绿";
  if (health === "YELLOW") return "`[~]` 黄";
  return "`[ ]` **红**";
}

export function renderRadarMarkdown(report) {
  const lines = [];
  const { counts } = report;

  const trainSlots = counts.trainSpecSlots ?? report.trainCapacity?.ids?.length ?? "—";
  const trainCap = counts.trainSpecCapacity ?? report.trainCapacity?.limit ?? TRAIN_SPEC_CAPACITY;
  const s4Wip = counts.globalS4Wip ?? report.s4Wip?.ids?.length ?? "—";
  const s4Limit = counts.globalS4WipLimit ?? report.s4Wip?.limit ?? GLOBAL_S4_WIP_LIMIT;
  lines.push(`> **实时聚合摘要（真源直读，零手工抄写）**：目标列车 \`${report.version}\` · 锁仓 \`commit=${report.releaseCommit}\` · 核心完成判定＝**${report.coreComplete ? "是" : "否"}** · 阻断项 \`S5\` 收口 **${counts.blockersS5}/${counts.blockersTotal}** · 阻断项核心 UAT 全绿 **${counts.blockersUatGreen}/${counts.blockersTotal}** · 连接闸就绪 **${counts.connectorsReady}/${counts.connectorsTotal}** · 列车 Spec 席位 **${trainSlots}/${trainCap}** · 全局 S4.* WIP **${s4Wip}/${s4Limit}**（只警报） · 活跃 Gap：**${counts.redGaps} 红 ／ ${counts.yellowGaps} 黄**。刷新命令：\`npm run pm:gaps:sync\`。`);
  if (report.funnel) {
    const f = report.funnel;
    const gapNote = f.S5EvidenceGap ? `／**证据缺口 ${f.S5EvidenceGap}**` : "";
    lines.push(`> **全仓漏斗严格有序分布（\`S0→S5\`，证据强绑定）**：\`S0\` 草稿占位 **${f.S0}**（不入分母）｜活跃分母 **${f.activeTotal}**（\`S1\` ${f.S1} → \`S2\` ${f.S2} → \`S3\` ${f.S3} → \`S4.1\` UAT进行中 ${f["S4.1"]} ↔ \`S4.2\` FAIL返工 ${f["S4.2"]} → \`S5\` 收口 **${f.S5}**［UAT有证 **${f.S5UatPassed ?? f.S5UatPass ?? 0}**／工程或无套件 ${f.S5EngOrNoSuite ?? 0}${gapNote}］）｜发版门禁 Release Gate **${f.releaseGate}**。`);
  }
  lines.push("");

  lines.push("### 1. 核心分母实时状态总表（波次 1–4 × 五道闸）");
  lines.push("");
  lines.push("| 稳定 ID | 波次／闸 | 类别 | 开发台（Spec 真源） | 测试台（INDEX 真源） | 判定 | 静态边界与后置说明 |");
  lines.push("|---|---|---|---|---|---|---|");
  for (const b of report.blockers) {
    const stageLabel = formatStageLabel(b.stage, b.effectiveStage);
    const devCell = `${stageLabel}（${b.specVersion}${b.deferredValidation ? "；验证后置" : ""}${b.specTargetsGatedOnly ? "；目标仍写 gated" : ""}）`;
    let uatCell = "`not_registered`";
    if (b.uatSuiteId === "由子项承载") uatCell = "由引擎子项承载";
    else if (b.uatSuiteId !== "not_registered") {
      uatCell = `\`${b.uatSuiteId}\` → **${b.uatVerdict}**${b.uatOrchestrationOnly ? "（仅编排）" : `（${b.uatTier}）`}`;
    }
    lines.push(`| \`${b.id}\` | ${b.waveGate} | ${b.category} | ${devCell} | ${uatCell} | ${healthBadge(b.health)} | ${b.boundary} |`);
  }
  lines.push("");

  if (report.connectors.length > 0) {
    lines.push(`### 2. 连接闸 ${report.connectors.length} 类目标引擎实时认证矩阵（对照 \`database-support-matrix.md\` & \`SYSTEM_HANDBOOK.md\`）`);
    lines.push("");
    lines.push("| 目标引擎 | 归属 ID | 矩阵现值 | 目标状态 | 独立 Spec／阶段 | 测试台现值 | 连接闸判定 |");
    lines.push("|---|---|---|---|---|---|---|");
    for (const c of report.connectors) {
      const specCell = c.hasDedicatedSpec
        ? `有（${c.ownerStage}${c.ownerSpecTargetsGatedOnly ? "，仍写 gated" : ""}）`
        : "**无（待拆子 Spec）**";
      let statusCell = "`[ ]` **红**";
      if (c.ready) statusCell = "`[x]` 绿";
      else if (c.prematureVerified) statusCell = "`[~]` 黄（矩阵已标，测试台未达严格 PASS）";
      lines.push(`| \`${c.engine}\` | \`${c.ownerId}\` | \`${c.matrixStatus}\` | \`${c.targetStatus}\` | ${specCell} | **${c.uatVerdict}** | ${statusCell} |`);
    }
    lines.push("");
  }

  if (report.journeyFaces.length > 0) {
    lines.push("### 3. 体验闸三面消费者旅程雷达（自动解析自 `REQ-0187` 映射表；非 `target-10k` 不算核心绿）");
    lines.push("");
    lines.push("| 面 | 代表 REQ | 池表目标版本 | 开发台阶段 | 测试台现行判定（档位） | 对 0.40 B 档核心 |");
    lines.push("|---|---|---|---|---|---|");
    for (const j of report.journeyFaces) {
      const s = j.suites[0];
      const uatDesc = s ? `\`${s.suiteId}\` **${s.verdict}**（${s.tier}）` : "`not_registered`";
      const bTierGreen = j.suites.some((suite) => suite.verdict === "PASS" && suite.tier === "target-10k");
      const coreVerdict = bTierGreen
        ? "`[x]` 绿"
        : (s && (s.verdict === "FAIL" || s.verdict === "BLOCKED")
            ? "`[ ]` **红（现行档已异常）**"
            : "`[ ]` 待 B 档复验");
      const jStageLabel = formatStageLabel(j.stage, j.effectiveStage);
      lines.push(`| ${j.face} | \`${j.id}\` ${j.title} | \`${j.targetVersion || "—"}\` | ${jStageLabel} | ${uatDesc} | ${coreVerdict} |`);
    }
    lines.push("");
  }

  lines.push("### 4. 实时 Gap 账本（随时调阅；红＝挡核心完成，黄＝治理／收口待闭）");
  lines.push("");
  if (report.gaps.length === 0) {
    lines.push("- **无活跃 Gap（全部核心判据已满足）。**");
  } else {
    lines.push("| 级别 | 类型码 | 关联对象 | Gap 事实依据 |");
    lines.push("|---|---|---|---|");
    for (const g of report.gaps) {
      const badge = g.severity === "RED" ? "**红**" : "**黄**";
      lines.push(`| ${badge} | \`${g.code}\` | \`${g.item}\` | ${g.detail} |`);
    }
  }

  return lines.join("\n");
}

export function syncChecklistText(checklistText, renderedBlock) {
  const startIdx = checklistText.indexOf(RADAR_START);
  const endIdx = checklistText.indexOf(RADAR_END);
  if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
    throw new Error(`目标 Checklist 缺少 ${RADAR_START} ... ${RADAR_END} 标记块`);
  }
  const replacement = `${RADAR_START}\n${renderedBlock}\n${RADAR_END}`;
  return checklistText.slice(0, startIdx) + replacement + checklistText.slice(endIdx + RADAR_END.length);
}

function defaultChecklistRelPath(rootDir, version) {
  const releaseCandidate = `docs/releases/${version}-checklist.md`;
  if (existsSync(path.join(rootDir, releaseCandidate))) return releaseCandidate;
  if (version === "v0.40.0") return "docs/roadmap/lucy-20261204-lucy-0-40-roadmap-progress-checklist.md";
  const slugVer = version.replace(/^v/, "").replace(/\.0$/, "").replace(/\./g, "-");
  for (const dirRel of ["docs/roadmap", "docs/plans"]) {
    const absDir = path.join(rootDir, dirRel);
    if (!existsSync(absDir)) continue;
    const match = readdirSync(absDir).find((f) => f.includes(slugVer) && /roadmap-progress-checklist(?:-plan)?\.md$/.test(f));
    if (match) return path.posix.join(dirRel, match);
  }
  return releaseCandidate;
}

function parseCliArgs(argv) {
  const opts = { version: null, checklist: null, sync: false, check: false, strictSync: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version" && argv[i + 1]) {
      opts.version = argv[++i];
    } else if (arg.startsWith("--version=")) {
      opts.version = arg.slice("--version=".length);
    } else if (arg === "--checklist" && argv[i + 1]) {
      opts.checklist = argv[++i];
    } else if (arg.startsWith("--checklist=")) {
      opts.checklist = arg.slice("--checklist=".length);
    } else if (arg === "--sync") {
      opts.sync = true;
    } else if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--strict-sync") {
      opts.strictSync = true;
    } else if (arg === "--json") {
      opts.json = true;
    }
  }
  return opts;
}

/** Versions that have a release scope file `docs/releases/<version>-scope.md`. */
function readScopeVersions(releasesDir) {
  if (!existsSync(releasesDir)) return [];
  return readdirSync(releasesDir)
    .filter((name) => /^v\d+\.\d+\.\d+-scope\.md$/.test(name))
    .map((name) => name.replace(/-scope\.md$/, ""));
}

/** Versions whose `docs/releases/v*.json` has a locked commit (train closed / tagged). */
function readClosedVersions(releasesDir) {
  if (!existsSync(releasesDir)) return [];
  const out = [];
  for (const name of readdirSync(releasesDir)) {
    if (!/^v\d+\.\d+\.\d+\.json$/.test(name)) continue;
    try {
      const meta = JSON.parse(readFileSync(path.join(releasesDir, name), "utf8"));
      const commit = String(meta.commit ?? "");
      if (commit && !/^(PENDING|UNKNOWN|INVALID_JSON)$/.test(commit)) out.push(name.replace(/\.json$/, ""));
    } catch {
      // ignore unreadable ledgers
    }
  }
  return out;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const rawVer = opts.version ?? `v${readFileSync(path.join(ROOT, "VERSION"), "utf8").trim()}`;
  const version = rawVer.startsWith("v") ? rawVer : `v${rawVer}`;

  const readOpt = (rel) => {
    const full = path.join(ROOT, rel);
    return existsSync(full) ? readFileSync(full, "utf8") : "";
  };

  const scopeRel = `docs/releases/${version}-scope.md`;
  const scopeText = readOpt(scopeRel);
  if (!scopeText) {
    console.error(`[pm:gaps] 未找到发版范围单：${scopeRel}`);
    process.exitCode = 2;
    return;
  }

  const report = analyzeRelease({
    version,
    scopeText,
    releaseJsonText: readOpt(`docs/releases/${version}.json`),
    backlogTexts: ["docs/backlog/README.md", "docs/backlog/archive.md"].map(readOpt).filter(Boolean),
    indexText: readOpt("docs/qa/uat/INDEX.md"),
    matrixText: readOpt("docs/governance/database-support-matrix.md"),
    helpHandbookText: readOpt("docs/SYSTEM_HANDBOOK.md"),
    closedVersions: readClosedVersions(path.join(ROOT, "docs/releases")),
    scopeVersions: readScopeVersions(path.join(ROOT, "docs/releases")),
    readSpec: (rel) => readOpt(rel) || null,
  });

  const rendered = renderRadarMarkdown(report);
  const checklistRel = opts.checklist ?? defaultChecklistRelPath(ROOT, version);

  if (opts.sync) {
    const currentText = readOpt(checklistRel);
    if (!currentText) {
      console.error(`[pm:gaps:sync] 未找到目标 Checklist：${checklistRel}`);
      process.exitCode = 2;
      return;
    }
    const nextText = syncChecklistText(currentText, rendered);
    if (nextText !== currentText) {
      writeFileSync(path.join(ROOT, checklistRel), nextText, "utf8");
      console.log(`[pm:gaps:sync] 已刷新 ${checklistRel}（${report.counts.redGaps} 红 / ${report.counts.yellowGaps} 黄）`);
    } else {
      console.log(`[pm:gaps:sync] ${checklistRel} 已与各唯一真源完全一致（无需改写）`);
    }
    return;
  }

  if (opts.check) {
    const errors = [...report.scopeAlignmentIssues];
    const currentChecklist = readOpt(checklistRel);
    if (currentChecklist && currentChecklist.includes(RADAR_START)) {
      const expected = syncChecklistText(currentChecklist, rendered);
      if (expected !== currentChecklist) {
        const msg = `${checklistRel} 快照落后于唯一真源，请执行 npm run pm:gaps:sync`;
        if (opts.strictSync) errors.push(msg);
        else console.warn(`[pm:gaps:check][WARN] ${msg}`);
      }
    }
    for (const err of errors) {
      console.error(`[pm:gaps:check][FAIL] ${err}`);
    }
    console.log(
      `[pm:gaps:check] version=${version} blockers=${report.counts.blockersTotal} hygieneErrors=${errors.length} liveGaps=${report.counts.redGaps}R/${report.counts.yellowGaps}Y`
    );
    process.exitCode = errors.length > 0 ? 1 : 0;
    return;
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`# Lucy ${version} 实时 PM 战情与 Gap 雷达\n`);
  console.log(rendered);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
