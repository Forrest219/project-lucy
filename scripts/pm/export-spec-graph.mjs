#!/usr/bin/env node
/**
 * Spec PMO Graph Exporter & Standalone Interactive Canvas Generator (v1).
 *
 * Strictly read-only projection over existing project-lucy SSOTs:
 *   1. Evergreen Backlog (`docs/backlog/README.md` + `docs/backlog/archive.md`)
 *   2. Spec Headers (`docs/specs/*-spec.md`)
 *   3. UAT Index (`docs/qa/uat/INDEX.md`)
 *   4. Release Scopes (`docs/releases/v*-scope.md` + `v*.json`)
 *   5. Live Gap Radar (`scripts/pm/release-gap-radar.mjs`)
 *
 * Zero duplicate state maintained on disk. Output goes to `inbox/` by default.
 *
 * Usage:
 *   node scripts/pm/export-spec-graph.mjs
 *   node scripts/pm/export-spec-graph.mjs --json-out inbox/spec-pmo-graph.json --html-out inbox/spec-pmo-canvas.html
 *   node scripts/pm/export-spec-graph.mjs --open
 *   node scripts/pm/export-spec-graph.mjs --link-mode=github --repo-url=https://github.com/org/repo --ref=main
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventoryPrimarySpecRels, inventoryStagePrefix } from "../lint-spec-docs.mjs";
import { classifyVerdict, markdownCells, markdownLines } from "../lint/uat-verdict-gate.mjs";
import { analyzeRelease, GLOBAL_S4_WIP_LIMIT, TRAIN_SPEC_CAPACITY } from "./release-gap-radar.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const DOMAINS = [
  {
    id: "access-rls",
    name: "权限与行策略",
    short: "Access & RLS",
    color: "#2563eb",
    bg: "#eff6ff",
    re: /行权限|行级|row[-_ ]?policy|rls|acl|授权|权限|角色|role[-_ ]|access[-_ ]?map|access[-_ ]?control|sso|oidc|token|credential|凭证|身份|identity|login|account|分组目录|治理图/i,
  },
  {
    id: "mcp-query",
    name: "问数与 MCP 协议",
    short: "MCP & Query",
    color: "#7c3aed",
    bg: "#f5f3ff",
    re: /\bmcp\b|问数|问询|inquiry|query[-_ ]?bind|query[-_ ]?guard|lucy_query|lucy_read_source|detail|明细|分页|游标|limit|budget|预算|首问|first[-_ ]?question|ambiguity|歧义|empty[-_ ]?result|空结果|verifiab|可核对|answer|答复|orderby|排序|filter|过滤|参数推断|错误信封|upstream_error|failure[-_ ]?feedback|失败解释|skill[-_ ]?search|bilingual|双语|retrieval|检索/i,
  },
  {
    id: "semantic-metrics",
    name: "语义层与指标",
    short: "Semantic & Metrics",
    color: "#0d9488",
    bg: "#f0fdfa",
    re: /语义|semantic|manifest|overlay|metric|指标|caliber|口径|concept|概念|ontology|catalog|publish|发布|wiki|business[-_ ]?context|业务上下文|join[-_ ]?graph|orphan|孤儿|freshness|新鲜度|prune|修剪|profile|探查|moz|孪生/i,
  },
  {
    id: "ops-observability",
    name: "运维、审计与可观测",
    short: "Ops & Audit",
    color: "#ea580c",
    bg: "#fff7ed",
    re: /审计|audit|trace|span|追踪|留痕|ops[-_ ]|运维|observability|可观测|step[-_ ]?journal|步骤账|evidence|证据|reconcil|对账|dashboard|告警|alert|cost|成本|usage|使用概况|config[-_ ]?assistant|配置助手|authoring|作者|skill/i,
  },
  {
    id: "connectors-engines",
    name: "数据连接与多引擎",
    short: "Connectors",
    color: "#0891b2",
    bg: "#ecfeff",
    re: /连接|connector|doris|selectdb|starrocks|hive|kerberos|sqlserver|sql server|mysql|sqlite|clickhouse|duckdb|postgres|external[-_ ]?catalog|外部目录|schema[-_ ]?ingestion|宽表|大\s*schema|方言|dialect|partition|分区/i,
  },
  {
    id: "webui-ux",
    name: "WebUI 与用户体验",
    short: "WebUI & UX",
    color: "#db2777",
    bg: "#fdf2f8",
    re: /webui|ui\/ux|ux|设计系统|design[-_ ]?system|help[-_ ]?center|帮助中心|branding|品牌|codename|代号|clipboard|复制|button|按钮|error[-_ ]?boundary|兜底|zoom|canvas|语义地图|workbench|工作台|layout|布局|navigation|导航|术语|terminology|connect[-_ ]?skill/i,
  },
  {
    id: "perf-ha-deploy",
    name: "性能、稳定性与部署",
    short: "Perf, HA & Deploy",
    color: "#4f46e5",
    bg: "#eef2ff",
    re: /性能|perf|延迟|latency|长尾|503|504|liveness|卡顿|event[-_ ]?loop|事件循环|reload|重载|drain|排空|readyz|probe|探针|ha|k8s|helm|docker|镜像|image|upgrade|升级|backup|备份|recovery|恢复|cold[-_ ]?start|冷启动|cartesian|笛卡尔|dedup|重复计算|decoupl|控制面|数据面|capacity|容量|pressure|高压|stress|压测|scale|规模|3m|10k|target-/i,
  },
  {
    id: "governance-ci",
    name: "工程治理与测试门禁",
    short: "Governance & CI",
    color: "#475569",
    bg: "#f8fafc",
    re: /门禁|gate|lint|ci\b|hook|eval|评测|uat|regression|回归|redaction|脱敏|changelog|version|版本|bom|backlog|常青池|漏斗|funnel|pm\b|radar|雷达|trunk|分支|delivery|出包|sop|scaffold|脚手架|状态词/i,
  },
];

const OTHER_DOMAIN = {
  id: "other",
  name: "其他",
  short: "Other",
  color: "#64748b",
  bg: "#f1f5f9",
};

const STAGE_ORDER = ["S0", "S1", "S2", "S3", "S4.1", "S4.2", "S5", "S5.rel", "S5.defer", "S5.wont", "S5.superseded"];

const VERDICT_SEVERITY = {
  "NOT PASS": 6,
  FAIL: 5,
  BLOCKED: 4,
  SEED_ONLY: 3,
  "NOT RUN": 2,
  UNKNOWN: 1,
  "PASS WITH FINDINGS": 0,
  "PASS WITH GAP": 0,
  PASS: 0,
};

function stripCodeAndBold(value) {
  return String(value ?? "").replace(/[`*]/g, "").trim();
}

function classifyDomain(text) {
  const hay = String(text ?? "");
  for (const d of DOMAINS) {
    if (d.re.test(hay)) return d.id;
  }
  return OTHER_DOMAIN.id;
}

function extractReqIds(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text ?? "").matchAll(/\b(REQ-(?:030-)?\d{3,4})\b/g)) {
    if (!seen.has(m[1])) {
      seen.add(m[1]);
      out.push(m[1]);
    }
  }
  for (const m of String(text ?? "").matchAll(/\bREQ-(\d{4})((?:[／/]\d{4})+)/g)) {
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

function extractRelativeLinks(markdown, baseRelDir) {
  const links = [];
  for (const m of String(markdown ?? "").matchAll(/\[([^\]]*)\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    const label = m[1].trim();
    const rawTarget = m[2].trim();
    if (/^(?:https?:|mailto:|vscode:)/i.test(rawTarget)) continue;
    const resolved = path.posix.normalize(path.posix.join(baseRelDir, rawTarget));
    links.push({ label, path: resolved });
  }
  return links;
}

function normalizeStage(raw) {
  const code = String(raw ?? "").replace(/[\s*]/g, "").trim();
  if (code === "S5.func") return "S5";
  return code || "S0";
}

function deriveEffectiveStage(stage, suites) {
  const norm = normalizeStage(stage);
  if (norm !== "S4" && norm !== "S4.1" && norm !== "S4.2") return norm;
  if (!suites || suites.length === 0) return norm === "S4.2" ? "S4.2" : "S4.1";
  const hasRed = suites.some((u) => u.verdict === "FAIL" || u.verdict === "NOT PASS");
  return hasRed ? "S4.2" : "S4.1";
}

function parseHeaderMetadata(specText) {
  const rawLines = markdownLines(specText).slice(0, 60);
  const firstSectionAt = rawLines.findIndex((line, idx) => idx > 0 && /^#{2,}\s+/.test(line));
  const lines = firstSectionAt > 0 ? rawLines.slice(0, firstSectionAt) : rawLines;
  const titleLine = markdownLines(specText).find((l) => /^#\s+/.test(l)) ?? "";
  const title = titleLine.replace(/^#\s+/, "").trim();
  const map = new Map();
  for (const line of lines) {
    if (!line.startsWith("|")) continue;
    const cells = markdownCells(line);
    if (cells.length < 2) continue;
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
    const key = stripCodeAndBold(cells[0]);
    if (!key || key === "元数据" || key === "字段" || map.has(key)) continue;
    map.set(key, cells[1].trim());
  }
  const rawStage = map.get("阶段") ?? "";
  const stage = rawStage.replace(/[\s*]/g, "");
  const status = map.get("状态") ?? "";
  const versionRaw = map.get("版本") ?? map.get("文档类型 / 版本") ?? map.get("版本 / 日期") ?? "";
  const versionMatch = stripCodeAndBold(versionRaw).match(/\bv\d+(?:\.\d+)*(?:-[a-z0-9.]+)?\b/i);
  const specVersion = versionMatch ? versionMatch[0] : stripCodeAndBold(versionRaw).slice(0, 32);
  const archAlign = stripCodeAndBold(map.get("架构对齐") ?? "");
  const targetVerRaw = stripCodeAndBold(map.get("日期 / 目标版本") ?? map.get("目标版本") ?? "");
  return {
    title,
    stage,
    status: stripCodeAndBold(status).slice(0, 200),
    specVersion,
    archAlign,
    targetVerRaw,
  };
}

function parseBacklogWithBuckets(text, sourceRel) {
  const lines = markdownLines(text);
  const rows = [];
  let bucket = sourceRel.endsWith("archive.md") ? "archive" : "active";
  let cols = null;
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (line.startsWith("#")) {
      cols = null;
      if (!sourceRel.endsWith("archive.md")) {
        if (/草稿|评审中/.test(line)) bucket = "draft";
        else if (/活跃需求/.test(line)) bucket = "active";
      }
      continue;
    }
    if (!line.trimStart().startsWith("|")) continue;
    const cells = markdownCells(line);
    if (!cols) {
      const headers = cells.map((c) => stripCodeAndBold(c));
      if (headers[0] !== "稳定 ID") continue;
      cols = {
        alias: headers.indexOf("历史别名"),
        type: headers.indexOf("类型"),
        priority: headers.indexOf("优先级"),
        title: headers.indexOf("标题"),
        stage: headers.findIndex((h) => /^(?:漏斗阶段|Spec 阶段|归档终态|跟进状态)$/.test(h)),
        targetVersion: headers.indexOf("目标版本"),
        links: headers.findIndex((h) => /^(?:关联文档|关联|关联记录)$/.test(h)),
      };
      continue;
    }
    if (cells.every((c) => /^:?-{3,}:?$/.test(c))) continue;
    const id = stripCodeAndBold(cells[0]);
    if (!/^(?:REQ-\d{4,}|REQ-030-\d{3}(?:[／/]\d{3})?|REQ-(?:TE|CAL)-\d{3})$/.test(id)) continue;
    rows.push({
      id,
      alias: cols.alias >= 0 ? stripCodeAndBold(cells[cols.alias]) : "",
      type: cols.type >= 0 ? stripCodeAndBold(cells[cols.type]) : "",
      priority: cols.priority >= 0 ? stripCodeAndBold(cells[cols.priority]) : "",
      title: cols.title >= 0 ? stripCodeAndBold(cells[cols.title]) : id,
      stageRaw: cols.stage >= 0 ? stripCodeAndBold(cells[cols.stage]) : "",
      targetVersion: cols.targetVersion >= 0 ? stripCodeAndBold(cells[cols.targetVersion]) : "—",
      linksRaw: cols.links >= 0 ? (cells[cols.links] ?? "").trim() : "",
      bucket,
      sourceRel,
      line: idx + 1,
    });
  }
  return rows;
}

function parseUatIndex(indexText) {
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
    const info = {
      suiteId,
      verdict,
      tier,
      hasRuns: runs.trim() !== "—" && runs.trim() !== "尚无" && runs.trim() !== "",
      summary: stripCodeAndBold(result).slice(0, 140),
    };
    if (!bySuite.has(suiteId)) bySuite.set(suiteId, info);
    const ownerLedger = ledger.replace(/（(?:题组来源|来源|依赖|参见)[^）]*）|\((?:题组来源|来源|依赖|参见)[^)]*\)/g, "");
    for (const reqId of extractReqIds(ownerLedger)) {
      if (!byReq.has(reqId)) byReq.set(reqId, []);
      const arr = byReq.get(reqId);
      const existing = arr.find((r) => r.suiteId === suiteId);
      if (existing) {
        if ((VERDICT_SEVERITY[info.verdict] ?? 1) > (VERDICT_SEVERITY[existing.verdict] ?? 1)) {
          Object.assign(existing, info);
        }
      } else {
        arr.push(info);
      }
    }
  }
  return { byReq, bySuite };
}

function readOpt(rel) {
  const full = path.join(ROOT, rel);
  return existsSync(full) ? readFileSync(full, "utf8") : "";
}

function isUatPassing(verdict) {
  return verdict === "PASS" || verdict === "PASS WITH GAP" || verdict === "PASS WITH FINDINGS";
}

function readScopeVersions() {
  const dir = path.join(ROOT, "docs/releases");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => /^v\d+\.\d+\.\d+-scope\.md$/.test(n))
    .map((n) => n.replace(/-scope\.md$/, ""))
    .sort()
    .reverse();
}

function readClosedVersions() {
  const dir = path.join(ROOT, "docs/releases");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (!/^v\d+\.\d+\.\d+\.json$/.test(name)) continue;
    try {
      const meta = JSON.parse(readFileSync(path.join(dir, name), "utf8"));
      const commit = String(meta.commit ?? "");
      if (commit && !/^(PENDING|UNKNOWN|INVALID_JSON)$/.test(commit)) out.push(name.replace(/\.json$/, ""));
    } catch {
      // ignore invalid json
    }
  }
  return out;
}

export function buildSpecGraph(opts = {}) {
  const linkMode = opts.linkMode === "github" ? "github" : "vscode";
  const repoUrl = String(opts.repoUrl ?? "").trim().replace(/\/+$/, "");
  const gitRef = String(opts.gitRef ?? "main").trim() || "main";
  const currentVersionRaw = readOpt("VERSION").trim() || "0.43.0";
  const activeVersion = currentVersionRaw.startsWith("v") ? currentVersionRaw : `v${currentVersionRaw}`;
  const scopeVersions = readScopeVersions();
  const closedVersions = readClosedVersions();
  const indexText = readOpt("docs/qa/uat/INDEX.md");
  const { byReq: uatByReq, bySuite: uatBySuite } = parseUatIndex(indexText);

  const backlogFiles = ["docs/backlog/README.md", "docs/backlog/archive.md"];
  const backlogRows = [];
  const seenIds = new Set();
  for (const rel of backlogFiles) {
    const text = readOpt(rel);
    if (!text) continue;
    for (const row of parseBacklogWithBuckets(text, rel)) {
      if (seenIds.has(row.id)) continue;
      seenIds.add(row.id);
      backlogRows.push(row);
    }
  }

  // Run pm:gaps analyzer for the active train (fall back to latest scope if activeVersion has no scope)
  const radarVersion = scopeVersions.includes(activeVersion) ? activeVersion : (scopeVersions[0] ?? activeVersion);
  const scopeText = readOpt(`docs/releases/${radarVersion}-scope.md`);
  let radar = null;
  if (scopeText) {
    try {
      radar = analyzeRelease({
        version: radarVersion,
        scopeText,
        releaseJsonText: readOpt(`docs/releases/${radarVersion}.json`),
        backlogTexts: backlogFiles.map(readOpt).filter(Boolean),
        indexText,
        matrixText: readOpt("docs/governance/database-support-matrix.md"),
        userGuideHtml: readOpt("docs/user-guide/data-sources.html"),
        closedVersions,
        scopeVersions,
        readSpec: (rel) => readOpt(rel) || null,
      });
    } catch {
      radar = null;
    }
  }

  const gapsByItem = new Map();
  if (radar?.gaps) {
    for (const g of radar.gaps) {
      for (const reqId of extractReqIds(g.item)) {
        if (!gapsByItem.has(reqId)) gapsByItem.set(reqId, []);
        gapsByItem.get(reqId).push({ severity: g.severity, code: g.code, detail: g.detail });
      }
    }
  }

  // Index all spec files in docs/specs/
  const specsDir = path.join(ROOT, "docs/specs");
  const allSpecFiles = existsSync(specsDir)
    ? readdirSync(specsDir)
        .filter((n) => n.endsWith(".md"))
        .map((n) => `docs/specs/${n}`)
    : [];
  const linkedSpecSet = new Set();

  const specMetaCache = new Map();
  function getSpecMeta(rel) {
    if (specMetaCache.has(rel)) return specMetaCache.get(rel);
    const text = readOpt(rel);
    if (!text) return null;
    const meta = parseHeaderMetadata(text);
    const out = { ...meta, text };
    specMetaCache.set(rel, out);
    return out;
  }

  const nodes = [];
  const edges = [];
  const edgeSeen = new Set();
  function addEdge(from, to, kind, strength = "strong") {
    if (!from || !to || from === to) return;
    const key = `${from}|${to}|${kind}`;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    edges.push({ from, to, kind, strength });
  }

  for (const row of backlogRows) {
    const links = extractRelativeLinks(row.linksRaw, "docs/backlog");
    const primarySpecRels = inventoryPrimarySpecRels(row.linksRaw);
    const primarySpecRel = primarySpecRels[0] ?? null;
    for (const sr of primarySpecRels) linkedSpecSet.add(sr);
    for (const l of links) {
      if (l.path.startsWith("docs/specs/") && l.path.endsWith(".md")) linkedSpecSet.add(l.path);
    }

    const specMeta = primarySpecRel ? getSpecMeta(primarySpecRel) : null;
    const poolStage = inventoryStagePrefix(row.stageRaw) ?? row.stageRaw.split(/[｜|]/)[0]?.trim() ?? "S0";
    const rawStage = specMeta?.stage || poolStage || "S0";
    const stage = normalizeStage(rawStage);
    const suites = uatByReq.get(row.id) ?? [];
    const effectiveStage = deriveEffectiveStage(stage, suites);

    const entryPath = links.find((l) => l.path.startsWith("docs/backlog/entries/"))?.path ?? null;
    const planPaths = [...new Set(links.filter((l) => l.path.startsWith("docs/plans/")).map((l) => l.path))];
    const reviewPaths = [...new Set(links.filter((l) => l.path.startsWith("docs/reviews/")).map((l) => l.path))];
    const domain = classifyDomain(`${row.title} ${primarySpecRel ?? ""} ${row.type}`);
    const gaps = gapsByItem.get(row.id) ?? [];

    // Health evaluation for card badge
    let health = "neutral";
    if (gaps.some((g) => g.severity === "RED") || suites.some((u) => u.verdict === "FAIL" || u.verdict === "NOT PASS")) {
      health = "red";
    } else if (
      gaps.some((g) => g.severity === "YELLOW") ||
      suites.some((u) => u.verdict === "BLOCKED") ||
      (stage === "S5" && suites.length > 0 && !suites.every((u) => isUatPassing(u.verdict)))
    ) {
      health = "yellow";
    } else if (stage === "S5") {
      health = "green";
    }

    // S5 evidence audit
    let s5Audit = null;
    if (stage === "S5") {
      if (suites.length === 0) s5Audit = "eng_or_no_suite";
      else if (suites.every((u) => isUatPassing(u.verdict))) s5Audit = "uat_backed";
      else s5Audit = "evidence_gap";
    }

    // Target version normalization
    const tvClean = row.targetVersion && row.targetVersion !== "—" ? row.targetVersion.replace(/（.*）|\(.*\)/g, "").trim() : "未排期";
    const isClosedTrain = closedVersions.includes(tvClean);
    const isStagnant =
      row.bucket === "active" &&
      (effectiveStage === "S3" || effectiveStage === "S4.1" || effectiveStage === "S4.2") &&
      (tvClean === "未排期" || isClosedTrain || (!scopeVersions.includes(tvClean) && /^v\d+\.\d+\.\d+$/.test(tvClean)));

    nodes.push({
      id: row.id,
      kind: "req",
      alias: row.alias && row.alias !== "—" ? row.alias : "",
      type: row.type,
      priority: row.priority,
      title: row.title,
      bucket: row.bucket,
      stageRaw: rawStage,
      stage,
      effectiveStage,
      targetVersion: tvClean,
      domain,
      health,
      s5Audit,
      isStagnant,
      hasPrimarySpec: Boolean(primarySpecRel),
      specPath: primarySpecRel,
      specVersion: specMeta?.specVersion ?? "",
      specStatus: specMeta?.status ?? "",
      archAlign: specMeta?.archAlign ?? "",
      entryPath,
      planPaths,
      reviewPaths,
      uatSuites: suites,
      gaps,
      backlogSource: row.sourceRel,
      backlogLine: row.line,
    });

    // Strong structural edges
    if (primarySpecRel) addEdge(row.id, primarySpecRel, "req_spec", "strong");
    for (const p of planPaths) addEdge(primarySpecRel ?? row.id, p, "spec_plan", "strong");
    for (const r of reviewPaths) addEdge(primarySpecRel ?? row.id, r, "spec_review", "strong");
    for (const s of suites) addEdge(row.id, s.suiteId, "req_uat", "strong");

    // Detect explicit umbrella/child/superseded or weak mention edges from linksRaw
    for (const otherId of extractReqIds(row.linksRaw)) {
      if (otherId === row.id || !seenIds.has(otherId)) continue;
      if (/取代|superseded|后继/.test(row.linksRaw) && stage === "S5.superseded") {
        addEdge(row.id, otherId, "superseded_by", "strong");
      } else if (/伞形|子条|子项|承接/.test(row.linksRaw)) {
        addEdge(row.id, otherId, "umbrella_rel", "strong");
      } else {
        addEdge(row.id, otherId, "mentions_req", "weak");
      }
    }

    // Weak mention edges from Spec first 120 lines
    if (specMeta?.text) {
      const head = specMeta.text.slice(0, 8000);
      for (const otherId of extractReqIds(head)) {
        if (otherId !== row.id && seenIds.has(otherId)) {
          addEdge(row.id, otherId, "mentions_req", "weak");
        }
      }
    }
  }

  // Orphan specs (exist in docs/specs/ but not linked from backlog)
  const orphanSpecs = [];
  for (const rel of allSpecFiles) {
    if (linkedSpecSet.has(rel)) continue;
    const meta = getSpecMeta(rel);
    const stage = normalizeStage(meta?.stage || "");
    orphanSpecs.push({
      id: path.basename(rel, ".md"),
      path: rel,
      title: meta?.title || path.basename(rel),
      stage: meta?.stage ? stage : "UNSPECIFIED",
      specVersion: meta?.specVersion ?? "",
      domain: classifyDomain(`${rel} ${meta?.title ?? ""}`),
    });
  }

  // Summary aggregations
  const stageCounts = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0]));
  const domainCounts = new Map();
  const trainCounts = new Map();
  const trainSpecSlots = new Map();
  let s5UatBacked = 0;
  let s5Eng = 0;
  let s5EvidenceGap = 0;
  let activeTotal = 0;
  let s4WipTotal = 0;

  for (const n of nodes) {
    const isArchived = /^S5\.(?:defer|wont|superseded)$/.test(n.effectiveStage) || n.bucket === "archive";
    if (stageCounts[n.effectiveStage] !== undefined) stageCounts[n.effectiveStage] += 1;
    else stageCounts[n.effectiveStage] = (stageCounts[n.effectiveStage] ?? 0) + 1;

    if (!isArchived && n.effectiveStage !== "S0" && n.effectiveStage !== "S5.rel") {
      activeTotal += 1;
    }
    if (n.hasPrimarySpec && (n.effectiveStage === "S4.1" || n.effectiveStage === "S4.2")) {
      s4WipTotal += 1;
    }
    if (n.s5Audit === "uat_backed") s5UatBacked += 1;
    else if (n.s5Audit === "eng_or_no_suite") s5Eng += 1;
    else if (n.s5Audit === "evidence_gap") s5EvidenceGap += 1;

    const d = domainCounts.get(n.domain) ?? { total: 0, s0: 0, s1_s2: 0, s3: 0, s4: 0, s5: 0, red: 0, yellow: 0 };
    d.total += 1;
    if (n.effectiveStage === "S0") d.s0 += 1;
    else if (n.effectiveStage === "S1" || n.effectiveStage === "S2") d.s1_s2 += 1;
    else if (n.effectiveStage === "S3") d.s3 += 1;
    else if (n.effectiveStage === "S4.1" || n.effectiveStage === "S4.2") d.s4 += 1;
    else if (n.effectiveStage === "S5") d.s5 += 1;
    if (n.health === "red") d.red += 1;
    if (n.health === "yellow") d.yellow += 1;
    domainCounts.set(n.domain, d);

    trainCounts.set(n.targetVersion, (trainCounts.get(n.targetVersion) ?? 0) + 1);
    if (n.hasPrimarySpec) {
      trainSpecSlots.set(n.targetVersion, (trainSpecSlots.get(n.targetVersion) ?? 0) + 1);
    }
  }

  const domainList = [...DOMAINS, OTHER_DOMAIN].map((d) => ({
    id: d.id,
    name: d.name,
    short: d.short,
    color: d.color,
    bg: d.bg,
    ...(domainCounts.get(d.id) ?? { total: 0, s0: 0, s1_s2: 0, s3: 0, s4: 0, s5: 0, red: 0, yellow: 0 }),
    orphanCount: orphanSpecs.filter((o) => o.domain === d.id).length,
  }));

  const trains = [...trainCounts.entries()]
    .map(([version, total]) => ({
      version,
      total,
      specSlots: trainSpecSlots.get(version) ?? 0,
      capacityLimit: TRAIN_SPEC_CAPACITY,
      overCapacity: /^v\d+\.\d+\.\d+$/.test(version) && (trainSpecSlots.get(version) ?? 0) > TRAIN_SPEC_CAPACITY,
      isClosed: closedVersions.includes(version),
      hasScope: scopeVersions.includes(version),
    }))
    .sort((a, b) => {
      if (a.version === "未排期") return 1;
      if (b.version === "未排期") return -1;
      return b.version.localeCompare(a.version, undefined, { numeric: true });
    });

  return {
    meta: {
      repoRoot: linkMode === "github" ? "" : ROOT,
      linkMode,
      repoUrl: linkMode === "github" ? repoUrl : "",
      gitRef: linkMode === "github" ? gitRef : "",
      project: "project-lucy",
      generatedAt: new Date().toISOString(),
      activeVersion,
      radarVersion,
      trainSpecCapacity: TRAIN_SPEC_CAPACITY,
      globalS4WipLimit: GLOBAL_S4_WIP_LIMIT,
      totalSpecFiles: allSpecFiles.length,
      totalUatSuites: uatBySuite.size,
      totalEdges: edges.length,
      strongEdges: edges.filter((e) => e.strength === "strong").length,
      weakEdges: edges.filter((e) => e.strength === "weak").length,
    },
    summary: {
      totalReqs: nodes.length,
      activeTotal,
      stageCounts,
      s4WipTotal,
      s5UatBacked,
      s5Eng,
      s5EvidenceGap,
      orphanSpecCount: orphanSpecs.length,
      stagnantCount: nodes.filter((n) => n.isStagnant).length,
      redGaps: radar?.counts?.redGaps ?? 0,
      yellowGaps: radar?.counts?.yellowGaps ?? 0,
    },
    domains: domainList,
    trains,
    gaps: radar?.gaps ?? [],
    nodes,
    orphanSpecs,
    edges,
  };
}

function renderHtml(graph) {
  const safeJson = JSON.stringify(graph).replace(/</g, "\\u003c");
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Project Lucy · Spec PMO 画布</title>
<style>
  :root {
    --bg: #f8fafc;
    --panel: #ffffff;
    --panel-alt: #f1f5f9;
    --border: #e2e8f0;
    --border-strong: #cbd5e1;
    --text: #0f172a;
    --text-muted: #475569;
    --text-subtle: #64748b;
    --primary: #2563eb;
    --primary-soft: #eff6ff;
    --red: #dc2626;
    --red-soft: #fef2f2;
    --amber: #d97706;
    --amber-soft: #fffbeb;
    --green: #059669;
    --green-soft: #ecfdf5;
    --violet: #7c3aed;
    --violet-soft: #f5f3ff;
    --shadow: 0 1px 3px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04);
    --shadow-lg: 0 12px 32px rgba(15, 23, 42, 0.14);
    --radius: 10px;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-size: 13px; line-height: 1.5; }
  button, input, select { font: inherit; color: inherit; }

  .topbar {
    position: sticky; top: 0; z-index: 30;
    background: rgba(255,255,255,0.92); backdrop-filter: blur(10px);
    border-bottom: 1px solid var(--border);
    padding: 12px 20px;
  }
  .topbar-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-badge {
    width: 28px; height: 28px; border-radius: 8px;
    background: linear-gradient(135deg, #2563eb, #7c3aed);
    color: #fff; font-weight: 700; display: grid; place-items: center; font-size: 13px;
  }
  .brand h1 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -0.01em; }
  .brand-meta { font-size: 11px; color: var(--text-subtle); display: flex; gap: 8px; align-items: center; margin-top: 1px; }
  .pill-ro {
    background: var(--panel-alt); border: 1px solid var(--border);
    color: var(--text-muted); border-radius: 999px; padding: 1px 8px; font-size: 10px; font-weight: 600;
  }

  .tabs { display: flex; gap: 4px; background: var(--panel-alt); padding: 3px; border-radius: 9px; border: 1px solid var(--border); }
  .tab {
    border: none; background: transparent; padding: 6px 12px; border-radius: 6px;
    cursor: pointer; font-weight: 600; color: var(--text-muted); font-size: 12px; transition: all 0.15s;
  }
  .tab:hover { color: var(--text); }
  .tab.active { background: #fff; color: var(--primary); box-shadow: var(--shadow); }

  .container { max-width: 1520px; margin: 0 auto; padding: 16px 20px 40px; }

  .kpi-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 10px; margin-bottom: 14px;
  }
  .kpi {
    background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 12px 14px; box-shadow: var(--shadow); cursor: pointer; transition: border-color 0.15s;
  }
  .kpi:hover { border-color: var(--border-strong); }
  .kpi-label { font-size: 11px; color: var(--text-subtle); font-weight: 600; display: flex; justify-content: space-between; align-items: center; }
  .kpi-value { font-size: 22px; font-weight: 700; margin-top: 4px; letter-spacing: -0.02em; }
  .kpi-sub { font-size: 11px; color: var(--text-subtle); margin-top: 2px; }
  .gauge { height: 5px; background: var(--panel-alt); border-radius: 99px; overflow: hidden; margin-top: 6px; }
  .gauge-fill { height: 100%; border-radius: 99px; background: var(--green); }
  .gauge-fill.warn { background: var(--amber); }
  .gauge-fill.danger { background: var(--red); }

  .filters {
    display: flex; gap: 8px; flex-wrap: wrap; align-items: center;
    background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius);
    padding: 10px 12px; margin-bottom: 16px; box-shadow: var(--shadow);
  }
  .search-input {
    min-width: 240px; flex: 1; max-width: 340px;
    border: 1px solid var(--border-strong); border-radius: 7px; padding: 6px 10px; background: #fff;
  }
  .search-input:focus { outline: 2px solid #bfdbfe; border-color: var(--primary); }
  select {
    border: 1px solid var(--border-strong); border-radius: 7px; padding: 6px 9px; background: #fff; cursor: pointer;
  }
  .stage-pills { display: flex; gap: 4px; flex-wrap: wrap; }
  .s-pill {
    border: 1px solid var(--border); background: #fff; color: var(--text-muted);
    padding: 4px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; cursor: pointer;
  }
  .s-pill:hover { border-color: var(--border-strong); }
  .s-pill.active { background: var(--text); color: #fff; border-color: var(--text); }
  .filter-count { font-size: 11px; color: var(--text-subtle); margin-left: auto; font-weight: 600; }

  /* Domain Map */
  .domain-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 14px; }
  .domain-card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    box-shadow: var(--shadow); overflow: hidden; display: flex; flex-direction: column;
  }
  .domain-head { padding: 14px 16px 10px; border-bottom: 1px solid var(--border); cursor: pointer; }
  .domain-title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .domain-dot { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
  .domain-name { font-size: 14px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
  .domain-count { font-size: 12px; font-weight: 700; color: var(--text-muted); }
  .stack-bar { display: flex; height: 7px; border-radius: 99px; overflow: hidden; background: var(--panel-alt); margin-top: 10px; gap: 1px; }
  .stack-seg { height: 100%; }
  .domain-stats { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 8px; font-size: 11px; color: var(--text-subtle); }
  .domain-body { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; max-height: 360px; overflow-y: auto; }
  .mini-card {
    border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px;
    background: #fff; cursor: pointer; transition: all 0.12s;
  }
  .mini-card:hover { border-color: var(--primary); background: var(--primary-soft); }
  .mini-card.health-red { border-left: 3px solid var(--red); }
  .mini-card.health-yellow { border-left: 3px solid var(--amber); }
  .mini-card.health-green { border-left: 3px solid var(--green); }
  .mini-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
  .req-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; font-weight: 700; color: var(--primary); }
  .mini-title { margin-top: 3px; font-size: 12px; font-weight: 500; color: var(--text); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .mini-meta { margin-top: 4px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: 10px; color: var(--text-subtle); }

  .badge {
    display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px;
    font-size: 10px; font-weight: 700; white-space: nowrap; border: 1px solid transparent;
  }
  .b-S0 { background: #f1f5f9; color: #475569; border-color: #e2e8f0; }
  .b-S1 { background: #eff6ff; color: #1d4ed8; border-color: #bfdbfe; }
  .b-S2 { background: #f5f3ff; color: #6d28d9; border-color: #ddd6fe; }
  .b-S3 { background: #ecfeff; color: #0e7490; border-color: #a5f3fc; }
  .b-S41 { background: #fffbeb; color: #b45309; border-color: #fde68a; }
  .b-S42 { background: #fef2f2; color: #b91c1c; border-color: #fecaca; }
  .b-S5 { background: #ecfdf5; color: #047857; border-color: #a7f3d0; }
  .b-rel { background: #fdf2f8; color: #be185d; border-color: #fbcfe8; }
  .b-arch { background: #e2e8f0; color: #334155; }
  .b-red { background: var(--red-soft); color: var(--red); border-color: #fecaca; }
  .b-amber { background: var(--amber-soft); color: var(--amber); border-color: #fde68a; }
  .b-green { background: var(--green-soft); color: var(--green); border-color: #a7f3d0; }

  /* Matrix view */
  .matrix-wrap { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; overflow: auto; box-shadow: var(--shadow); }
  table.matrix { border-collapse: collapse; width: 100%; min-width: 1120px; }
  table.matrix th, table.matrix td { border-bottom: 1px solid var(--border); border-right: 1px solid var(--border); padding: 8px 10px; vertical-align: top; text-align: left; }
  table.matrix th { position: sticky; top: 0; background: #f8fafc; font-size: 11px; font-weight: 700; color: var(--text-muted); z-index: 2; }
  table.matrix td.train-cell { width: 155px; background: #fcfdff; position: sticky; left: 0; z-index: 1; font-weight: 700; }
  .cell-chip {
    display: block; width: 100%; text-align: left;
    border: 1px solid var(--border); border-radius: 6px; background: #fff;
    padding: 4px 6px; margin-bottom: 4px; cursor: pointer; font-size: 11px;
  }
  .cell-chip:hover { border-color: var(--primary); background: var(--primary-soft); }
  .cell-chip.red { border-left: 3px solid var(--red); }
  .cell-chip.yellow { border-left: 3px solid var(--amber); }
  .cell-chip.green { border-left: 3px solid var(--green); }
  .cell-chip .cid { font-family: ui-monospace, monospace; font-weight: 700; color: var(--primary); font-size: 10px; }
  .cell-chip .ctitle { color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  /* Dependency Canvas */
  .canvas-shell {
    display: grid; grid-template-columns: 280px 1fr; gap: 12px; height: calc(100vh - 245px); min-height: 520px;
  }
  .canvas-sidebar {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    display: flex; flex-direction: column; overflow: hidden; box-shadow: var(--shadow);
  }
  .canvas-sidebar-head { padding: 10px 12px; border-bottom: 1px solid var(--border); font-weight: 700; font-size: 12px; }
  .canvas-list { flex: 1; overflow-y: auto; padding: 6px; display: flex; flex-direction: column; gap: 4px; }
  .canvas-item {
    border: 1px solid transparent; border-radius: 7px; padding: 6px 8px; cursor: pointer; background: transparent; text-align: left; width: 100%;
  }
  .canvas-item:hover { background: var(--panel-alt); }
  .canvas-item.active { background: var(--primary-soft); border-color: #bfdbfe; }
  .canvas-stage {
    position: relative; background: #ffffff;
    background-image: radial-gradient(#cbd5e1 1px, transparent 1px);
    background-size: 20px 20px;
    border: 1px solid var(--border); border-radius: 12px; overflow: hidden; box-shadow: var(--shadow);
  }
  .canvas-toolbar {
    position: absolute; top: 10px; left: 10px; z-index: 5;
    display: flex; gap: 6px; align-items: center; background: rgba(255,255,255,0.92);
    border: 1px solid var(--border); border-radius: 8px; padding: 5px 8px; box-shadow: var(--shadow);
  }
  .btn {
    border: 1px solid var(--border-strong); background: #fff; border-radius: 6px;
    padding: 4px 9px; font-size: 11px; font-weight: 600; cursor: pointer;
  }
  .btn:hover { background: var(--panel-alt); }
  .btn-primary { background: var(--primary); color: #fff; border-color: var(--primary); }
  .btn-primary:hover { background: #1d4ed8; }
  .canvas-svg { width: 100%; height: 100%; cursor: grab; user-select: none; }
  .canvas-svg:active { cursor: grabbing; }
  .legend {
    position: absolute; bottom: 10px; left: 10px; z-index: 5;
    background: rgba(255,255,255,0.92); border: 1px solid var(--border); border-radius: 8px;
    padding: 5px 10px; font-size: 11px; color: var(--text-muted); display: flex; gap: 12px;
  }

  /* Watchlist */
  .watch-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 14px; }
  .watch-card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow); overflow: hidden; }
  .watch-head { padding: 12px 14px; border-bottom: 1px solid var(--border); font-weight: 700; display: flex; justify-content: space-between; align-items: center; }
  .watch-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; max-height: 520px; overflow-y: auto; }
  .gap-row { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 12px; }
  .gap-row.red { border-left: 3px solid var(--red); background: #fffafa; }
  .gap-row.yellow { border-left: 3px solid var(--amber); background: #fffdf5; }
  .gap-top { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; font-weight: 700; }

  /* Drawer */
  .drawer-mask { position: fixed; inset: 0; background: rgba(15,23,42,0.28); z-index: 50; display: none; }
  .drawer-mask.open { display: block; }
  .drawer {
    position: fixed; top: 0; right: 0; height: 100vh; width: min(500px, 95vw);
    background: #fff; border-left: 1px solid var(--border); box-shadow: var(--shadow-lg);
    z-index: 51; transform: translateX(100%); transition: transform 0.2s ease;
    display: flex; flex-direction: column;
  }
  .drawer.open { transform: translateX(0); }
  .drawer-head { padding: 16px 18px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .drawer-body { flex: 1; overflow-y: auto; padding: 16px 18px; display: flex; flex-direction: column; gap: 16px; }
  .drawer-sec h3 { margin: 0 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-subtle); }
  .kv { display: grid; grid-template-columns: 96px 1fr; gap: 6px 10px; font-size: 12px; }
  .kv .k { color: var(--text-subtle); font-weight: 600; }
  .doc-link {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    border: 1px solid var(--border); border-radius: 7px; padding: 7px 10px;
    color: var(--text); text-decoration: none; font-size: 12px; margin-bottom: 6px;
  }
  .doc-link:hover { border-color: var(--primary); background: var(--primary-soft); }
  .doc-link .p { font-family: ui-monospace, monospace; font-size: 11px; color: var(--primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toast {
    position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%);
    background: #0f172a; color: #fff; padding: 8px 14px; border-radius: 8px;
    font-size: 12px; font-weight: 600; opacity: 0; pointer-events: none; transition: opacity 0.2s; z-index: 80;
  }
  .toast.show { opacity: 1; }
  @media (max-width: 900px) {
    .canvas-shell { grid-template-columns: 1fr; height: auto; }
    .canvas-stage { height: 500px; }
    .watch-grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-row">
    <div class="brand">
      <div class="brand-badge">PM</div>
      <div>
        <h1>Project Lucy · Spec PMO 画布</h1>
        <div class="brand-meta">
          <span class="pill-ro">只读真源投影</span>
          <span id="meta-line"></span>
        </div>
      </div>
    </div>
    <nav class="tabs" id="view-tabs">
      <button class="tab active" data-view="domain">域地图 (Domain Map)</button>
      <button class="tab" data-view="matrix">漏斗 × 列车</button>
      <button class="tab" data-view="canvas">依赖拓扑画布</button>
      <button class="tab" data-view="watchlist">异常雷达</button>
    </nav>
  </div>
</header>

<main class="container">
  <section class="kpi-grid" id="kpi-strip"></section>

  <section class="filters" id="filter-bar">
    <input id="q-input" class="search-input" placeholder="搜索 REQ-ID / 标题 / Spec 文件名 / UAT 套件..." />
    <select id="train-select"></select>
    <select id="bucket-select">
      <option value="all">全部池状态</option>
      <option value="active" selected>活跃需求</option>
      <option value="draft">草稿/评审中</option>
      <option value="archive">归档终态</option>
    </select>
    <select id="domain-select"></select>
    <div class="stage-pills" id="stage-pills"></div>
    <div class="filter-count" id="filter-count"></div>
  </section>

  <section id="view-domain"></section>
  <section id="view-matrix" style="display:none;"></section>
  <section id="view-canvas" style="display:none;"></section>
  <section id="view-watchlist" style="display:none;"></section>
</main>

<div class="drawer-mask" id="drawer-mask"></div>
<aside class="drawer" id="drawer">
  <div class="drawer-head">
    <div style="min-width:0;">
      <div id="d-badges" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;"></div>
      <div id="d-title" style="font-size:15px;font-weight:700;line-height:1.35;"></div>
    </div>
    <button class="btn" id="drawer-close">关闭</button>
  </div>
  <div class="drawer-body" id="drawer-body"></div>
</aside>

<div class="toast" id="toast"></div>

<script>
const GRAPH = ${safeJson};

const STAGE_META = {
  S0: { label: "S0 占位/草稿", cls: "b-S0", color: "#94a3b8" },
  S1: { label: "S1 草案", cls: "b-S1", color: "#3b82f6" },
  S2: { label: "S2 终稿确权", cls: "b-S2", color: "#8b5cf6" },
  S3: { label: "S3 授权开发", cls: "b-S3", color: "#06b6d4" },
  "S4.1": { label: "S4.1 UAT进行中", cls: "b-S41", color: "#f59e0b" },
  "S4.2": { label: "S4.2 FAIL返工", cls: "b-S42", color: "#ef4444" },
  S5: { label: "S5 已收口", cls: "b-S5", color: "#10b981" },
  "S5.rel": { label: "Release Gate", cls: "b-rel", color: "#ec4899" },
  "S5.defer": { label: "延期", cls: "b-arch", color: "#cbd5e1" },
  "S5.wont": { label: "不做", cls: "b-arch", color: "#cbd5e1" },
  "S5.superseded": { label: "被取代", cls: "b-arch", color: "#cbd5e1" },
};

const state = {
  view: "domain",
  q: "",
  stage: "ALL",
  train: "ALL",
  bucket: "active",
  domain: "ALL",
  selectedId: null,
  focusId: null,
  showWeakEdges: false,
  zoom: 1,
  panX: 0,
  panY: 0,
};

const nodeById = new Map(GRAPH.nodes.map(n => [n.id, n]));
const domainById = new Map(GRAPH.domains.map(d => [d.id, d]));

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function isGithubMode() {
  return GRAPH.meta.linkMode === "github" && Boolean(GRAPH.meta.repoUrl);
}
function docUrl(relPath, line) {
  if (!relPath) return "#";
  const cleanRel = String(relPath).replace(/^\\/+/, "");
  if (isGithubMode()) {
    const base = String(GRAPH.meta.repoUrl).replace(/\\/+$/, "");
    const ref = String(GRAPH.meta.gitRef || "main").split("/").map(encodeURIComponent).join("/");
    const encodedPath = cleanRel.split("/").map(encodeURIComponent).join("/");
    return base + "/blob/" + ref + "/" + encodedPath + (line ? "#L" + line : "");
  }
  const abs = String(GRAPH.meta.repoRoot || "").replace(/\\/$/, "") + "/" + cleanRel;
  return "vscode://file" + abs + (line ? ":" + line : "");
}
function docLinkAttrs() {
  return isGithubMode() ? ' target="_blank" rel="noopener noreferrer"' : "";
}
function vsUrl(relPath, line) {
  return docUrl(relPath, line);
}
function stageBadge(stage) {
  const m = STAGE_META[stage] || { label: stage || "?", cls: "b-S0" };
  return '<span class="badge ' + m.cls + '">' + esc(m.label) + '</span>';
}
function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
}
function copyText(t, label) {
  navigator.clipboard?.writeText(t).then(() => toast("已复制: " + label)).catch(() => toast("复制失败"));
}

function getFilteredNodes() {
  const q = state.q.trim().toLowerCase();
  return GRAPH.nodes.filter(n => {
    if (state.bucket !== "all" && n.bucket !== state.bucket) return false;
    if (state.stage !== "ALL" && n.effectiveStage !== state.stage) return false;
    if (state.train !== "ALL" && n.targetVersion !== state.train) return false;
    if (state.domain !== "ALL" && n.domain !== state.domain) return false;
    if (q) {
      const hay = [
        n.id, n.alias, n.title, n.specPath, n.targetVersion, n.priority,
        ...(n.uatSuites || []).map(u => u.suiteId + " " + u.verdict)
      ].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function initHeaderAndFilters() {
  const dt = new Date(GRAPH.meta.generatedAt);
  document.getElementById("meta-line").textContent =
    "主干 " + GRAPH.meta.activeVersion +
    " · 雷达列车 " + GRAPH.meta.radarVersion +
    " · Spec 文件 " + GRAPH.meta.totalSpecFiles +
    " · 边 " + GRAPH.meta.strongEdges + " 强/" + GRAPH.meta.weakEdges + " 弱" +
    (isGithubMode() ? " · 链接 GitHub (" + GRAPH.meta.gitRef + ")" : "") +
    " · 刷新于 " + dt.toLocaleString("zh-CN", { hour12: false });

  const s = GRAPH.summary;
  const s4Pct = Math.min(100, Math.round((s.s4WipTotal / GRAPH.meta.globalS4WipLimit) * 100));
  const s4Cls = s.s4WipTotal > GRAPH.meta.globalS4WipLimit ? "danger" : (s.s4WipTotal === GRAPH.meta.globalS4WipLimit ? "warn" : "");

  const kpis = [
    { label: "活跃需求 (S1–S5)", value: s.activeTotal, sub: "总池 " + s.totalReqs + " · S0 草稿 " + (s.stageCounts.S0 || 0), onClick: () => { state.bucket = "active"; state.stage = "ALL"; switchView("domain"); } },
    { label: "S4.* 并行 WIP", value: s.s4WipTotal + " / " + GRAPH.meta.globalS4WipLimit, sub: "S4.1 " + (s.stageCounts["S4.1"] || 0) + " · S4.2 " + (s.stageCounts["S4.2"] || 0), gauge: { pct: s4Pct, cls: s4Cls }, onClick: () => { state.bucket = "active"; state.stage = "S4.1"; syncFilterUI(); render(); } },
    { label: "S5 已收口", value: s.stageCounts.S5 || 0, sub: "UAT有证 " + s.s5UatBacked + " · 工程 " + s.s5Eng + " · 缺口 " + s.s5EvidenceGap, onClick: () => { state.bucket = "active"; state.stage = "S5"; syncFilterUI(); render(); } },
    { label: "Release Gate", value: s.stageCounts["S5.rel"] || 0, sub: "发版总门禁 (独立漏斗)", onClick: () => { state.bucket = "all"; state.stage = "S5.rel"; syncFilterUI(); render(); } },
    { label: "实时 Gap (红/黄)", value: s.redGaps + " / " + s.yellowGaps, sub: "滞留无去向 " + s.stagnantCount, onClick: () => switchView("watchlist") },
    { label: "孤立 Spec 文件", value: s.orphanSpecCount, sub: "未挂常青池主 Spec", onClick: () => switchView("watchlist") },
  ];
  const strip = document.getElementById("kpi-strip");
  strip.innerHTML = "";
  for (const k of kpis) {
    const div = document.createElement("div");
    div.className = "kpi";
    div.innerHTML =
      '<div class="kpi-label"><span>' + esc(k.label) + '</span></div>' +
      '<div class="kpi-value">' + esc(k.value) + '</div>' +
      '<div class="kpi-sub">' + esc(k.sub) + '</div>' +
      (k.gauge ? '<div class="gauge"><div class="gauge-fill ' + k.gauge.cls + '" style="width:' + k.gauge.pct + '%"></div></div>' : "");
    div.onclick = k.onClick;
    strip.appendChild(div);
  }

  // Train select
  const trainSel = document.getElementById("train-select");
  trainSel.innerHTML = '<option value="ALL">全部版本列车</option>' +
    GRAPH.trains.map(t => {
      const cap = t.overCapacity ? " ⚠ " + t.specSlots + "/" + t.capacityLimit : " (" + t.total + ")";
      return '<option value="' + esc(t.version) + '">' + esc(t.version + cap) + '</option>';
    }).join("");
  trainSel.onchange = e => { state.train = e.target.value; render(); };

  // Domain select
  const domSel = document.getElementById("domain-select");
  domSel.innerHTML = '<option value="ALL">全部业务域</option>' +
    GRAPH.domains.map(d => '<option value="' + esc(d.id) + '">' + esc(d.name + " (" + d.total + ")") + '</option>').join("");
  domSel.onchange = e => { state.domain = e.target.value; render(); };

  document.getElementById("bucket-select").onchange = e => { state.bucket = e.target.value; render(); };
  document.getElementById("q-input").oninput = e => { state.q = e.target.value; render(); };

  // Stage pills
  const pillStages = ["ALL", "S0", "S1", "S2", "S3", "S4.1", "S4.2", "S5", "S5.rel"];
  const pillsEl = document.getElementById("stage-pills");
  pillsEl.innerHTML = pillStages.map(st =>
    '<button class="s-pill' + (state.stage === st ? " active" : "") + '" data-stage="' + st + '">' + (st === "ALL" ? "全部阶段" : st) + '</button>'
  ).join("");
  pillsEl.querySelectorAll(".s-pill").forEach(btn => {
    btn.onclick = () => {
      state.stage = btn.dataset.stage;
      syncFilterUI();
      render();
    };
  });

  // View tabs
  document.querySelectorAll("#view-tabs .tab").forEach(btn => {
    btn.onclick = () => switchView(btn.dataset.view);
  });

  // Drawer
  document.getElementById("drawer-mask").onclick = closeDrawer;
  document.getElementById("drawer-close").onclick = closeDrawer;
}

function syncFilterUI() {
  document.getElementById("bucket-select").value = state.bucket;
  document.getElementById("train-select").value = state.train;
  document.getElementById("domain-select").value = state.domain;
  document.querySelectorAll("#stage-pills .s-pill").forEach(b => b.classList.toggle("active", b.dataset.stage === state.stage));
}

function switchView(view) {
  state.view = view;
  document.querySelectorAll("#view-tabs .tab").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  for (const v of ["domain", "matrix", "canvas", "watchlist"]) {
    document.getElementById("view-" + v).style.display = (v === view) ? "block" : "none";
  }
  render();
}

function render() {
  const nodes = getFilteredNodes();
  document.getElementById("filter-count").textContent = "匹配 " + nodes.length + " 条";
  if (state.view === "domain") renderDomainMap(nodes);
  else if (state.view === "matrix") renderMatrix(nodes);
  else if (state.view === "canvas") renderCanvas(nodes);
  else if (state.view === "watchlist") renderWatchlist();
}

function renderDomainMap(nodes) {
  const el = document.getElementById("view-domain");
  const grouped = new Map();
  for (const n of nodes) {
    if (!grouped.has(n.domain)) grouped.set(n.domain, []);
    grouped.get(n.domain).push(n);
  }
  const stageRank = s => ({ "S4.2": 0, "S4.1": 1, "S3": 2, "S2": 3, "S1": 4, "S0": 5, "S5.rel": 6, "S5": 7 }[s] ?? 8);
  const cards = [];
  for (const d of GRAPH.domains) {
    const list = (grouped.get(d.id) || []).slice().sort((a, b) => {
      const hr = (x => x === "red" ? 0 : x === "yellow" ? 1 : 2);
      return (hr(a.health) - hr(b.health)) || (stageRank(a.effectiveStage) - stageRank(b.effectiveStage));
    });
    if (list.length === 0 && (state.domain !== "ALL" || state.q || state.stage !== "ALL" || state.train !== "ALL")) continue;
    const total = list.length || 1;
    const c = { s0: 0, s12: 0, s3: 0, s4: 0, s5: 0, red: 0, yellow: 0 };
    for (const n of list) {
      if (n.effectiveStage === "S0") c.s0++;
      else if (n.effectiveStage === "S1" || n.effectiveStage === "S2") c.s12++;
      else if (n.effectiveStage === "S3") c.s3++;
      else if (n.effectiveStage === "S4.1" || n.effectiveStage === "S4.2") c.s4++;
      else if (n.effectiveStage === "S5") c.s5++;
      if (n.health === "red") c.red++;
      if (n.health === "yellow") c.yellow++;
    }
    const bar =
      '<div class="stack-bar">' +
      (c.s5 ? '<div class="stack-seg" style="width:' + (c.s5/total*100) + '%;background:#10b981" title="S5: ' + c.s5 + '"></div>' : '') +
      (c.s4 ? '<div class="stack-seg" style="width:' + (c.s4/total*100) + '%;background:#f59e0b" title="S4: ' + c.s4 + '"></div>' : '') +
      (c.s3 ? '<div class="stack-seg" style="width:' + (c.s3/total*100) + '%;background:#06b6d4" title="S3: ' + c.s3 + '"></div>' : '') +
      (c.s12 ? '<div class="stack-seg" style="width:' + (c.s12/total*100) + '%;background:#3b82f6" title="S1-S2: ' + c.s12 + '"></div>' : '') +
      (c.s0 ? '<div class="stack-seg" style="width:' + (c.s0/total*100) + '%;background:#cbd5e1" title="S0: ' + c.s0 + '"></div>' : '') +
      '</div>';
    const itemsHtml = list.length === 0
      ? '<div style="color:var(--text-subtle);font-size:12px;padding:8px;">当前筛选下无条目</div>'
      : list.map(n =>
          '<div class="mini-card health-' + n.health + '" data-id="' + esc(n.id) + '">' +
            '<div class="mini-top">' +
              '<span class="req-id">' + esc(n.id) + (n.alias ? ' <span style="color:#64748b;font-weight:500;">(' + esc(n.alias) + ')</span>' : '') + '</span>' +
              stageBadge(n.effectiveStage) +
            '</div>' +
            '<div class="mini-title">' + esc(n.title) + '</div>' +
            '<div class="mini-meta">' +
              '<span>' + esc(n.targetVersion) + '</span>' +
              (n.specVersion ? '<span>· ' + esc(n.specVersion) + '</span>' : '') +
              (n.uatSuites.length ? '<span>· UAT ' + esc(n.uatSuites[0].verdict) + '</span>' : '') +
              (n.isStagnant ? '<span class="badge b-amber">无去向</span>' : '') +
              (n.s5Audit === "evidence_gap" ? '<span class="badge b-red">证据缺口</span>' : '') +
            '</div>' +
          '</div>'
        ).join("");
    cards.push(
      '<article class="domain-card">' +
        '<div class="domain-head" data-dom="' + esc(d.id) + '">' +
          '<div class="domain-title-row">' +
            '<div class="domain-name"><span class="domain-dot" style="background:' + d.color + '"></span>' + esc(d.name) + '</div>' +
            '<div class="domain-count">' + list.length + ' 项</div>' +
          '</div>' +
          bar +
          '<div class="domain-stats">' +
            '<span>S5 ' + c.s5 + '</span><span>S4 ' + c.s4 + '</span><span>S3 ' + c.s3 + '</span><span>S1-2 ' + c.s12 + '</span><span>S0 ' + c.s0 + '</span>' +
            (c.red ? '<span style="color:var(--red);font-weight:700;">红 ' + c.red + '</span>' : '') +
            (c.yellow ? '<span style="color:var(--amber);font-weight:700;">黄 ' + c.yellow + '</span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="domain-body">' + itemsHtml + '</div>' +
      '</article>'
    );
  }
  el.innerHTML = '<div class="domain-grid">' + cards.join("") + '</div>';
  el.querySelectorAll(".mini-card").forEach(c => c.onclick = () => openDrawer(c.dataset.id));
  el.querySelectorAll(".domain-head").forEach(h => h.onclick = () => {
    state.domain = state.domain === h.dataset.dom ? "ALL" : h.dataset.dom;
    syncFilterUI();
    render();
  });
}

function renderMatrix(nodes) {
  const el = document.getElementById("view-matrix");
  const cols = ["S0", "S1", "S2", "S3", "S4.1", "S4.2", "S5", "S5.rel"];
  const byTrain = new Map();
  for (const n of nodes) {
    if (!byTrain.has(n.targetVersion)) byTrain.set(n.targetVersion, []);
    byTrain.get(n.targetVersion).push(n);
  }
  const orderedTrains = GRAPH.trains.filter(t => byTrain.has(t.version));
  const head = '<thead><tr><th>版本列车 / 席位</th>' + cols.map(c => '<th>' + esc(STAGE_META[c]?.label || c) + '</th>').join("") + '</tr></thead>';
  const rows = orderedTrains.map(t => {
    const tNodes = byTrain.get(t.version) || [];
    const capBadge = t.overCapacity
      ? '<span class="badge b-amber">Spec ' + t.specSlots + '/' + t.capacityLimit + '</span>'
      : (t.specSlots ? '<span class="badge b-S0">Spec ' + t.specSlots + '/' + t.capacityLimit + '</span>' : '');
    const cells = cols.map(c => {
      const items = tNodes.filter(n => n.effectiveStage === c);
      if (!items.length) return '<td></td>';
      return '<td>' + items.map(n =>
        '<button class="cell-chip ' + n.health + '" data-id="' + esc(n.id) + '">' +
          '<div class="cid">' + esc(n.id) + '</div>' +
          '<div class="ctitle">' + esc(n.title) + '</div>' +
        '</button>'
      ).join("") + '</td>';
    }).join("");
    return '<tr><td class="train-cell">' + esc(t.version) + '<div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap;">' +
      capBadge +
      (t.isClosed ? '<span class="badge b-arch">已封版</span>' : '') +
      '</div><div style="font-size:10px;color:var(--text-subtle);margin-top:4px;">共 ' + tNodes.length + ' 项</div></td>' + cells + '</tr>';
  }).join("");
  el.innerHTML = '<div class="matrix-wrap"><table class="matrix">' + head + '<tbody>' + rows + '</tbody></table></div>';
  el.querySelectorAll(".cell-chip").forEach(b => b.onclick = () => openDrawer(b.dataset.id));
}

function renderCanvas(nodes) {
  const el = document.getElementById("view-canvas");
  if (!state.focusId || !nodeById.has(state.focusId)) {
    const firstConnected = nodes.find(n => n.hasPrimarySpec) || nodes[0] || GRAPH.nodes[0];
    state.focusId = firstConnected ? firstConnected.id : null;
  }
  const focusNode = nodeById.get(state.focusId);

  const sidebarHtml = nodes.slice(0, 120).map(n =>
    '<button class="canvas-item' + (n.id === state.focusId ? " active" : "") + '" data-id="' + esc(n.id) + '">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
        '<span class="req-id">' + esc(n.id) + '</span>' + stageBadge(n.effectiveStage) +
      '</div>' +
      '<div style="font-size:11px;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">' + esc(n.title) + '</div>' +
    '</button>'
  ).join("");

  el.innerHTML =
    '<div class="canvas-shell">' +
      '<div class="canvas-sidebar">' +
        '<div class="canvas-sidebar-head">选择聚焦节点 (' + Math.min(nodes.length, 120) + '/' + nodes.length + ')</div>' +
        '<div class="canvas-list">' + sidebarHtml + '</div>' +
      '</div>' +
      '<div class="canvas-stage">' +
        '<div class="canvas-toolbar">' +
          '<button class="btn" id="c-zoom-out">-</button>' +
          '<span id="c-zoom-lbl" style="font-size:11px;font-weight:700;min-width:38px;text-align:center;">' + Math.round(state.zoom * 100) + '%</span>' +
          '<button class="btn" id="c-zoom-in">+</button>' +
          '<button class="btn" id="c-reset">居中</button>' +
          '<label style="display:flex;align-items:center;gap:4px;font-size:11px;margin-left:6px;cursor:pointer;">' +
            '<input type="checkbox" id="c-weak"' + (state.showWeakEdges ? " checked" : "") + ' /> 显示正文弱引用边' +
          '</label>' +
          (focusNode ? '<button class="btn btn-primary" id="c-detail">查看详情</button>' : '') +
        '</div>' +
        '<svg class="canvas-svg" id="c-svg"></svg>' +
        '<div class="legend">' +
          '<span>━━ 强结构边 (Spec / Plan / UAT / 伞形)</span>' +
          '<span>- - 弱引用边 (正文提及)</span>' +
          '<span>滚轮缩放 · 拖拽平移 · 点击节点切换聚焦</span>' +
        '</div>' +
      '</div>' +
    '</div>';

  el.querySelectorAll(".canvas-item").forEach(b => b.onclick = () => {
    state.focusId = b.dataset.id;
    state.panX = 0; state.panY = 0; state.zoom = 1;
    renderCanvas(nodes);
  });
  document.getElementById("c-zoom-in").onclick = () => { state.zoom = Math.min(2.2, state.zoom * 1.15); applyCanvasTransform(); };
  document.getElementById("c-zoom-out").onclick = () => { state.zoom = Math.max(0.45, state.zoom / 1.15); applyCanvasTransform(); };
  document.getElementById("c-reset").onclick = () => { state.zoom = 1; state.panX = 0; state.panY = 0; applyCanvasTransform(); };
  document.getElementById("c-weak").onchange = e => { state.showWeakEdges = e.target.checked; renderCanvas(nodes); };
  const detailBtn = document.getElementById("c-detail");
  if (detailBtn && focusNode) detailBtn.onclick = () => openDrawer(focusNode.id);

  drawEgoGraph(focusNode);
}

function drawEgoGraph(center) {
  const svg = document.getElementById("c-svg");
  if (!svg || !center) return;
  const W = svg.clientWidth || 920;
  const H = svg.clientHeight || 560;
  svg.setAttribute("viewBox", "0 0 " + W + " " + H);

  // Build ego graph (left: related REQs, center: REQ, right: Spec/Plans/Reviews/UATs)
  const gNodes = [];
  const gEdges = [];
  const cx = W / 2, cy = H / 2;
  gNodes.push({ id: center.id, label: center.id, sub: center.title.slice(0, 22), kind: "center", x: cx, y: cy, w: 210, h: 66, color: "#2563eb", stage: center.effectiveStage, clickableReq: center.id });

  // Direct doc/UAT nodes on right column
  const rightItems = [];
  if (center.specPath) rightItems.push({ id: center.specPath, label: "主 Spec", sub: center.specPath.split("/").pop(), kind: "doc", color: "#0d9488", path: center.specPath });
  for (const p of (center.planPaths || []).slice(0, 3)) rightItems.push({ id: p, label: "Plan", sub: p.split("/").pop(), kind: "doc", color: "#0891b2", path: p });
  for (const r of (center.reviewPaths || []).slice(0, 3)) rightItems.push({ id: r, label: "Review", sub: r.split("/").pop(), kind: "doc", color: "#64748b", path: r });
  for (const u of (center.uatSuites || []).slice(0, 4)) rightItems.push({
    id: u.suiteId, label: "UAT · " + u.verdict, sub: u.suiteId, kind: "uat",
    color: u.verdict === "PASS" || u.verdict.startsWith("PASS ") ? "#059669" : (u.verdict === "FAIL" || u.verdict === "NOT PASS" ? "#dc2626" : "#d97706"),
  });

  const rStep = Math.max(66, Math.min(84, (H - 110) / Math.max(rightItems.length, 1)));
  const rStart = cy - ((rightItems.length - 1) * rStep) / 2;
  rightItems.forEach((item, i) => {
    const nx = cx + 275;
    const ny = rStart + i * rStep;
    gNodes.push({ ...item, x: nx, y: ny, w: 210, h: 52 });
    gEdges.push({ x1: cx + 105, y1: cy, x2: nx - 105, y2: ny, label: item.label.split(" ")[0], strength: "strong", color: item.color });
  });

  // Related REQ nodes on left column
  const relMap = new Map();
  for (const e of GRAPH.edges) {
    if (!state.showWeakEdges && e.strength === "weak") continue;
    if (e.from === center.id && nodeById.has(e.to)) {
      if (!relMap.has(e.to)) relMap.set(e.to, { id: e.to, kind: e.kind, strength: e.strength });
    } else if (e.to === center.id && nodeById.has(e.from)) {
      if (!relMap.has(e.from)) relMap.set(e.from, { id: e.from, kind: e.kind, strength: e.strength });
    }
  }
  const leftItems = [...relMap.values()].slice(0, 9);
  const lStep = Math.max(64, Math.min(82, (H - 110) / Math.max(leftItems.length, 1)));
  const lStart = cy - ((leftItems.length - 1) * lStep) / 2;
  leftItems.forEach((rel, i) => {
    const rn = nodeById.get(rel.id);
    const nx = cx - 275;
    const ny = lStart + i * lStep;
    gNodes.push({ id: rn.id, label: rn.id + " · " + rn.effectiveStage, sub: rn.title.slice(0, 18), kind: "req", x: nx, y: ny, w: 195, h: 52, color: "#7c3aed", clickableReq: rn.id });
    gEdges.push({ x1: nx + 98, y1: ny, x2: cx - 105, y2: cy, label: rel.kind, strength: rel.strength, color: rel.strength === "strong" ? "#7c3aed" : "#94a3b8" });
  });

  const parts = [];
  parts.push('<g id="c-viewport">');
  for (const e of gEdges) {
    const mx = (e.x1 + e.x2) / 2;
    const dash = e.strength === "weak" ? ' stroke-dasharray="5,4"' : "";
    parts.push('<path d="M ' + e.x1 + ' ' + e.y1 + ' C ' + mx + ' ' + e.y1 + ', ' + mx + ' ' + e.y2 + ', ' + e.x2 + ' ' + e.y2 + '" fill="none" stroke="' + e.color + '" stroke-opacity="' + (e.strength === "weak" ? "0.6" : "0.85") + '" stroke-width="' + (e.strength === "weak" ? "1.3" : "2") + '"' + dash + ' />');
  }
  for (const n of gNodes) {
    const x = n.x - n.w / 2, y = n.y - n.h / 2;
    const stroke = n.kind === "center" ? "#1d4ed8" : "#e2e8f0";
    const fill = n.kind === "center" ? "#eff6ff" : "#ffffff";
    const dataAttr = n.clickableReq ? ' data-req="' + esc(n.clickableReq) + '"' : (n.path ? ' data-path="' + esc(n.path) + '"' : "");
    parts.push(
      '<g class="gnode" style="cursor:pointer;"' + dataAttr + '>' +
        '<rect x="' + x + '" y="' + y + '" width="' + n.w + '" height="' + n.h + '" rx="9" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + (n.kind === "center" ? "2.2" : "1.2") + '" />' +
        '<rect x="' + x + '" y="' + y + '" width="5" height="' + n.h + '" rx="2" fill="' + n.color + '" />' +
        '<text x="' + (x + 13) + '" y="' + (y + 21) + '" font-size="11.5" font-weight="700" fill="#0f172a">' + esc(n.label) + '</text>' +
        '<text x="' + (x + 13) + '" y="' + (y + 39) + '" font-size="10.5" fill="#475569">' + esc(n.sub.length > 26 ? n.sub.slice(0, 26) + "…" : n.sub) + '</text>' +
        (n.stage ? '<text x="' + (x + 13) + '" y="' + (y + 55) + '" font-size="10" font-weight="700" fill="#2563eb">' + esc(n.stage) + '</text>' : '') +
      '</g>'
    );
  }
  parts.push('</g>');
  svg.innerHTML = parts.join("");
  applyCanvasTransform();

  svg.querySelectorAll(".gnode").forEach(g => {
    g.onclick = e => {
      e.stopPropagation();
      if (g.dataset.req) {
        if (g.dataset.req === state.focusId) openDrawer(g.dataset.req);
        else { state.focusId = g.dataset.req; state.panX = 0; state.panY = 0; renderCanvas(getFilteredNodes()); }
      } else if (g.dataset.path) {
        const url = docUrl(g.dataset.path);
        if (isGithubMode()) window.open(url, "_blank", "noopener,noreferrer");
        else window.location.href = url;
      }
    };
  });

  // Pan & zoom
  let dragging = false, sx = 0, sy = 0, spx = 0, spy = 0;
  svg.onmousedown = e => { dragging = true; sx = e.clientX; sy = e.clientY; spx = state.panX; spy = state.panY; };
  window.onmousemove = e => { if (!dragging) return; state.panX = spx + (e.clientX - sx); state.panY = spy + (e.clientY - sy); applyCanvasTransform(); };
  window.onmouseup = () => { dragging = false; };
  svg.onwheel = e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    state.zoom = Math.max(0.45, Math.min(2.2, state.zoom * factor));
    applyCanvasTransform();
  };
}

function applyCanvasTransform() {
  const vp = document.getElementById("c-viewport");
  const lbl = document.getElementById("c-zoom-lbl");
  if (vp) vp.setAttribute("transform", "translate(" + state.panX + "," + state.panY + ") scale(" + state.zoom + ")");
  if (lbl) lbl.textContent = Math.round(state.zoom * 100) + "%";
}

function renderWatchlist() {
  const el = document.getElementById("view-watchlist");
  const gaps = GRAPH.gaps || [];
  const gapHtml = gaps.length === 0
    ? '<div style="color:var(--green);font-weight:600;padding:8px;">无活跃 Gap！</div>'
    : gaps.map(g =>
        '<div class="gap-row ' + (g.severity === "RED" ? "red" : "yellow") + '">' +
          '<div class="gap-top"><span class="badge ' + (g.severity === "RED" ? "b-red" : "b-amber") + '">' + esc(g.severity) + '</span>' +
          '<code>' + esc(g.code) + '</code><span>' + esc(g.item) + '</span></div>' +
          '<div style="color:var(--text-muted);">' + esc(g.detail) + '</div>' +
        '</div>'
      ).join("");

  const stagnant = GRAPH.nodes.filter(n => n.isStagnant);
  const stagHtml = stagnant.length === 0
    ? '<div style="color:var(--green);font-weight:600;padding:8px;">无无去向滞留项。</div>'
    : stagnant.map(n =>
        '<div class="mini-card health-yellow" data-id="' + esc(n.id) + '">' +
          '<div class="mini-top"><span class="req-id">' + esc(n.id) + '</span>' + stageBadge(n.effectiveStage) + '</div>' +
          '<div class="mini-title">' + esc(n.title) + '</div>' +
          '<div class="mini-meta"><span>目标版本: ' + esc(n.targetVersion) + '</span></div>' +
        '</div>'
      ).join("");

  const evGaps = GRAPH.nodes.filter(n => n.s5Audit === "evidence_gap");
  const evHtml = evGaps.length === 0
    ? '<div style="color:var(--green);font-weight:600;padding:8px;">无 S5 证据缺口。</div>'
    : evGaps.map(n =>
        '<div class="mini-card health-red" data-id="' + esc(n.id) + '">' +
          '<div class="mini-top"><span class="req-id">' + esc(n.id) + '</span><span class="badge b-red">S5 证据缺口</span></div>' +
          '<div class="mini-title">' + esc(n.title) + '</div>' +
          '<div class="mini-meta">' + esc(n.uatSuites.map(u => u.suiteId + "=" + u.verdict).join(" · ")) + '</div>' +
        '</div>'
      ).join("");

  const orphans = GRAPH.orphanSpecs || [];
  const orpHtml = orphans.map(o =>
    '<a class="doc-link" href="' + esc(docUrl(o.path)) + '"' + docLinkAttrs() + '>' +
      '<div style="min-width:0;"><div style="font-weight:600;">' + esc(o.title) + '</div><div class="p">' + esc(o.path) + '</div></div>' +
      stageBadge(o.stage === "UNSPECIFIED" ? "S0" : o.stage) +
    '</a>'
  ).join("");

  el.innerHTML =
    '<div class="watch-grid">' +
      '<div class="watch-card"><div class="watch-head"><span>pm:gaps 实时雷达 (' + esc(GRAPH.meta.radarVersion) + ')</span><span class="badge b-red">' + gaps.filter(g => g.severity === "RED").length + ' 红 / ' + gaps.filter(g => g.severity === "YELLOW").length + ' 黄</span></div><div class="watch-body">' + gapHtml + '</div></div>' +
      '<div class="watch-card"><div class="watch-head"><span>S5 证据缺口</span><span class="badge b-red">' + evGaps.length + '</span></div><div class="watch-body">' + evHtml + '</div></div>' +
      '<div class="watch-card"><div class="watch-head"><span>S3 / S4.x 无去向滞留项</span><span class="badge b-amber">' + stagnant.length + '</span></div><div class="watch-body">' + stagHtml + '</div></div>' +
      '<div class="watch-card"><div class="watch-head"><span>docs/specs/ 未挂池文件 (孤立/参考文档)</span><span class="badge b-S0">' + orphans.length + '</span></div><div class="watch-body">' + orpHtml + '</div></div>' +
    '</div>';
  el.querySelectorAll(".mini-card").forEach(c => c.onclick = () => openDrawer(c.dataset.id));
}

function openDrawer(id) {
  const n = nodeById.get(id);
  if (!n) return;
  state.selectedId = id;
  const dom = domainById.get(n.domain);
  document.getElementById("d-badges").innerHTML =
    '<span class="req-id" style="font-size:13px;">' + esc(n.id) + '</span>' +
    stageBadge(n.effectiveStage) +
    (dom ? '<span class="badge b-S0">' + esc(dom.name) + '</span>' : '') +
    (n.health === "red" ? '<span class="badge b-red">红</span>' : n.health === "yellow" ? '<span class="badge b-amber">黄</span>' : n.health === "green" ? '<span class="badge b-green">绿</span>' : '');
  document.getElementById("d-title").textContent = n.title;

  const docs = [];
  if (n.specPath) docs.push({ tag: "主 Spec", path: n.specPath });
  if (n.entryPath) docs.push({ tag: "需求正文", path: n.entryPath });
  for (const p of n.planPaths || []) docs.push({ tag: "Plan", path: p });
  for (const r of n.reviewPaths || []) docs.push({ tag: "Review", path: r });
  docs.push({ tag: "常青需求池", path: n.backlogSource, line: n.backlogLine });

  const uatHtml = (n.uatSuites || []).length === 0
    ? '<div style="color:var(--text-subtle);font-size:12px;">测试台暂无挂接套件 (not_registered)</div>'
    : n.uatSuites.map(u => {
        const cls = (u.verdict === "PASS" || u.verdict.startsWith("PASS ")) ? "b-green" : (u.verdict === "FAIL" || u.verdict === "NOT PASS" ? "b-red" : "b-amber");
        return '<div class="gap-row" style="margin-bottom:6px;">' +
          '<div class="gap-top"><code style="font-size:11px;">' + esc(u.suiteId) + '</code><span class="badge ' + cls + '">' + esc(u.verdict) + '</span><span class="badge b-S0">' + esc(u.tier) + '</span></div>' +
          '<div style="color:var(--text-muted);font-size:11px;">' + esc(u.summary) + '</div>' +
        '</div>';
      }).join("");

  const body = document.getElementById("drawer-body");
  body.innerHTML =
    '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
      '<button class="btn btn-primary" id="d-focus-btn">在依赖拓扑中聚焦</button>' +
      '<button class="btn" id="d-copy-id">复制 ' + esc(n.id) + '</button>' +
      (n.specPath ? '<button class="btn" id="d-copy-lint">复制 lint 命令</button>' : '') +
    '</div>' +
    '<div class="drawer-sec"><h3>元数据</h3><div class="kv">' +
      '<div class="k">优先级</div><div>' + esc(n.priority || "—") + '</div>' +
      '<div class="k">类型</div><div>' + esc(n.type || "—") + '</div>' +
      '<div class="k">目标版本</div><div>' + esc(n.targetVersion) + '</div>' +
      '<div class="k">Spec 阶段</div><div>' + esc(n.stageRaw) + (n.effectiveStage !== n.stage ? ' → 看板 ' + esc(n.effectiveStage) : '') + '</div>' +
      '<div class="k">Spec 版本</div><div>' + esc(n.specVersion || "—") + '</div>' +
      (n.archAlign ? '<div class="k">架构对齐</div><div>' + esc(n.archAlign) + '</div>' : '') +
      (n.specStatus ? '<div class="k">头部状态</div><div>' + esc(n.specStatus) + '</div>' : '') +
    '</div></div>' +
    '<div class="drawer-sec"><h3>三台账与文档 (' + (isGithubMode() ? '点击在 GitHub 浏览' : '点击用 VS Code 打开') + ')</h3>' +
      docs.map(d => '<a class="doc-link" href="' + esc(docUrl(d.path, d.line)) + '"' + docLinkAttrs() + '><div style="min-width:0;"><div style="font-weight:600;font-size:11px;color:var(--text-subtle);">' + esc(d.tag) + '</div><div class="p">' + esc(d.path) + (d.line ? ":" + d.line : "") + '</div></div><span style="font-size:11px;color:var(--text-subtle);">↗</span></a>').join("") +
    '</div>' +
    '<div class="drawer-sec"><h3>测试台 (UAT Suites)</h3>' + uatHtml + '</div>' +
    ((n.gaps || []).length ? '<div class="drawer-sec"><h3>活跃 Gap</h3>' + n.gaps.map(g => '<div class="gap-row ' + (g.severity === "RED" ? "red" : "yellow") + '" style="margin-bottom:6px;"><div class="gap-top"><code>' + esc(g.code) + '</code></div><div>' + esc(g.detail) + '</div></div>').join("") + '</div>' : '');

  document.getElementById("d-focus-btn").onclick = () => { closeDrawer(); state.focusId = n.id; switchView("canvas"); };
  document.getElementById("d-copy-id").onclick = () => copyText(n.id, n.id);
  const lintBtn = document.getElementById("d-copy-lint");
  if (lintBtn) lintBtn.onclick = () => copyText("node scripts/lint-spec-docs.mjs --file " + n.specPath, "lint 命令");

  document.getElementById("drawer-mask").classList.add("open");
  document.getElementById("drawer").classList.add("open");
}

function closeDrawer() {
  document.getElementById("drawer-mask").classList.remove("open");
  document.getElementById("drawer").classList.remove("open");
}

initHeaderAndFilters();
render();
</script>
</body>
</html>`;
}

function parseCliArgs(argv) {
  const opts = {
    jsonOut: "inbox/spec-pmo-graph.json",
    htmlOut: "inbox/spec-pmo-canvas.html",
    linkMode: "vscode",
    repoUrl: "",
    gitRef: "main",
    open: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const eqIdx = arg.indexOf("=");
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const inlineVal = eqIdx >= 0 ? arg.slice(eqIdx + 1) : undefined;
    const readVal = () => (inlineVal !== undefined ? inlineVal : argv[++i]);

    if (flag === "--json-out") {
      const v = readVal();
      if (v) opts.jsonOut = v;
    } else if (flag === "--html-out") {
      const v = readVal();
      if (v) opts.htmlOut = v;
    } else if (flag === "--link-mode") {
      const v = readVal();
      if (v === "vscode" || v === "github") opts.linkMode = v;
      else throw new Error(`Invalid --link-mode: ${v} (expected "vscode" or "github")`);
    } else if (flag === "--repo-url") {
      const v = readVal();
      if (v) opts.repoUrl = v;
    } else if (flag === "--ref") {
      const v = readVal();
      if (v) opts.gitRef = v;
    } else if (flag === "--open") {
      opts.open = true;
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.linkMode === "github" && !opts.repoUrl) {
    throw new Error("--repo-url is required when --link-mode=github");
  }
  const graph = buildSpecGraph({
    linkMode: opts.linkMode,
    repoUrl: opts.repoUrl,
    gitRef: opts.gitRef,
  });

  const jsonAbs = path.resolve(ROOT, opts.jsonOut);
  const htmlAbs = path.resolve(ROOT, opts.htmlOut);
  mkdirSync(path.dirname(jsonAbs), { recursive: true });
  mkdirSync(path.dirname(htmlAbs), { recursive: true });

  writeFileSync(jsonAbs, JSON.stringify(graph, null, 2), "utf8");
  writeFileSync(htmlAbs, renderHtml(graph), "utf8");

  console.log(
    `[pm:canvas] Generated (linkMode=${graph.meta.linkMode}):\n` +
    `  JSON: ${opts.jsonOut} (${graph.summary.totalReqs} REQs, ${graph.meta.totalEdges} edges [${graph.meta.strongEdges} strong / ${graph.meta.weakEdges} weak])\n` +
    `  HTML: ${opts.htmlOut}\n` +
    `  Funnel: active=${graph.summary.activeTotal}, S4_WIP=${graph.summary.s4WipTotal}/${graph.meta.globalS4WipLimit}, S5=${graph.summary.stageCounts.S5 ?? 0} (uat=${graph.summary.s5UatBacked}, eng=${graph.summary.s5Eng}, gap=${graph.summary.s5EvidenceGap}), orphans=${graph.summary.orphanSpecCount}`
  );

  if (opts.open) {
    const cmd = process.platform === "darwin" ? "open" : (process.platform === "win32" ? "start" : "xdg-open");
    spawn(cmd, [htmlAbs], { detached: true, stdio: "ignore" }).unref();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
