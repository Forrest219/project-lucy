#!/usr/bin/env node
/**
 * Spec / Plan 文档形态门禁（docs/governance/DEVELOPMENT.md「新增 Spec / Plan 的落盘清单」）。
 *
 * 背景：机器门禁（lint:spec / lint:terminology / lint:ia-boundary）只覆盖机器可判定项
 * （路由 / API / 术语 / 元数据），**不覆盖文档形态**。本脚本补上形态这一层。
 *
 * 规则清单：
 *   index       Spec/Plan 必须被对应索引 README 链接
 *   ds-shape    含「Design System Compliance」小节 ⇒ 必须用规定模板的四段式
 *   term-shape  含「Terminology Compliance」小节 ⇒ 必须含 This feature follows + New terms:
 *   pseudocode  Spec 必须有「核心流程（伪代码）」/「Core Algorithm」，或显式写明伪代码豁免
 *   plan-parts  Plan 必须有 目标 / 开工前置 / 验收 / 完成定义 / 风险 五类小节
 *   metadata    Spec 须有 文档类型·版本·状态；Plan 须有 状态·授权边界·验收
 *   filename    新 Spec / Plan 使用唯一文件名；模块 docs 数字流水号 Spec 已封板
 *   close-layer 新功能 Spec 必须有「闭口层级」，且层级只能是功能合同或发布取证
 *   ds-index    设计系统章节（NN-*.md）必须被 webui/docs/design-system/README.md 链接
 *   ds-meta     设计系统章节头部必须有「版本」「撰写日期」
 *   ds-td-expiry 设计系统临时决策（99-governance.md）：结构、处置历史、历史引用迁移、引用、期限与
 *     差分检查由 scripts/design-decisions.mjs 的 checkDesignDecisions 完成（REQ-0401）。缺治理文件、
 *     缺表、格式错误与差分违规一律阻塞；治理文件违规不因未跟踪或基线豁免降级为 WARN
 *   ds-ref      Design System Compliance 小节引用的 design-system/*.md 必须存在
 *   stale-status 「未执行且不排期」「不可交付 UAT」不得裸写；作废标记必须紧贴该句，且不走基线豁免
 *   interaction-contract 触发的 Spec 须有可解析的交互合同与元素清单，或一份有效豁免。文法见
 *     docs/specs/lucy-20261107-ui-interaction-contract-gate-spec.md。grandfather 名单内的文件，
 *     在没有标记行、且状态行不含「开发授权已获得」时直接通过
 *   inventory-stage 产品线执行总账「跟进状态」须以阶段码｜开头；有主 Spec 链接时与 Spec「阶段」格一致（P1-73 v1.1）
 *   arch-align  头部「架构对齐」字段：引用编号无法在正文定位或框架版本不一致 ⇒ 阻塞；触及总纲
 *     管辖面但缺字段 ⇒ 提示不阻塞（advisories）。裁定台账：docs/governance/arch-decisions.md
 *
 * 存量违规冻结在 docs/governance/spec-plan-doc-baseline.json：**基线只减不增**。
 * 新增违规 → exit 1；基线里已不再违规的条目 → 报 stale（提示可从基线移除），不阻塞。
 *
 * 判定范围按 **git 跟踪状态** 分流（共享工作区纪律）：
 *   - **已跟踪文件**（已提交或已 git add）的基线外违规 ⇒ **阻塞**（exit 1）；
 *   - **未跟踪文件**（尚未 git add 的在途草稿）的基线外违规 ⇒ **只报 WARN，不阻塞**。
 * 理由：共享工作区里，一个会话的在途草稿不该把另一个会话的门禁打成红；但该文件一旦被
 * git add 或提交，同一条违规**立即转为阻塞项**——CI 侧工作树干净、文件均已跟踪，
 * 判定口径与本地一致，规则一点不松。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { checkAlignment } from "./governance/check-alignment.mjs";
import { checkDesignDecisions } from "./design-decisions.mjs";
import { navFile, iaFile, refinementFile } from "../webui/scripts/ia-inventory.mjs";
import { architecture, metadata, catalog, sources, legacyFile } from "./governance/standards.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..");

const SPEC_DIR = "docs/specs";
const PLAN_DIR = "docs/plans";
const ROADMAP_DIR = "docs/roadmap";
const SPEC_INDEX = "docs/README.md";
const PLAN_INDEX = "docs/plans/README.md";
const ROADMAP_INDEX = "docs/roadmap/README.md";
const BASELINE_FILE = "docs/governance/spec-plan-doc-baseline.json";
const GRANDFATHER_FILE = "docs/governance/ui-interaction-contract-grandfather.json";

const SPEC_FILENAME = /^lucy-(\d{8})-([a-z0-9]+(?:-[a-z0-9]+)*)-spec\.md$/;
const PLAN_FILENAME = /^lucy-(\d{8})-([a-z0-9]+(?:-[a-z0-9]+)*)-plan\.md$/;
const NUMBERED_SPEC_BASENAME = /^\d+-.+-spec\.md$/;
const MODULE_DOCS_SKIP = new Set(["docs", "inbox", "node_modules"]);
/** 只拒绝 v0p25、v2p5 这种产品版本段。v8 这类技术专名不在此列。 */
const VERSION_SEGMENT = /^v\d+p\d+$/i;
const CLOSE_LAYER_FIELDS = ["不在本条出口", "本条承诺", "本条出口", "上线关系", "层级"];
const STALE_STATUS_PHRASE = /未执行且不排期|未执行且未排期|不可交付 UAT/g;
const STALE_STATUS_EXTRA = [
  "docs/README.md",
  "docs/plans/README.md",
  "docs/roadmap/README.md",
  "docs/governance/project-overview.md"
];
const STALE_STATUS_PREFIX = /(?:不再写|不构成功能阻断|已作废的?)[「"\s]*$/;
const STALE_STATUS_SUFFIX = /^(?:[」"'*\s。，、；：|（）()]|和|或|并|推出|的现在时|已就地标|已于同日|该句|该记法|这两句|这句|「[^」]{0,24}」)*(?:(?<!未)已?作废|不再写|不得当作现值|不构成功能阻断)/;

const DS_DIR = "webui/docs/design-system";
const DS_CHAPTER = /^\d{2}-.+\.md$/;
const DS_GOVERNANCE = `${DS_DIR}/99-governance.md`;
const DESIGN_DECISION_RULE = /^(?:ds-td-|ds-decision)/;

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

const DS_TEMPLATE_PARTS = [
  { re: /Referenced\s+Specs/i, label: "Referenced Specs" },
  { re: /What\s+This\s+Change\s+Follows/i, label: "What This Change Follows" },
  { re: /Exceptions/i, label: "Exceptions" },
  { re: /Follow-up\s+Needed/i, label: "Follow-up Needed" }
];

/**
 * 状态行英文状态词门禁（DEVELOPMENT.md「状态措辞用中文」；建议书 §3.4）。
 * 词表唯一出处是 DEVELOPMENT.md 该节；本数组与其保持一致，lint:status-vocab 复用本实现。
 * 匹配：先剔除版本段 /[vV]?\d[\w.]*-draft\b/，再大小写敏感＋词边界（两侧非 [A-Za-z]）。
 */
const STATUS_VOCAB_DENY = ["Implemented", "Approved for planning", "Superseded", "Draft", "Ready for Review"];
const VERSION_DRAFT_SEGMENT = /[vV]?\d[\w.]*-draft\b/g;

/** 解析前 60 行内的表格行，返回去空白后的单元格数组列表；非表格行跳过。 */
function headerTableRows(text) {
  const rows = [];
  for (const line of text.split("\n").slice(0, 60)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const parts = trimmed.split("|");
    if (parts[0].trim() === "") parts.shift();
    if (parts.length && parts[parts.length - 1].trim() === "") parts.pop();
    rows.push(parts.map((cell) => cell.trim()));
  }
  return rows;
}

export function collectStatusVocabViolations(relPath, text) {
  const violations = [];
  let statusValue = null;
  for (const cells of headerTableRows(text)) {
    const head = (cells[0] ?? "").replace(/\*/g, "").trim();
    if (head === "Status") {
      violations.push({
        file: relPath,
        rule: "status-vocab",
        message: "头部元数据表头须写「状态」，不写 `Status`（见 DEVELOPMENT.md「状态措辞用中文」）"
      });
      if (statusValue === null && cells.length > 1) statusValue = cells[1];
    } else if (head === "状态" && statusValue === null) {
      statusValue = cells[1] ?? "";
    }
  }
  // 找不到「状态」行 → 跳过本规则，交给 metadata；绝不报缺状态行。
  if (statusValue === null) return violations;
  const scrubbed = statusValue.replace(VERSION_DRAFT_SEGMENT, "");
  for (const term of STATUS_VOCAB_DENY) {
    const re = new RegExp(`(?<![A-Za-z])${term.replace(/ /g, "\\s+")}(?![A-Za-z])`);
    const match = re.exec(scrubbed);
    if (match) {
      violations.push({
        file: relPath,
        rule: "status-vocab",
        message: `「状态」行含英文状态禁用词「${match[0]}」；改用中文状态词（见 DEVELOPMENT.md「状态措辞用中文」）`
      });
    }
  }
  return violations;
}

/**
 * Plan 必备小节。**按语义匹配，不规定确切措辞**——存量 Plan 的标题写法差异很大
 * （「实施步骤」「回滚方案」「交付判定」…），只要覆盖到该语义即算满足。
 */
const PLAN_REQUIRED_PARTS = [
  { re: /目标|目的|概览|概述|Goal|Objective/i, label: "目标" },
  { re: /开工前置|前置条件|前置|开工裁决/, label: "开工前置" },
  { re: /验收|Acceptance|SC-\d/i, label: "验收" },
  { re: /完成定义|交付判定|完成标准|Definition of Done/i, label: "完成定义" },
  { re: /风险|回滚|Risk/i, label: "风险" }
];

function read(relPath) {
  return readFileSync(path.join(repoRoot, relPath), "utf8");
}

function listMarkdown(dirRel) {
  const abs = path.join(repoRoot, dirRel);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort()
    .map((name) => path.posix.join(dirRel, name));
}

/** 递归列出某个模块 docs 目录下的数字流水号 Spec。relDir 使用 posix 分隔。 */
export function listNumberedSpecsUnder(absDir, relDir) {
  const found = [];
  function walk(abs, rel) {
    for (const name of readdirSync(abs)) {
      if (name === "node_modules") continue;
      const absChild = path.join(abs, name);
      const relChild = `${rel}/${name}`;
      if (statSync(absChild).isDirectory()) {
        walk(absChild, relChild);
      } else if (NUMBERED_SPEC_BASENAME.test(name)) {
        found.push(relChild);
      }
    }
  }
  if (existsSync(absDir) && statSync(absDir).isDirectory()) walk(absDir, relDir);
  return found.sort();
}

function listNumberedModuleSpecs() {
  const found = [];
  for (const name of readdirSync(repoRoot)) {
    if (MODULE_DOCS_SKIP.has(name) || name.startsWith(".")) continue;
    const abs = path.join(repoRoot, name, "docs");
    if (!existsSync(abs) || !statSync(abs).isDirectory()) continue;
    found.push(...listNumberedSpecsUnder(abs, `${name}/docs`));
  }
  return found.sort();
}

function isNumberedModuleSpec(relPath) {
  const normalized = relPath.split(path.sep).join("/");
  if (normalized.startsWith("docs/")) return false;
  const base = path.posix.basename(normalized);
  if (!NUMBERED_SPEC_BASENAME.test(base)) return false;
  return /(?:^|\/)[^/]+\/docs\/(?:[^/]+\/)*\d+-.+-spec\.md$/.test(normalized);
}

function isYyyymmdd(value) {
  if (!/^\d{8}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  return year >= 2020 && year <= 2099 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

function versionSegment(slug) {
  return slug.split("-").find((part) => VERSION_SEGMENT.test(part)) ?? null;
}

/** 文件名身份。规范见 DEVELOPMENT.md「功能闭口与发布取证」。 */
export function collectFilenameViolation(relPath) {
  const base = path.posix.basename(relPath);
  if (relPath.startsWith(`${SPEC_DIR}/`)) {
    const match = SPEC_FILENAME.exec(base);
    if (!match || !isYyyymmdd(match[1])) {
      return {
        file: relPath,
        rule: "filename",
        message: "Spec 文件名必须是 lucy-YYYYMMDD-<slug>-spec.md；slug 只用小写字母、数字和连字符，版本写在头部"
      };
    }
    const version = versionSegment(match[2]);
    if (version) {
      return {
        file: relPath,
        rule: "filename",
        message: `Spec 文件名不得包含版本段「${version}」；版本写在头部`
      };
    }
    return null;
  }
  if (relPath.startsWith(`${PLAN_DIR}/`)) {
    const match = PLAN_FILENAME.exec(base);
    if (!match || !isYyyymmdd(match[1])) {
      return {
        file: relPath,
        rule: "filename",
        message: "Plan 文件名必须是 lucy-YYYYMMDD-<slug>-plan.md，且与对应 Spec 的 lucy-YYYYMMDD-<slug> 相同"
      };
    }
    const version = versionSegment(match[2]);
    if (version) {
      return {
        file: relPath,
        rule: "filename",
        message: `Plan 文件名不得包含版本段「${version}」；版本写在头部`
      };
    }
    return null;
  }
  if (isNumberedModuleSpec(relPath)) {
    return {
      file: relPath,
      rule: "filename",
      message: "模块 docs 的数字流水号 Spec 已封板（含子目录、一位及以上数字）；新产品 Spec 只写 docs/specs/lucy-YYYYMMDD-<slug>-spec.md"
    };
  }
  return null;
}

function sectionBody(text, titlePattern) {
  const lines = text.split("\n");
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^(#{2,4})\s+(.+)$/.exec(lines[i]);
    if (!match) continue;
    const title = match[2].trim();
    if (start === -1 && titlePattern.test(title)) {
      start = i + 1;
      level = match[1].length;
      continue;
    }
    if (start !== -1 && match[1].length <= level) return lines.slice(start, i).join("\n");
  }
  return start === -1 ? null : lines.slice(start).join("\n");
}

function parseCloseLayerField(line) {
  const trimmed = line.trim().replace(/^[-*]\s+/, "");
  for (const name of CLOSE_LAYER_FIELDS) {
    const match = new RegExp(`^${name}\\s*[:：]\\s*(.*)$`).exec(trimmed);
    if (!match) continue;
    return { name, value: match[1].trim() };
  }
  return null;
}

function phraseIsVoided(line, index, length) {
  const before = line.slice(Math.max(0, index - 24), index);
  if (STALE_STATUS_PREFIX.test(before)) return true;
  const after = line.slice(index + length, index + length + 80);
  return STALE_STATUS_SUFFIX.test(after);
}

export function collectStaleStatusViolations(relPath, text) {
  const violations = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    STALE_STATUS_PHRASE.lastIndex = 0;
    let bare = false;
    for (const match of lines[i].matchAll(STALE_STATUS_PHRASE)) {
      if (phraseIsVoided(lines[i], match.index, match[0].length)) continue;
      bare = true;
      break;
    }
    if (!bare) continue;
    violations.push({
      file: relPath,
      rule: "stale-status",
      message: `第 ${i + 1} 行把已作废的状态写成现值。作废标记必须紧贴「未执行且不排期」或「不可交付 UAT」：紧前写不再写、不构成功能阻断，或紧后写已作废、不再写、不得当作现值、不构成功能阻断。「未作废」和同一行里另一件事的「作废」不算。现行状态只读 Spec 头部。`
    });
  }
  return violations;
}

function collectCloseLayerViolations(relPath, text) {
  const body = sectionBody(text, /闭口层级$/);
  if (body === null) {
    return [{ file: relPath, rule: "close-layer", message: "Spec 缺少「闭口层级」小节" }];
  }
  const fields = new Map();
  for (const line of body.split("\n")) {
    const parsed = parseCloseLayerField(line);
    if (!parsed) continue;
    if (!fields.has(parsed.name)) fields.set(parsed.name, []);
    fields.get(parsed.name).push(parsed.value);
  }
  const violations = [];
  const missing = [];
  for (const name of ["层级", "本条承诺", "本条出口", "不在本条出口"]) {
    const values = fields.get(name) ?? [];
    if (values.length !== 1 || values[0] === "") missing.push(name);
  }
  if (missing.length) {
    violations.push({
      file: relPath,
      rule: "close-layer",
      message: `「闭口层级」缺少或为空：${missing.join("、")}`
    });
  }
  const layerValues = (fields.get("层级") ?? []).filter((value) => value !== "");
  const uniqueLayer = [...new Set(layerValues)];
  const layerOk = uniqueLayer.length === 1 && (uniqueLayer[0] === "功能合同" || uniqueLayer[0] === "发布取证");
  if (layerValues.length > 0 && !layerOk) {
    violations.push({
      file: relPath,
      rule: "close-layer",
      message: "「闭口层级」的层级只能是「功能合同」或「发布取证」之一"
    });
  }
  return violations;
}

function headings(text) {
  return [...text.matchAll(/^(#{2,4})\s+(.+)$/gm)].map((m) => ({
    level: m[1].length,
    title: m[2].trim()
  }));
}

function linkedBasenames(indexRel) {
  const abs = path.join(repoRoot, indexRel);
  if (!existsSync(abs)) return new Set();
  const text = readFileSync(abs, "utf8");
  return new Set(
    [...text.matchAll(/\]\(([^)#]+\.md)\)/g)].map((m) => path.basename(m[1]))
  );
}

/** 文档头部元数据表（前 60 行）里是否出现某个字段名。 */
function headerHas(text, field) {
  const head = text.split("\n").slice(0, 60).join("\n");
  return new RegExp(`\\|\\s*\\*{0,2}[^|]*${field}`).test(head);
}

const ARCH_GOVERNED_MARKER =
  /\btools\/list\b|serverInfo|Resource URI|ToolRegistry|AUTH-\d{1,2}|ADR-\d{1,2}|权限总纲|MCP 能力体系总纲|治理面统一架构|\boriginLayer\b|AbsoluteDeny/i;

/** Standalone API for fixture callers. Bulk checks build a shared catalog once. */
export function collectArchAlignViolations(relPath, text) {
  const index = catalog(read);
  return [...index.errors, ...architecture(relPath, metadata(text), index).errors];
}

/**
 * 触及总纲管辖面但头部缺「架构对齐」字段 ⇒ 提示（不阻塞、不入基线）。
 * 机器只能提示“可能相关”，最终是否涉管由评审按 DEVELOPMENT 第 24 条人工核对。
 */
export function collectArchAlignAdvisories(relPath, text) {
  if (metadata(text).has("架构对齐")) return [];
  if (!ARCH_GOVERNED_MARKER.test(text)) return [];
  return [{
    file: relPath,
    rule: "arch-align",
    message: "正文触及总纲管辖面（MCP 协议面／权限授权／治理面），但头部缺少「架构对齐」字段；请按 docs/governance/DEVELOPMENT.md 落盘清单第 24 条登记"
  }];
}

/** 收集单个文档的形态违规。 */
export function collectDocViolations(relPath, text, bulk = false) {
  const violations = [];
  const isSpec = relPath.startsWith(`${SPEC_DIR}/`);
  const hs = headings(text);
  const filenameViolation = collectFilenameViolation(relPath);
  if (filenameViolation) violations.push(filenameViolation);

  if (isSpec) {
    violations.push(...collectCloseLayerViolations(relPath, text));
    const hasPseudo = hs.some((h) => /核心流程（伪代码）/.test(h.title) || /Core Algorithm/i.test(h.title));
    const hasExemption = /伪代码(豁免|不适用|不触发)/.test(text);
    if (!hasPseudo && !hasExemption) {
      violations.push({ file: relPath, rule: "pseudocode", message: "Spec 缺少「核心流程（伪代码）」/「Core Algorithm」小节，也没有写明伪代码豁免" });
    }
    if (!headerHas(text, "文档类型|版本") || !headerHas(text, "状态")) {
      violations.push({ file: relPath, rule: "metadata", message: "Spec 头部元数据缺少「文档类型 / 版本」或「状态」" });
    }
  } else {
    const titles = hs.map((h) => h.title).join("\n");
    for (const part of PLAN_REQUIRED_PARTS) {
      if (!part.re.test(titles)) {
        violations.push({ file: relPath, rule: "plan-parts", message: `Plan 缺少「${part.label}」类小节` });
      }
    }
    if (!headerHas(text, "状态") || !headerHas(text, "授权边界") || !headerHas(text, "验收")) {
      violations.push({ file: relPath, rule: "metadata", message: "Plan 头部元数据缺少「状态」「授权边界」或「验收」" });
    }
  }

  const dsHeading = hs.find((h) => /Design System Compliance/i.test(h.title));
  if (dsHeading) {
    const dsIndex = hs.indexOf(dsHeading);
    const sub = hs.slice(dsIndex + 1).filter((h) => h.level > dsHeading.level);
    const subTitles = sub.map((h) => h.title).join("\n");
    for (const part of DS_TEMPLATE_PARTS) {
      if (!part.re.test(subTitles)) {
        violations.push({ file: relPath, rule: "ds-shape", message: `Design System Compliance 缺少规定模板子段「${part.label}」` });
      }
    }
  }

  if (dsHeading) {
    const body = sectionBody(text, /Design System Compliance/i) ?? "";
    const seen = new Set();
    for (const m of body.matchAll(/design-system\/([A-Za-z0-9_.-]+\.md)/g)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      if (!existsSync(path.join(repoRoot, DS_DIR, m[1]))) {
        violations.push({ file: relPath, rule: "ds-ref", message: `Design System Compliance 引用的章节不存在：design-system/${m[1]}` });
      }
    }
  }

  violations.push(...collectStaleStatusViolations(relPath, text));
  violations.push(...collectStatusVocabViolations(relPath, text));
  if (!bulk) violations.push(...collectArchAlignViolations(relPath, text));

  if (hs.some((h) => /Terminology Compliance/i.test(h.title))) {
    if (!/This feature follows/.test(text)) {
      violations.push({ file: relPath, rule: "term-shape", message: "Terminology Compliance 缺少 This feature follows 句式" });
    }
    if (!/New terms:/.test(text)) {
      violations.push({ file: relPath, rule: "term-shape", message: "Terminology Compliance 缺少 New terms: 字段" });
    }
  }

  return violations;
}

/** 路线图／方向／作战进度板（docs/roadmap/）：检元数据、中文状态词、作废句；不强制 -plan.md 后缀与五段施工小节。 */
export function collectRoadmapViolations(relPath, text) {
  const violations = [];
  if (!headerHas(text, "状态") || !headerHas(text, "授权边界")) {
    violations.push({
      file: relPath,
      rule: "metadata",
      message: "Roadmap／方向／进度板文档头部元数据缺少「状态」或「授权边界」"
    });
  }
  violations.push(...collectStaleStatusViolations(relPath, text));
  violations.push(...collectStatusVocabViolations(relPath, text));
  return violations;
}

export function loadBaseline() {
  if (!existsSync(path.join(repoRoot, BASELINE_FILE))) return { entries: [] };
  try {
    const parsed = JSON.parse(read(BASELINE_FILE));
    const entries = Array.isArray(parsed) ? parsed : parsed.entries ?? [];
    return { entries, raw: parsed };
  } catch {
    return { entries: [] };
  }
}

/**
 * 取 git 已跟踪文件集合（含**已暂存**的新增文件）。
 * 返回 null = 无法判定（例如不在 git 仓库内 / git 不可用）→ 调用方按「已跟踪」保守处理。
 */
export function loadTrackedFiles() {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], {
      cwd: repoRoot,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024
    });
    return new Set(out.split("\0").filter(Boolean));
  } catch {
    return null;
  }
}

/**
 * 把违规按基线分类：
 *   - 基线内 → 不报（`stale-status` 除外，这条永不豁免）；
 *   - 基线外且**已跟踪** → blocking（exit 1）；
 *   - 基线外且**未跟踪** → warnings（只提醒，不阻塞共享工作区）；
 *   - 基线里已不再违规的条目 → stale。
 *
 * trackedFiles 传 null 时一律按「已跟踪」处理（保守：宁可阻塞，不可漏报）。
 */
export function classifyViolations(violations, baselineEntries, trackedFiles = null) {
  const baselineKeys = new Set(baselineEntries.map((e) => `${e.file}::${e.rule}`));
  const currentKeys = new Set(violations.map((v) => `${v.file}::${v.rule}`));
  const blocking = [];
  const warnings = [];
  // 设计决策（99-governance.md）违规始终阻塞：不走基线豁免，也不因文件未跟踪降级为 WARN。
  const alwaysBlocking = (v) =>
    v.alwaysBlocking === true || DESIGN_DECISION_RULE.test(v.rule) || v.file === DS_GOVERNANCE;
  for (const v of violations) {
    if (!/^(?:stale-status|alignment|arch-|ia-inventory)/.test(v.rule) && !alwaysBlocking(v) && baselineKeys.has(`${v.file}::${v.rule}`)) continue;
    const tracked = ["arch-source","alignment-history","ia-inventory"].includes(v.rule) || alwaysBlocking(v) || trackedFiles === null ? true : trackedFiles.has(v.file);
    if (tracked) blocking.push(v);
    else warnings.push(v);
  }
  return {
    blocking,
    warnings,
    stale: baselineEntries.filter((e) => !currentKeys.has(`${e.file}::${e.rule}`))
  };
}

/**
 * 设计系统临时决策（99-governance.md）的完整检查入口：结构、引用、期限、处置历史与差分。
 * 实现在 scripts/design-decisions.mjs（固定接口 checkDesignDecisions，REQ-0401）。
 * 结果始终 fail-closed：缺治理文件、抛错或返回结构不合法都转为阻塞违规，并标记 alwaysBlocking，
 * 不因文件未跟踪或基线豁免被降级。
 */
export function evaluateDesignDecisions({ root = repoRoot, today = todayUtc(), env = process.env, staticOnly = false } = {}) {
  const failClosed = (message) => ({
    violations: [{ file: DS_GOVERNANCE, rule: "ds-decision", message, alwaysBlocking: true }],
    notes: []
  });
  if (!existsSync(path.join(root, DS_GOVERNANCE))) {
    return failClosed("设计系统治理文件缺失：webui/docs/design-system/99-governance.md");
  }
  let result;
  try {
    result = checkDesignDecisions({ root, today, env, staticOnly });
  } catch (error) {
    const detail = error && error.message ? error.message : String(error);
    return failClosed(`设计决策检查无法完成（缺文件、格式错误或基线不可用）：${detail}`);
  }
  if (!result || !Array.isArray(result.violations)) {
    return failClosed("设计决策检查未返回合法的 violations 数组");
  }
  return {
    violations: result.violations.map((item) => ({
      file: item?.file || DS_GOVERNANCE,
      rule: item?.rule || "ds-decision",
      message: item?.message ?? "",
      alwaysBlocking: true
    })),
    notes: Array.isArray(result.notes) ? result.notes.map((note) => String(note)) : []
  };
}

/**
 * 设计系统自身的仓库级检查（索引、头部、临时决策）。root、today、options 仅供测试注入。
 * 默认包含设计决策静态检查（正式模式才带差分）；全量 scanRepo 另行调用
 * evaluateDesignDecisions 以带上环境差分，并传 skipDesignDecisions 避免重复。
 */
export function collectDesignSystemViolations(root = repoRoot, today = todayUtc(), options = {}) {
  const violations = [];
  const dsAbs = path.join(root, DS_DIR);
  const readmeRel = `${DS_DIR}/README.md`;
  const readmePath = path.join(root, readmeRel);
  const readme = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const chapters = existsSync(dsAbs) ? readdirSync(dsAbs).filter((n) => DS_CHAPTER.test(n)).sort() : [];
  for (const name of chapters) {
    const rel = `${DS_DIR}/${name}`;
    if (!readme.includes(`\`${name}\``) && !readme.includes(`](${name})`)) {
      violations.push({ file: rel, rule: "ds-index", message: `设计系统章节未被 ${readmeRel} 链接` });
    }
    const text = readFileSync(path.join(dsAbs, name), "utf8");
    if (!headerHas(text, "版本") || !headerHas(text, "撰写日期")) {
      violations.push({ file: rel, rule: "ds-meta", message: "设计系统章节头部缺少「版本」或「撰写日期」" });
    }
  }
  if (!options.skipDesignDecisions) {
    const env = options.env ?? process.env;
    const staticOnly = options.staticOnly ?? env.LUCY_TD_MODE !== "formal";
    violations.push(...evaluateDesignDecisions({ root, today, env, staticOnly }).violations);
  }
  return violations;
}

/** 全量扫描：返回 { violations, blocking, stale, baseline, scanned }。 */
export function scanRepo() {
  const specFiles = listMarkdown(SPEC_DIR);
  const planFiles = listMarkdown(PLAN_DIR);
  const roadmapFiles = listMarkdown(ROADMAP_DIR);
  const webuiNumbered = listNumberedModuleSpecs();
  const specIndex = linkedBasenames(SPEC_INDEX);
  const planIndex = linkedBasenames(PLAN_INDEX);
  const roadmapIndex = linkedBasenames(ROADMAP_INDEX);

  const violations = [];
  const advisories = [];
  const grandfatherFiles = loadGrandfatherFiles();
  const funnelGrandfatherFiles = loadFunnelGrandfatherFiles();
  const registeredRoutes = loadRegisteredRoutes();
  for (const relPath of webuiNumbered) {
    const filenameViolation = collectFilenameViolation(relPath);
    if (filenameViolation) violations.push(filenameViolation);
  }
  for (const relPath of [...specFiles, ...planFiles]) {
    const text = read(relPath);
    const isSpec = relPath.startsWith(`${SPEC_DIR}/`);
    const indexSet = isSpec ? specIndex : planIndex;
    if (!indexSet.has(path.basename(relPath))) {
      violations.push({
        file: relPath,
        rule: "index",
        message: `${isSpec ? "Spec" : "Plan"} 未被 ${isSpec ? SPEC_INDEX : PLAN_INDEX} 索引登记`
      });
    }
    violations.push(...collectDocViolations(relPath, text, true));
    advisories.push(...collectArchAlignAdvisories(relPath, text));
    if (isSpec) {
      const planRel = path.posix.join(PLAN_DIR, path.posix.basename(relPath).replace(/-spec\.md$/, "-plan.md"));
      const planText = existsSync(path.join(repoRoot, planRel)) ? read(planRel) : null;
      violations.push(...checkInteractionContract(relPath, text, planText, { grandfatherFiles, registeredRoutes }));
      violations.push(...checkStatusFunnel(relPath, text, planText, { grandfatherFiles: funnelGrandfatherFiles }));
    }
  }
  for (const relPath of roadmapFiles) {
    const text = read(relPath);
    if (!roadmapIndex.has(path.basename(relPath))) {
      violations.push({
        file: relPath,
        rule: "index",
        message: `Roadmap 文档未被 ${ROADMAP_INDEX} 索引登记`
      });
    }
    violations.push(...collectRoadmapViolations(relPath, text));
  }
  violations.push(...checkInventoryStageMirror());
  violations.push(...checkBacklogEntryIntegrity());
  const governanceBacklogFiles = ["docs/backlog/README.md", "docs/backlog/archive.md"];
  const releasesDir = path.join(repoRoot, "docs/releases");
  if (existsSync(releasesDir)) {
    for (const name of readdirSync(releasesDir).filter((item) => /^v.+-scope\.md$/.test(item)).sort()) {
      governanceBacklogFiles.push(path.posix.join("docs/releases", name));
    }
  }
  for (const relPath of governanceBacklogFiles) {
    if (!existsSync(path.join(repoRoot, relPath))) continue;
    const text = read(relPath);
    if (!headerHas(text, "文档类型|版本") || !headerHas(text, "状态") || !headerHas(text, "授权边界")) {
      violations.push({
        file: relPath,
        rule: "metadata",
        message: "常青需求池／发版范围单头部元数据缺少「文档类型 / 版本」「状态」或「授权边界」"
      });
    }
    violations.push(...collectStatusVocabViolations(relPath, text));
    violations.push(...collectStaleStatusViolations(relPath, text));
  }
  const today = todayUtc();
  const designDecisions = evaluateDesignDecisions({ root: repoRoot, today, env: process.env, staticOnly: false });
  violations.push(...designDecisions.violations);
  violations.push(...collectDesignSystemViolations(repoRoot, today, { skipDesignDecisions: true }));
  for (const relPath of STALE_STATUS_EXTRA) {
    if (!existsSync(path.join(repoRoot, relPath))) continue;
    violations.push(...collectStaleStatusViolations(relPath, read(relPath)));
  }
  const reviewsDir = path.join(repoRoot, "docs/reviews");
  if (existsSync(reviewsDir)) {
    for (const name of readdirSync(reviewsDir).filter((item) => item.endsWith(".md")).sort()) {
      const relPath = path.posix.join("docs/reviews", name);
      violations.push(...collectStaleStatusViolations(relPath, read(relPath)));
    }
  }

  const baseline = loadBaseline();
  const trackedFiles = loadTrackedFiles();
  const alignment = checkAlignment(repoRoot, [...specFiles,...planFiles,...roadmapFiles], trackedFiles);
  violations.push(...alignment.errors);
  const { blocking, warnings, stale } = classifyViolations(violations, baseline.entries, trackedFiles);

  return {
    violations,
    blocking,
    warnings,
    advisories,
    stale,
    notes: designDecisions.notes,
    baseline,
    trackedFiles,
    report: alignment.report,
    scanned: specFiles.length + planFiles.length + roadmapFiles.length + webuiNumbered.length
  };
}

/**
 * 单文件严格校验（供 --file 与 PostToolUse 钩子使用）：
 * 不按 git ls-files 降级未跟踪文件，新建草稿只要违规即返回 blocking，消灭「未跟踪假绿」。
 */
export function lintSingleFile(inputPath) {
  const abs = path.isAbsolute(inputPath) ? inputPath : path.resolve(repoRoot, inputPath);
  const relPath = path.relative(repoRoot, abs).split(path.sep).join("/");
  const baseline = loadBaseline();
  const requiredInput = [navFile, iaFile, refinementFile, legacyFile, ...Object.values(sources)].includes(relPath);
  if (relPath === DS_GOVERNANCE && !existsSync(abs)) {
    const missing = {
      file: relPath,
      rule: "ds-decision",
      message: "设计系统治理文件缺失，请恢复 webui/docs/design-system/99-governance.md 后再检查",
      alwaysBlocking: true
    };
    return { violations: [missing], blocking: [missing], warnings: [], advisories: [], stale: [], notes: [], baseline, scanned: 0 };
  }
  if (requiredInput && !existsSync(abs)) {
    const missing = {file: relPath, rule: "alignment", message: "必需输入缺失，请恢复后再检查"};
    return {violations:[missing], blocking:[missing], warnings:[], advisories:[], stale:[], notes:[], baseline, scanned:0};
  }
  if (!existsSync(abs) || (!relPath.endsWith(".md") && !requiredInput) || relPath.startsWith("..")) {
    return { violations: [], blocking: [], warnings: [], advisories: [], stale: [], notes: [], baseline, scanned: 0 };
  }
  const text = readFileSync(abs, "utf8");
  const base = path.posix.basename(relPath);
  const violations = [];
  const advisories = [];
  const notes = [];
  if (relPath.startsWith(`${SPEC_DIR}/`) && base !== "README.md") {
    const specIndex = linkedBasenames(SPEC_INDEX);
    if (!specIndex.has(base)) {
      violations.push({ file: relPath, rule: "index", message: `Spec 未被 ${SPEC_INDEX} 索引登记` });
    }
    violations.push(...collectDocViolations(relPath, text, true));
    advisories.push(...collectArchAlignAdvisories(relPath, text));
    const planRel = path.posix.join(PLAN_DIR, base.replace(/-spec\.md$/, "-plan.md"));
    const planText = existsSync(path.join(repoRoot, planRel)) ? read(planRel) : null;
    violations.push(...checkInteractionContract(relPath, text, planText, {
      grandfatherFiles: loadGrandfatherFiles(),
      registeredRoutes: loadRegisteredRoutes()
    }));
    violations.push(...checkStatusFunnel(relPath, text, planText, {
      grandfatherFiles: loadFunnelGrandfatherFiles()
    }));
  } else if (relPath.startsWith(`${PLAN_DIR}/`) && base !== "README.md") {
    const planIndex = linkedBasenames(PLAN_INDEX);
    if (!planIndex.has(base)) {
      violations.push({ file: relPath, rule: "index", message: `Plan 未被 ${PLAN_INDEX} 索引登记` });
    }
    violations.push(...collectDocViolations(relPath, text, true));
    advisories.push(...collectArchAlignAdvisories(relPath, text));
  } else if (relPath.startsWith(`${ROADMAP_DIR}/`) && base !== "README.md") {
    const roadmapIndex = linkedBasenames(ROADMAP_INDEX);
    if (!roadmapIndex.has(base)) {
      violations.push({ file: relPath, rule: "index", message: `Roadmap 文档未被 ${ROADMAP_INDEX} 索引登记` });
    }
    violations.push(...collectRoadmapViolations(relPath, text));
  } else if (isNumberedModuleSpec(relPath)) {
    const fv = collectFilenameViolation(relPath);
    if (fv) violations.push(fv);
  } else if (
    relPath === "docs/backlog/README.md" ||
    relPath === "docs/backlog/archive.md" ||
    /^docs\/releases\/v.+-scope\.md$/.test(relPath)
  ) {
    if (!headerHas(text, "文档类型|版本") || !headerHas(text, "状态") || !headerHas(text, "授权边界")) {
      violations.push({
        file: relPath,
        rule: "metadata",
        message: "常青需求池／发版范围单头部元数据缺少「文档类型 / 版本」「状态」或「授权边界」"
      });
    }
    violations.push(...collectStatusVocabViolations(relPath, text));
    violations.push(...collectStaleStatusViolations(relPath, text));
  } else if (STALE_STATUS_EXTRA.includes(relPath) || relPath.startsWith("docs/reviews/")) {
    violations.push(...collectStaleStatusViolations(relPath, text));
  } else if (relPath === DS_GOVERNANCE) {
    // 单文件 --file 指向治理文件也须检查结构、引用和当日期限；正式模式不得降级到静态。
    const designDecisions = evaluateDesignDecisions({
      root: repoRoot,
      today: todayUtc(),
      env: process.env,
      staticOnly: process.env.LUCY_TD_MODE !== "formal"
    });
    violations.push(...designDecisions.violations);
    notes.push(...designDecisions.notes);
  }
  const docs = [SPEC_DIR, PLAN_DIR, ROADMAP_DIR].flatMap(listMarkdown);
  const alignment = checkAlignment(repoRoot, docs, loadTrackedFiles(), relPath);
  violations.push(...alignment.errors);
  const { blocking } = classifyViolations(violations, baseline.entries, null);
  return { violations, blocking, report: alignment.report, warnings: [], advisories, stale: [], notes, baseline, scanned: 1 };
}

export function formatReport(result) {
  const lines = [...(result.report ?? [])];
  const warnings = result.warnings ?? [];
  if (result.blocking.length) {
    lines.push("Spec/Plan doc lint FAILED — 以下为新增形态违规（基线外）：");
    for (const v of result.blocking) lines.push(`  ${v.file} [${v.rule}] ${v.message}`);
    lines.push("");
    lines.push("修法：见 docs/governance/DEVELOPMENT.md「新增 Spec / Plan 的落盘清单」。");
    lines.push("若确认某项为存量豁免而非遗漏，请把它写进 docs/governance/spec-plan-doc-baseline.json 并说明理由 —— 基线只减不增。");
  } else {
    const warnNote = warnings.length ? `, ${warnings.length} warnings on untracked files` : "";
    lines.push(`Spec/Plan doc lint passed (${result.scanned} files scanned, ${result.baseline.entries.length} baseline exemptions${warnNote}).`);
  }
  if (warnings.length) {
    lines.push("");
    lines.push("WARN — 以下文件尚未被 git 跟踪（未 git add），形态违规不阻塞本工作树；一旦 git add 或提交即转为阻塞项：");
    for (const v of warnings) lines.push(`  ${v.file} [${v.rule}] ${v.message}`);
  }
  const advisories = result.advisories ?? [];
  if (advisories.length) {
    lines.push("");
    lines.push(`ARCH-ALIGN 提示（不阻塞，${advisories.length} 项）—— 触及总纲管辖面但头部缺「架构对齐」字段：`);
    for (const a of advisories) lines.push(`  ${a.file} [${a.rule}] ${a.message}`);
  }
  const notes = result.notes ?? [];
  if (notes.length) {
    lines.push("");
    lines.push(`设计决策检查提示（${notes.length}）—— 不替代阻断项：`);
    for (const note of notes) lines.push(`  ${note}`);
  }
  if (result.stale.length) {
    lines.push("");
    lines.push(`STALE baseline entries (${result.stale.length}) —— 这些条目已不再违规，可从基线移除：`);
    for (const e of result.stale) lines.push(`  ${e.file} [${e.rule}]`);
  }
  return lines.join("\n");
}

const FW_COLON = "\uff1a";
const FW_SEMI = "\uff1b";
const FW_COMMA = "\u3001";
const FW_BAR = "\uff5c";
const ROUTE_TOKEN = /^\/[a-z][a-z0-9-]*(?:\/:[A-Za-z][A-Za-z0-9_-]*|\/[A-Za-z0-9_.:~*-]+)*$/;
const UX_ID = /UX-[A-Z0-9]+(?:-[A-Z0-9]+)*-[0-9]+/;
const MARKER_LINE = "交互合同适用";
const AUTH_PHRASE = "开发授权已获得";
const WAIVER_REASON = "不改变用户可见 WebUI 表面";
const DIMENSION_PHRASE = "同一状态维度不得互相否定";
const BENCHMARKS = new Set([
  "/admin/tokens",
  "/catalog",
  "/skills",
  "/connections/enabled-tables",
  "/admin/agents"
]);
const NEW_MODE = /^新模式：webui\/docs\/design-system\/[^/]+\.md$/;
const STATE_LABELS = ["首访", "空", "加载", "错误", "0 条", "成功", "部分"];
const CONTRACT_LABELS = ["路由", "基准页", "一件事", "状态", "主动作", "决定信息", "术语", "台账", "状态维度"];
const BROWSER_LABELS = ["路由", "视口", "状态", "证据"];
const REVIEW_LABELS = [
  "Q1 主任务能否从页头和主工作区开始，而不必先读 Spec",
  "Q2 PageHeader 是否满足按钮规范 §3 第 8 条，其他 action group 是否各自最多一个 primary，并且与「不做」不冲突",
  "Q3 空、错误、0 条是否在面板内写明原因；不适用是否写了原因",
  "Q4 决定信息是否足够；截断或隐藏时能否看见原因",
  "Q5 控件是否与基准页同一套；新模式是否指向已存在的设计系统章节",
  "Q6 用户可见术语是否已登记，或已写在本 Spec 的 Terminology Compliance"
];
const VIEWPORTS = new Set(["1920\u00d71080", "1440\u00d7900"]);

function stripFences(text) {
  return text.replace(/```[\s\S]*?```/g, "").replace(/~~~[\s\S]*?~~~/g, "");
}

function statusCell(text) {
  if (!text) return "";
  const head = text.split("\n").slice(0, 60).join("\n");
  const match = head.match(/^\|\s*\*{0,2}状态\*{0,2}\s*\|([^|\n]*)/m);
  return match ? match[1] : "";
}

function h2s(text) {
  const found = [];
  const re = /^##[ \t]+(.+?)[ \t]*$/gm;
  for (const match of text.matchAll(re)) {
    const lineEnd = text.indexOf("\n", match.index);
    found.push({
      title: match[1].trim(),
      index: match.index,
      bodyStart: lineEnd === -1 ? text.length : lineEnd + 1
    });
  }
  return found;
}

function sectionLines(text, headings, title) {
  const index = headings.findIndex((heading) => heading.title === title);
  if (index < 0) return null;
  const end = headings[index + 1]?.index ?? text.length;
  return text.slice(headings[index].bodyStart, end).split("\n").map((line) => line.trim()).filter(Boolean);
}

function violation(specRel, message) {
  return [{ file: specRel, rule: "interaction-contract", message }];
}

function parseLabeledLines(lines, labels) {
  if (lines.length !== labels.length) return { error: `非空行应有 ${labels.length} 行，实际 ${lines.length} 行` };
  const fields = {};
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.startsWith("- ")) return { error: `第 ${i + 1} 行不是「- 」开头` };
    const body = line.slice(2);
    const colon = body.indexOf(FW_COLON);
    if (colon < 0) return { error: `第 ${i + 1} 行缺少全角冒号` };
    const label = body.slice(0, colon).trim();
    const value = body.slice(colon + 1).trim();
    if (label !== labels[i]) return { error: `第 ${i + 1} 行标签应为「${labels[i]}」，实际是「${label}」` };
    if (!value) return { error: `「${label}」的值为空` };
    fields[label] = value;
  }
  return { fields };
}

export function loadRegisteredRoutes() {
  const routes = new Set();
  const app = read("webui/src/app/App.tsx");
  for (const match of app.matchAll(/\bpath="([^"]+)"/g)) routes.add(match[1]);
  const nav = read("webui/src/app/navigation.ts");
  for (const match of nav.matchAll(/\bto:\s*"([^"]+)"/g)) routes.add(match[1]);
  return routes;
}

function loadGrandfatherFiles() {
  if (!existsSync(path.join(repoRoot, GRANDFATHER_FILE))) return [];
  const parsed = JSON.parse(read(GRANDFATHER_FILE));
  if (!Array.isArray(parsed.files)) {
    throw new Error(`${GRANDFATHER_FILE} 缺少 files 数组`);
  }
  return parsed.files;
}

/** 主漏斗 S0–S4.2（S4 兼容通用态）；S5＝终态带·功能合同收口（坚持三台账分离：≠ UAT PASS；含 S5.func / S5.rel / 退出子态）。 */
const FUNNEL_CODES = new Set([
  "S0",
  "S1",
  "S2",
  "S3",
  "S4",
  "S4.1",
  "S4.2",
  "S5",
  "S5.func",
  "S5.rel",
  "S5.defer",
  "S5.wont",
  "S5.superseded"
]);
const FUNNEL_CODE_HELP =
  "S0／S1／S2／S3／S4／S4.1／S4.2／S5（≡S5.func）／S5.func／S5.rel／S5.defer／S5.wont／S5.superseded";
const FUNNEL_MARKER_LINE = "状态漏斗门禁：纳入检查";
const FUNNEL_UNCLOSED_PHRASES = [
  "≠功能合同收口",
  "≠完整功能合同",
  "≠功能已收口",
  "功能合同尚未收口",
  "功能合同待终稿复核",
  "未收口",
  "尚未收口",
  "实现进行中"
];
/** D8b：S5.rel＝发布取证已收口；状态行不得仍写在途短语。 */
const FUNNEL_REL_OPEN_PHRASES = [
  "实现进行中",
  "终稿未确权",
  "未获开发授权",
  "开发未授权",
  "评审前不开发",
  "Wave 0"
];
/** D4(3)：S3–S4.2 已进入授权开发或实现落地，状态行不得含未确权／未授权短语。 */
const FUNNEL_UNAUTH_PHRASES = [
  "终稿未确权",
  "未获开发授权",
  "开发未授权"
];
const FUNNEL_SPEC_STATUS_PREFIX =
  /^(?:阶段[:：])?(S0|S[1-3]|S4(?:\.[12])?|S5(?:\.(?:func|rel|defer|wont|superseded))?)(?=[｜|。\s]|$)/;
const FUNNEL_SHIP_ALIAS = /可上线|UAT[ 　]+PASS|测试台PASS/g;
const FUNNEL_STAGE_COLON = /阶段[:：]/;
const FUNNEL_GRANDFATHER_FILE = "docs/governance/spec-status-funnel-grandfather.json";

function funnelIsFuncClosed(code) {
  return code === "S5" || code === "S5.func";
}

function funnelEscapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function loadFunnelGrandfatherFiles() {
  if (!existsSync(path.join(repoRoot, FUNNEL_GRANDFATHER_FILE))) return [];
  const parsed = JSON.parse(read(FUNNEL_GRANDFATHER_FILE));
  if (!Array.isArray(parsed.files)) {
    throw new Error(`${FUNNEL_GRANDFATHER_FILE} 缺少 files 数组`);
  }
  return parsed.files;
}

/** 单元格去空白与全部 `*`（Spec §4 文法）。 */
function funnelStripCell(value) {
  return (value ?? "").replace(/[\s*]/g, "");
}

/** 前 60 行元数据表中某字段名（去 `*`）的全部行；返回单元格数组列表。 */
function funnelFieldRows(text, field) {
  return headerTableRows(text).filter((cells) => (cells[0] ?? "").replace(/\*/g, "").trim() === field);
}

/** 「闭口层级」小节的「层级：」值（解析不出返回 ""）。 */
function funnelCloseLayer(text) {
  const body = sectionBody(text, /闭口层级$/) ?? "";
  for (const line of body.split("\n")) {
    const parsed = parseCloseLayerField(line);
    if (parsed && parsed.name === "层级" && parsed.value !== "") return parsed.value;
  }
  return "";
}

/**
 * D5(2)：状态行取首个「阶段:」/「阶段：」之后的连续 token，命中 {可上线, UAT PASS, 测试台PASS} → true；
 * 命中处为「≠」-前缀（否定式，中间可夹空白）→ 放行。无「阶段:」→ false。
 */
function funnelStatusClaimsAlias(status) {
  const colon = FUNNEL_STAGE_COLON.exec(status);
  if (!colon) return false;
  const rest = status.slice(colon.index + colon[0].length);
  FUNNEL_SHIP_ALIAS.lastIndex = 0;
  for (const match of rest.matchAll(FUNNEL_SHIP_ALIAS)) {
    let before = match.index - 1;
    while (before >= 0 && /[\s　]/.test(rest[before])) before -= 1;
    if (before >= 0 && rest[before] === "≠") continue;
    return true;
  }
  return false;
}

/** D7：Plan「状态」去首尾空白与前导 `*` 后，须以 阶段:<CODE>／<CODE>｜／<CODE>。 开头。 */
function funnelPlanMirrors(planStatusCell, code) {
  const stripped = (planStatusCell ?? "").trim().replace(/^\*+/, "");
  const escaped = funnelEscapeRegExp(code);
  const colonRe = new RegExp(`^阶段[:：]${escaped}(?=[｜|。\\s]|$)`);
  const barRe = new RegExp(`^${escaped}[｜|。]`);
  return colonRe.test(stripped) || barRe.test(stripped);
}

/**
 * 开发台状态漏斗门禁。文法与伪代码见 docs/specs/lucy-20261122-spec-status-funnel-gate-spec.md §4／§5。
 * grandfather 跳过第一支：名单内、无授权口令、无标记行 → 直接通过。
 */
export function checkStatusFunnel(specRel, specText, planText, options = {}) {
  const grandfathered = (options.grandfatherFiles ?? []).includes(specRel);
  const status = statusCell(specText);
  const marked = stripFences(specText).split("\n").some((line) => line.trim() === FUNNEL_MARKER_LINE);
  const authorized = status.includes(AUTH_PHRASE);
  if (grandfathered && !marked && !authorized) return [];
  const fail = (message) => [{ file: specRel, rule: "status-funnel", message }];

  // D3：恰好一行「阶段」；单元格去空白与全部 `*` 后整格等于 CODE（D5(1) 散文／空格／可上线冒充由此必失败）。
  const stageRows = funnelFieldRows(specText, "阶段");
  if (stageRows.length !== 1) {
    return fail("Spec 须恰好一行「阶段」元数据（去空白与 `*` 后整格等于阶段码；见 DEVELOPMENT.md「开发台漏斗阶段码」）");
  }
  const code = funnelStripCell(stageRows[0][1]);
  if (!FUNNEL_CODES.has(code)) {
    return fail(
      `「阶段」单元格「${funnelStripCell(stageRows[0][1]) || "（空）"}」不是合法阶段码；须整格等于 ${FUNNEL_CODE_HELP}`
    );
  }

  // D4(4)：Spec 自身「状态」行若带阶段前缀，须与自身「阶段」格一致。
  const statusStripped = (status ?? "").trim().replace(/^\*+/, "").trim();
  const selfPrefixMatch = FUNNEL_SPEC_STATUS_PREFIX.exec(statusStripped);
  if (selfPrefixMatch && selfPrefixMatch[1] !== code) {
    return fail(`Spec「状态」行阶段前缀 ${selfPrefixMatch[1]} 与「阶段」格 ${code} 不一致（D4）`);
  }

  // D8：闭口层级与终态子态双向约束：发布取证不得标功能合同收口（S5／S5.func）；功能合同不得标发布取证收口（S5.rel）。
  // 发布取证实施期用 S1–S4，收口用 S5.rel，退出可用 S5.defer／S5.wont／S5.superseded。
  const closeLayer = funnelCloseLayer(specText);
  if (closeLayer === "发布取证" && funnelIsFuncClosed(code)) {
    return fail("「闭口层级」为发布取证时，「阶段」不得为 S5／S5.func；收口用 S5.rel，实施期用 S1–S4，退出用 S5.defer／S5.wont／S5.superseded（D8）");
  }
  if (closeLayer === "功能合同" && code === "S5.rel") {
    return fail("「闭口层级」为功能合同时，「阶段」不得为 S5.rel；收口用 S5／S5.func（D8）");
  }

  // D4：S5／S5.func（功能合同收口）与「未收口」显式短语表矛盾。
  if (funnelIsFuncClosed(code)) {
    const squashed = status.replace(/\s+/g, "");
    const hit = FUNNEL_UNCLOSED_PHRASES.find((phrase) => squashed.includes(phrase));
    if (hit) return fail(`阶段＝${code} 时「状态」行不得含未收口短语「${hit}」（D4）`);
  }

  // D8b：S5.rel 与在途短语矛盾（防把未收口发布取证标成终态）。
  if (code === "S5.rel") {
    const squashed = status.replace(/\s+/g, "");
    const hit = FUNNEL_REL_OPEN_PHRASES.find((phrase) => squashed.includes(phrase.replace(/\s+/g, "")));
    if (hit) return fail(`阶段＝S5.rel 时「状态」行不得含在途短语「${hit}」（D8b）`);
  }

  // D4：S0／S1／S2 不得含授权口令；S3–S4.2 不得含未确权／未授权短语。
  if ((code === "S0" || code === "S1" || code === "S2") && authorized) {
    return fail(`阶段＝${code} 时「状态」行不得含「${AUTH_PHRASE}」（D4）`);
  }
  if (code === "S3" || code === "S4" || code === "S4.1" || code === "S4.2") {
    const squashed = status.replace(/\s+/g, "");
    const hit = FUNNEL_UNAUTH_PHRASES.find((phrase) => squashed.includes(phrase));
    if (hit) return fail(`阶段＝${code} 时「状态」行不得含未授权短语「${hit}」（D4）`);
  }

  // D5(2)：状态行首个「阶段:」后连续 token 不得把 可上线／UAT PASS／测试台PASS 当作阶段码；≠-前缀放行。
  if (funnelStatusClaimsAlias(status)) {
    return fail("「状态」行首个「阶段:」之后不得把 可上线／UAT PASS／测试台PASS 当作阶段码；可写「≠ 可上线」否定式（D5）");
  }

  // D6：「收口范围」仅 S5／S5.func。
  const scopeRows = funnelFieldRows(specText, "收口范围");
  if (scopeRows.length > 0 && !funnelIsFuncClosed(code)) {
    return fail("「收口范围」行仅允许阶段＝S5／S5.func 时出现（D6）");
  }
  if (funnelIsFuncClosed(code) && scopeRows.some((cells) => cells.length !== 2 || cells[1].trim() === "")) {
    return fail("「收口范围」标签须非空、单行、无 `|`（§4.2）");
  }

  // D7：配对 Plan 状态行镜像前缀。
  if (planText != null && !funnelPlanMirrors(statusCell(planText), code)) {
    return fail(`配对 Plan「状态」行未镜像 Spec 阶段码 ${code}；须以 阶段:<CODE>／<CODE>｜／<CODE>。 开头（D7）`);
  }

  return [];
}

const INVENTORY_STAGE_FILES = [
  "docs/backlog/README.md",
  "docs/backlog/archive.md"
];
const INVENTORY_ID_RE = /^(?:REQ-\d{4,}|REQ-030-\d{3}(?:[／/]\d{3})?|REQ-(?:TE|CAL)-\d{3}|P(?:0-[A-Z]|[012]-\d+))$/;
const INVENTORY_STAGE_PREFIX =
  /^(S0|S[1-3]|S4(?:\.[12])?|S5(?:\.(?:func|rel|defer|wont|superseded))?)(?:[｜|]|$)/;

/** 总账「跟进状态」单元格的阶段码前缀；无前缀返回 null。 */
export function inventoryStagePrefix(statusCellText) {
  const stripped = (statusCellText ?? "").trim().replace(/^\*+/, "").replace(/\*+$/, "").trim();
  const match = INVENTORY_STAGE_PREFIX.exec(stripped);
  return match ? match[1] : null;
}

/**
 * 从总账 Spec／Plan 列提取主 Spec 相对路径（docs/specs/…）。
 * 优先链接文案为「Spec」／「主 Spec」的 docs/specs 或 ../specs 目标；否则取首个 lucy-*-spec.md。
 * 忽略「前序」类旁链与 webui/docs 流水号 Spec（不在本规则强制面）。
 */
export function inventoryPrimarySpecRels(linksCell) {
  const links = [];
  for (const match of (linksCell ?? "").matchAll(/\[([^\]]*)\]\(([^)]+)\)/g)) {
    const label = match[1].trim();
    let target = match[2].trim().split("#")[0];
    if (!/-spec\.md$/i.test(target)) continue;
    if (target.startsWith("../specs/")) target = `docs/specs/${path.posix.basename(target)}`;
    else if (target.startsWith("docs/specs/")) target = target.replace(/^\.\//, "");
    else if (!target.includes("/")) target = `docs/specs/${target}`;
    else continue; // webui/docs 等旁路不进本规则
    if (!target.startsWith("docs/specs/")) continue;
    links.push({ label, rel: target });
  }
  const primary = links.filter((item) => /^(主\s*)?Spec$/i.test(item.label) || /^Spec\b/i.test(item.label));
  if (primary.length) return [...new Set(primary.map((item) => item.rel))];
  // 无「Spec」锚时：不把「前序／P1-xx」旁链当成主 Spec（例如 P1-50 只挂前序 P1-45）
  const fallback = links.filter((item) => {
    if (!/^lucy-.+-spec\.md$/i.test(path.posix.basename(item.rel))) return false;
    if (/前序|关联|错题|closure|测试台/i.test(item.label)) return false;
    if (/^P[012](?:-\d+|-[A-Z])\b/.test(item.label)) return false;
    return true;
  });
  return [...new Set(fallback.map((item) => item.rel))];
}

const INVENTORY_STATUS_HEADER_RE = /^(?:漏斗阶段|阶段|跟进状态)$/;
const INVENTORY_LINKS_HEADER_RE = /^(?:关联文档|Spec[／/]Plan)$/;

function splitTableRow(line) {
  const parts = line.trim().split("|");
  if (parts[0].trim() === "") parts.shift();
  if (parts.length && parts[parts.length - 1].trim() === "") parts.pop();
  return parts.map((cell) => cell.trim());
}

export function inventoryTableRows(text) {
  const lines = text.split("\n");
  let mode = null;
  let statusCol = -1;
  let linksCol = -1;
  let aliasesCol = -1;
  const rows = [];
  for (const line of lines) {
    if (!mode) {
      if (line.startsWith("| 稳定 ID")) mode = "backlog";
      else if (line.startsWith("| 清单 ID")) mode = "legacy";
      else continue;
      const headers = splitTableRow(line).map((cell) => cell.replace(/\*/g, "").trim());
      const draftStatusCol = headers.indexOf("Spec 阶段");
      const draftLinksCol = headers.indexOf("关联");
      if (draftStatusCol >= 0 && draftLinksCol >= 0) {
        statusCol = draftStatusCol;
        linksCol = draftLinksCol;
        aliasesCol = -1;
      } else {
        statusCol = headers.findIndex((h) => INVENTORY_STATUS_HEADER_RE.test(h));
        linksCol = headers.findIndex((h) => INVENTORY_LINKS_HEADER_RE.test(h));
        aliasesCol = headers.indexOf("历史别名");
      }
      if (statusCol < 0 || linksCol < 0) {
        const missing = [];
        if (statusCol < 0) missing.push("「漏斗阶段 / 跟进状态」");
        if (linksCol < 0) missing.push("「关联文档 / Spec／Plan」");
        return {
          rows: [],
          headerError: `需求表表头缺少必需列 ${missing.join("、")}（禁止静默按硬编码列号错位解析）`
        };
      }
      continue;
    }
    if (line.startsWith("#")) {
      mode = null;
      continue;
    }
    if (!line.trimStart().startsWith("|")) continue;
    const cells = splitTableRow(line);
    if (cells.length <= Math.max(statusCol, linksCol)) continue;
    const rawId = cells[0].replace(/\*/g, "").trim();
    if (rawId.startsWith("---") || rawId === "清单 ID" || rawId === "稳定 ID") continue;
    if (!INVENTORY_ID_RE.test(rawId)) continue;
    rows.push({ id: rawId, aliases: cells[aliasesCol] ?? "", status: cells[statusCol], links: cells[linksCol] ?? "" });
  }
  return { rows, headerError: null };
}

/**
 * P1-73 v1.1：执行总账跟进状态 ↔ Spec「阶段」一致性。
 * 总账行须以 CODE｜开头；有主 Spec 时 Spec 须有可解析阶段格且等于该 CODE。
 */
export function checkInventoryStageMirror(options = {}) {
  const files = options.inventoryFiles ?? INVENTORY_STAGE_FILES;
  const readText = options.readText ?? ((rel) => read(rel));
  const exists = options.exists ?? ((rel) => existsSync(path.join(repoRoot, rel)));
  const violations = [];
  const seenReqIds = new Map();
  for (const invRel of files) {
    if (!exists(invRel)) {
      violations.push({ file: invRel, rule: "inventory-stage", message: "执行总账文件不存在" });
      continue;
    }
    const { rows, headerError } = inventoryTableRows(readText(invRel));
    if (headerError) {
      violations.push({ file: invRel, rule: "inventory-stage", message: headerError });
      continue;
    }
    if (rows.length === 0) {
      violations.push({ file: invRel, rule: "inventory-stage", message: "未解析到需求表行（须含「| 稳定 ID」或「| 清单 ID」表头与合法 ID 行）" });
      continue;
    }
    for (const row of rows) {
      if (row.id.startsWith("REQ-")) {
        if (seenReqIds.has(row.id)) {
          violations.push({
            file: invRel,
            rule: "inventory-stage",
            message: `${row.id} 在常青需求池重复登记（已见于 ${seenReqIds.get(row.id)}）`
          });
          continue;
        }
        seenReqIds.set(row.id, invRel);
      }
      const code = inventoryStagePrefix(row.status);
      if (!code) {
        violations.push({
          file: invRel,
          rule: "inventory-stage",
          message: `${row.id}「跟进状态」须以阶段码｜开头（S0–S4.2／S5／S5.func｜S5.rel｜S5.defer｜S5.wont｜S5.superseded）`
        });
        continue;
      }
      if (!FUNNEL_CODES.has(code)) {
        violations.push({
          file: invRel,
          rule: "inventory-stage",
          message: `${row.id} 阶段前缀「${code}」不是合法阶段码`
        });
        continue;
      }
      const specs = inventoryPrimarySpecRels(row.links);
      for (const specRel of specs) {
        if (!exists(specRel)) {
          violations.push({
            file: invRel,
            rule: "inventory-stage",
            message: `${row.id} 主 Spec 缺失：${specRel}`
          });
          continue;
        }
        const stageRows = funnelFieldRows(readText(specRel), "阶段");
        if (stageRows.length !== 1) {
          violations.push({
            file: invRel,
            rule: "inventory-stage",
            message: `${row.id} 配对 Spec ${path.posix.basename(specRel)} 须恰好一行「阶段」元数据（与总账 ${code} 对齐）`
          });
          continue;
        }
        const specCode = funnelStripCell(stageRows[0][1]);
        if (specCode !== code) {
          violations.push({
            file: invRel,
            rule: "inventory-stage",
            message: `${row.id} 总账阶段 ${code} ≠ Spec ${path.posix.basename(specRel)} 阶段 ${specCode || "（空）"}`
          });
        }
      }
    }
  }
  return violations;
}

const BACKLOG_ENTRIES_DIR = "docs/backlog/entries";
const BACKLOG_ENTRY_ID_RE = /^(REQ-\d{4,}|REQ-030-\d{3}|REQ-(?:TE|CAL)-\d{3})-/;

/**
 * REQ-0211：常青池正文完整性。entries/ 每份正文须被同 ID 池行链接，文件名 ID 不得重复，
 * 头部「稳定 ID」（若有）与文件名一致；池行「正文」链接须指向同 ID 正文且文件存在。
 */
export function checkBacklogEntryIntegrity(options = {}) {
  const files = options.inventoryFiles ?? INVENTORY_STAGE_FILES;
  const readText = options.readText ?? ((rel) => read(rel));
  const exists = options.exists ?? ((rel) => existsSync(path.join(repoRoot, rel)));
  const listEntries =
    options.listEntries ??
    (() => (existsSync(path.join(repoRoot, BACKLOG_ENTRIES_DIR)) ? readdirSync(path.join(repoRoot, BACKLOG_ENTRIES_DIR)) : []));
  const violations = [];
  const fail = (file, message) => violations.push({ file, rule: "inventory-stage", message });
  const linkers = new Map();
  for (const invRel of files) {
    if (!exists(invRel)) continue;
    for (const row of inventoryTableRows(readText(invRel)).rows) {
      for (const match of row.links.matchAll(/\[([^\]]*)\]\((?:\.\/)?entries\/([^)#\s]+\.md)[^)]*\)/g)) {
        const [, label, name] = match;
        if (!linkers.has(name)) linkers.set(name, new Set());
        linkers.get(name).add(row.id);
        if (!exists(`${BACKLOG_ENTRIES_DIR}/${name}`)) {
          fail(invRel, `${row.id} 链接的正文不存在：entries/${name}`);
          continue;
        }
        const linkedId = name.match(BACKLOG_ENTRY_ID_RE)?.[1];
        if (label.trim() === "正文" && linkedId && linkedId !== row.id) {
          fail(invRel, `${row.id} 的「正文」链接指向其他稳定 ID 的正文：entries/${name}`);
        }
      }
    }
  }
  const seenIds = new Map();
  for (const name of listEntries().filter((item) => item.endsWith(".md") && !item.startsWith("_")).sort()) {
    const rel = `${BACKLOG_ENTRIES_DIR}/${name}`;
    const id = name.match(BACKLOG_ENTRY_ID_RE)?.[1];
    if (!id) {
      fail(rel, "正文文件名须以稳定 ID 开头（如 REQ-0123-<slug>.md）");
      continue;
    }
    if (seenIds.has(id)) fail(rel, `稳定 ID ${id} 撞号：与 ${seenIds.get(id)} 重复`);
    else seenIds.set(id, name);
    const headerId = readText(rel).match(/^\|\s*稳定 ID\s*\|\s*`?([A-Z0-9-]+)`?/m)?.[1];
    if (headerId && headerId !== id) fail(rel, `头部稳定 ID ${headerId} ≠ 文件名稳定 ID ${id}`);
    if (!linkers.get(name)?.has(id)) {
      fail(rel, `未被常青需求池中 ${id} 的池行链接（先入池再动手；合并冲突解决可能丢行）`);
    }
  }
  return violations;
}

function locate(rel, options) {
  if (options.files && Object.prototype.hasOwnProperty.call(options.files, rel)) {
    return { kind: "file", text: options.files[rel] };
  }
  if (options.directories && options.directories.has(rel)) return { kind: "dir" };
  const abs = path.join(repoRoot, rel);
  if (!existsSync(abs)) return { kind: "missing" };
  const stat = statSync(abs);
  if (stat.isDirectory()) return { kind: "dir" };
  if (!stat.isFile()) return { kind: "missing" };
  return { kind: "file", text: readFileSync(abs, "utf8") };
}

function routeTokenIsLegal(token, routes) {
  if (routes.has(token)) return true;
  const prefix = "新路由：";
  if (token.startsWith(prefix)) {
    const routePath = token.slice(prefix.length);
    return ROUTE_TOKEN.test(routePath) && !routes.has(routePath);
  }
  return false;
}

function parseState(value) {
  const parts = value.split(FW_SEMI);
  if (parts.length !== STATE_LABELS.length) {
    return { error: `状态应有 ${STATE_LABELS.length} 段，实际 ${parts.length} 段` };
  }
  const values = {};
  for (let i = 0; i < STATE_LABELS.length; i += 1) {
    const prefix = `${STATE_LABELS[i]}${FW_COLON}`;
    if (!parts[i].startsWith(prefix)) return { error: `状态第 ${i + 1} 段应为「${STATE_LABELS[i]}」` };
    const rest = parts[i].slice(prefix.length).trim();
    if (!rest) return { error: `状态「${STATE_LABELS[i]}」为空` };
    if (rest.startsWith(`不适用${FW_COLON}`) && rest.slice(`不适用${FW_COLON}`.length).trim() === "") {
      return { error: `状态「${STATE_LABELS[i]}」的不适用缺少原因` };
    }
    values[STATE_LABELS[i]] = rest;
  }
  return { values };
}

function parseVerdict(value) {
  if (value === "未评" || value === "通过") return { verdict: value };
  if (value.startsWith("不通过")) {
    const rest = value.slice("不通过".length);
    const marker = `原因${FW_COLON}`;
    const index = rest.indexOf(marker);
    if (index < 0 || rest.slice(0, index).trim() !== "" || rest.slice(index + marker.length).trim() === "") {
      return { error: "「不通过」同一行要有「原因：」和非空原因" };
    }
    return { verdict: "不通过" };
  }
  return { error: `评审取值无法识别：${value}` };
}

function evidenceProblem(rel, options) {
  if (rel.includes("..") || rel.startsWith("/") || rel.startsWith("\\")) return "路径越界";
  const found = locate(rel, options);
  if (found.kind === "dir") return "证据路径是目录";
  if (rel === "docs/README.md" || !(rel.startsWith("docs/reviews/") || rel.startsWith("docs/ui-ux-feedback/")) || !rel.endsWith(".md")) {
    return "证据路径不在允许范围内";
  }
  if (found.kind !== "file") return "证据文件不存在";
  return null;
}

function inventoryPaths(routeValue) {
  return routeValue.split(FW_COMMA).map((token) => token.trim()).filter(Boolean).map((token) => (
    token.startsWith("新路由：") ? token.slice("新路由：".length) : token
  ));
}

/**
 * 交互合同门禁。文法与 docs/specs/lucy-20261107-ui-interaction-contract-gate-spec.md §4、§6 一致。
 * grandfather 跳过是第一支：不解析豁免，也不解析合同。
 */
export function checkInteractionContract(specRel, specText, planText, options = {}) {
  const body = stripFences(specText);
  const marked = body.split("\n").some((line) => line.trim() === MARKER_LINE);
  const authorized = statusCell(specText).includes(AUTH_PHRASE);
  const grandfathered = (options.grandfatherFiles ?? []).includes(specRel);
  if (grandfathered && !marked && !authorized) return [];

  const headings = h2s(body);
  const count = (title) => headings.filter((heading) => heading.title === title).length;
  const waiverCount = count("交互合同豁免");
  const contractCount = count("交互合同");
  const reviewCount = count("交互评审");
  const inventoryCount = count("元素清单");
  for (const [title, total] of [["交互合同豁免", waiverCount], ["交互合同", contractCount], ["交互评审", reviewCount], ["元素清单", inventoryCount]]) {
    if (total > 1) return violation(specRel, `二级标题「${title}」超过一个`);
  }
  if (waiverCount > 0 && contractCount > 0) return violation(specRel, "交互合同豁免与交互合同不能并存");

  const planHeadings = planText == null ? null : h2s(stripFences(planText));
  const planStatus = statusCell(planText);

  if (waiverCount === 1) {
    const lines = sectionLines(body, headings, "交互合同豁免");
    const parsed = parseLabeledLines(lines, ["原因", "不改变"]);
    if (parsed.error) return violation(specRel, `交互合同豁免${parsed.error}`);
    if (!parsed.fields["原因"].includes(WAIVER_REASON)) {
      return violation(specRel, "豁免原因必须含「不改变用户可见 WebUI 表面」");
    }
    if (reviewCount !== 0) return violation(specRel, "有效豁免不能再有「交互评审」");
    if (inventoryCount !== 0) return violation(specRel, "有效豁免不能再有「元素清单」");
    if (planHeadings == null) return violation(specRel, "豁免 Spec 缺少配对 Plan");
    const browserCount = planHeadings.filter((heading) => heading.title === "浏览器验证").length;
    if (browserCount !== 1) return violation(specRel, "配对 Plan 必须恰好有一个「浏览器验证」");
    const browserLines = sectionLines(stripFences(planText), planHeadings, "浏览器验证");
    const first = browserLines[0] ?? "";
    if (!first.startsWith(`不适用${FW_COLON}`) || first.slice(`不适用${FW_COLON}`.length).trim() === "") {
      return violation(specRel, "豁免 Plan 的浏览器验证第一条须为「不适用：」加非空说明");
    }
    return [];
  }

  let triggered = marked || body.includes("webui/src/");
  if (!triggered) {
    for (const match of body.matchAll(/`([^`]+)`/g)) {
      if (ROUTE_TOKEN.test(match[1])) {
        triggered = true;
        break;
      }
    }
  }
  if (!triggered) return [];

  if (contractCount !== 1) return violation(specRel, "触发的 Spec 必须恰好有一个「交互合同」");
  if (inventoryCount !== 1) return violation(specRel, "触发的 Spec 必须恰好有一个「元素清单」");
  const contractIndex = headings.findIndex((heading) => heading.title === "交互合同");
  if (headings[contractIndex + 1]?.title !== "元素清单") {
    return violation(specRel, "「交互合同」的下一个二级标题必须是「元素清单」");
  }
  const inventoryIndex = contractIndex + 1;
  if (headings[inventoryIndex + 1]?.title !== "交互评审") {
    return violation(specRel, "「元素清单」的下一个二级标题必须是「交互评审」");
  }

  const contractParsed = parseLabeledLines(sectionLines(body, headings, "交互合同"), CONTRACT_LABELS);
  if (contractParsed.error) return violation(specRel, `交互合同${contractParsed.error}`);
  const fields = contractParsed.fields;
  const tokens = fields["路由"].split(FW_COMMA).map((token) => token.trim()).filter(Boolean);
  if (tokens.length === 0) return violation(specRel, "交互合同路由为空");
  const routes = options.registeredRoutes ?? loadRegisteredRoutes();
  for (const token of tokens) {
    if (!routeTokenIsLegal(token, routes)) return violation(specRel, `路由不合法：${token}`);
  }
  if (!BENCHMARKS.has(fields["基准页"])) {
    if (!NEW_MODE.test(fields["基准页"])) return violation(specRel, `基准页不合法：${fields["基准页"]}`);
    const modePath = fields["基准页"].slice("新模式：".length);
    if (locate(modePath, options).kind !== "file") return violation(specRel, `新模式文件不存在：${modePath}`);
  }
  const state = parseState(fields["状态"]);
  if (state.error) return violation(specRel, state.error);
  if (!fields["主动作"].includes("primary") || !fields["主动作"].includes("不做")) {
    return violation(specRel, "主动作必须同时含 primary 与「不做」");
  }
  if (!fields["术语"].includes("已登记") && !fields["术语"].includes("本条新增")) {
    return violation(specRel, "术语必须含「已登记」或「本条新增」");
  }
  if (fields["台账"] !== "无新台账" && !UX_ID.test(fields["台账"])) {
    return violation(specRel, "台账必须是「无新台账」，或含合法 UX 编号");
  }
  if (!fields["状态维度"].includes(DIMENSION_PHRASE)) {
    return violation(specRel, "状态维度必须含「同一状态维度不得互相否定」");
  }

  const rows = sectionLines(body, headings, "元素清单");
  if (!rows || rows.length === 0) return violation(specRel, "元素清单至少要有一行");
  const paths = inventoryPaths(fields["路由"]);
  const pathSet = new Set(paths);
  const seen = new Map(paths.map((routePath) => [routePath, new Map()]));
  const ids = [];
  for (let i = 0; i < rows.length; i += 1) {
    const line = rows[i];
    if (!line.startsWith("- ")) return violation(specRel, `元素清单第 ${i + 1} 行不是「- 」开头`);
    const parts = line.slice(2).split(FW_BAR).map((part) => part.trim());
    if (parts.length !== 5 || parts.some((part) => part === "")) {
      return violation(specRel, `元素清单第 ${i + 1} 行必须是五段全角竖线`);
    }
    const expectedId = `E${i + 1}`;
    if (parts[0] !== expectedId) return violation(specRel, `元素清单编号应从 E1 连续递增，第 ${i + 1} 行是 ${parts[0]}`);
    if (parts.some((part) => /class=|DOM|[0-9]+px/.test(part))) {
      return violation(specRel, `元素清单第 ${i + 1} 行含 class=、DOM 或像素`);
    }
    const [, routePath, element] = parts;
    if (!pathSet.has(routePath)) return violation(specRel, `元素清单路由不在合同里：${routePath}`);
    const elements = seen.get(routePath);
    if (elements.has(element)) return violation(specRel, `同一路径的元素重复：${routePath}／${element}`);
    elements.set(element, true);
    ids.push(expectedId);
  }
  const required = STATE_LABELS.filter((label) => !state.values[label].startsWith(`不适用${FW_COLON}`));
  required.push("主动作", "决定信息");
  for (const routePath of paths) {
    const elements = seen.get(routePath);
    for (const element of required) {
      if (!elements.has(element)) return violation(specRel, `元素清单缺少：${routePath}／${element}`);
    }
  }

  const reviewParsed = parseLabeledLines(sectionLines(body, headings, "交互评审"), REVIEW_LABELS);
  if (reviewParsed.error) return violation(specRel, `交互评审${reviewParsed.error}`);
  for (const label of REVIEW_LABELS) {
    const verdict = parseVerdict(reviewParsed.fields[label]);
    if (verdict.error) return violation(specRel, verdict.error);
    if (authorized && verdict.verdict !== "通过") {
      return violation(specRel, "状态行含「开发授权已获得」时，六问必须全是「通过」");
    }
  }

  if (planHeadings == null) return violation(specRel, "触发的 Spec 缺少配对 Plan");
  const browserCount = planHeadings.filter((heading) => heading.title === "浏览器验证").length;
  if (browserCount !== 1) return violation(specRel, "配对 Plan 必须恰好有一个「浏览器验证」");
  const browserParsed = parseLabeledLines(sectionLines(stripFences(planText), planHeadings, "浏览器验证"), BROWSER_LABELS);
  if (browserParsed.error) return violation(specRel, `浏览器验证${browserParsed.error}`);
  const browser = browserParsed.fields;
  if (browser["路由"] !== fields["路由"]) return violation(specRel, "浏览器验证的路由必须与交互合同的路由整串相同");
  if (!VIEWPORTS.has(browser["视口"])) return violation(specRel, `视口不合法：${browser["视口"]}`);
  const expectedIds = ids.join(FW_COMMA);
  if (browser["状态"] !== expectedIds) return violation(specRel, `浏览器验证的状态必须恰好是 ${expectedIds}`);
  if (browser["证据"] === "未执行") {
    if (planStatus.includes("浏览器验证已完成")) {
      return violation(specRel, "Plan 状态已写浏览器验证已完成，证据却仍是未执行");
    }
    return [];
  }
  const pathError = evidenceProblem(browser["证据"], options);
  if (pathError) return violation(specRel, pathError);
  const evidenceText = locate(browser["证据"], options).text;
  if (!evidenceText.includes(fields["路由"]) || !evidenceText.includes(browser["视口"])) {
    return violation(specRel, "证据正文必须含合同路由值和视口");
  }
  const counts = new Map();
  for (const match of evidenceText.matchAll(/E([1-9][0-9]*)：(通过|失败)/g)) {
    const id = `E${match[1]}`;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const id of ids) {
    if (counts.get(id) !== 1) return violation(specRel, `证据里 ${id} 的结果不是恰好一条`);
  }
  for (const id of counts.keys()) {
    if (!ids.includes(id)) return violation(specRel, `证据出现清单外编号 ${id}`);
  }
  return [];
}

function main() {
  const args = process.argv.slice(2);
  const fileFlagIdx = args.findIndex((arg) => arg === "--file" || arg.startsWith("--file="));
  if (fileFlagIdx >= 0) {
    const flag = args[fileFlagIdx];
    const target = flag.startsWith("--file=") ? flag.slice("--file=".length) : args[fileFlagIdx + 1];
    if (!target) {
      console.error("Usage: node scripts/lint-spec-docs.mjs --file <path>");
      process.exit(2);
    }
    const result = lintSingleFile(target);
    console.log(formatReport(result));
    process.exit(result.blocking.length ? 1 : 0);
  }
  const ruleArg = args.find((arg) => arg.startsWith("--rule="));
  const result = scanRepo();
  if (ruleArg) {
    // 导出入口（如 lint:status-vocab / lint:status-funnel）：只裁决单条规则，
    // 与全量 lint:spec-docs 共用同一 scanRepo 实现，禁止第二份词表／判定拷贝。
    const rule = ruleArg.slice("--rule=".length);
    const blocking = result.blocking.filter((v) => v.rule === rule);
    const warnings = result.warnings.filter((v) => v.rule === rule);
    console.log(formatReport({ ...result, blocking, warnings }));
    process.exit(blocking.length ? 1 : 0);
  }
  console.log(formatReport(result));
  process.exit(result.blocking.length ? 1 : 0);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) main();
