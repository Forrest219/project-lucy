/**
 * REQ-0401 设计系统临时决策复核与退出：99-governance.md 的静态解析与历史引用迁移。
 *
 * 固定接口（同步、无 Git 依赖）：
 *   parseRecords({ text, read, today, legacy = false, final = true, issue })
 *
 *   - text    : 99-governance.md 的全文。
 *   - read    : read(repoRelativePath) => string | null（文件不存在返回 null）。
 *   - today   : UTC 当天，YYYY-MM-DD。
 *   - legacy  : 为 true 时按冻结旧文允许缺少「临时决策处置历史」「历史引用迁移」两张新表；
 *               归档表仍只允许冻结的旧六行。
 *   - final   : 仅控制活动行过期检查（截止日含当日；过期仍可经完整处置恢复）。
 *   - issue   : issue(message) 上报静态违规（同文案去重）。
 *
 * 返回：
 *   {
 *     active: Map<id, deadline>,
 *     activeRefs: Map<id, string[]>,                             // 活动行「范围／失效条件／负责人」中提取的引用键（纯文字可为空数组）
 *     events: Map<id, Array<{ raw, from, to, action, refs }>>,   // 按次序升序；to 仅延期为 YYYY-MM-DD，其余 null
 *     migrations: Array<{ raw, refs }>,                          // refs = [原引用键, 后继引用键, 裁决键]
 *     direct(ref): boolean                                        // 自定义引用键在该树是否直接有效
 *   }
 *
 * 自定义引用键（refs 内元素）为归一后的仓库根相对路径，带锚点时形如 `<path>#<anchor>`；
 * 调用方只应把它当作不透明键传给 `direct(ref)` 或与迁移记录比对。
 */
import path from "node:path";

export const GOV_REL = "webui/docs/design-system/99-governance.md";
const GOV_DIR = "webui/docs/design-system";
const DASH = "—";
const EMPTY_SENTENCE = "当前无未升格临时决策。";

const SECTION_HEADINGS = new Map([
  ["当前临时决策", "active"],
  ["已升格临时决策（归档，编号保留供旧 Spec 引用）", "archive"],
  ["已升格临时决策", "archive"],
  ["临时决策处置历史", "events"],
  ["历史引用迁移", "migrations"]
]);

const ACTIVE_COLUMNS = ["编号", "范围", "失效条件", "负责人", "升级期限"];
const ARCHIVE_COLUMNS = ["编号", "升格到", "日期"];
const EVENT_COLUMNS = [
  "编号", "次序", "动作", "日期", "原期限", "责任人", "复核人", "理由",
  "依据", "裁决", "承接", "验证", "差异", "影响", "下一步", "新期限"
];
const MIGRATION_COLUMNS = ["原引用", "后继引用", "日期", "裁决"];

const TERMINAL_ACTIONS = new Set(["升格", "修订后升格", "被替代", "废止"]);
const ACTIONS = new Set([...TERMINAL_ACTIONS, "延期"]);

/** 冻结的六条旧归档（与真实 99-governance.md 和 UAT 夹具逐格一致）。 */
const FROZEN_ARCHIVE = [
  ["TD-174-01", "[`20-patterns-page-layout.md`](20-patterns-page-layout.md) §8", "2026-11-14"],
  ["TD-188-01", "[`20-patterns-page-layout.md`](20-patterns-page-layout.md) §10", "2026-11-14"],
  ["TD-20261029-01", "[`14-components-filter-input.md`](14-components-filter-input.md)（INV-1–INV-3）", "2026-11-14"],
  ["TD-20261030-01", "[`20-patterns-page-layout.md`](20-patterns-page-layout.md) §9", "2026-11-14"],
  ["TD-20261114-01", "[`15-components-overlay.md`](15-components-overlay.md) §2（v1.1，委托人裁决）", "2026-11-14"],
  ["TD-187-01", "[`01-foundations-color.md`](01-foundations-color.md)「数据可视化双系列与信号样式」（v1.2，委托人批准升格）", "2027-01-01"]
];
const FROZEN_ARCHIVE_IDS = new Set(FROZEN_ARCHIVE.map((row) => row[0]));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^TD-\S+$/;

function isValidDate(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (m < 1 || m > 12 || d < 1) return false;
  const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d <= days[m - 1];
}

function splitRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|") || trimmed.length < 2) return null;
  return trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
}

function isSeparatorRow(cells) {
  return Array.isArray(cells) && cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function splitSections(lines) {
  const sections = new Map();
  const duplicates = [];
  let fence = null;
  let current = null;
  const finish = () => {
    if (current) current.content = current.lines;
    current = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^\s*(```|~~~)/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      if (current) current.lines.push(line);
      continue;
    }
    if (!fence) {
      const heading = /^(#{1,3})\s+(.*?)\s*$/.exec(line);
      if (heading) {
        finish();
        if (heading[1].length === 3) {
          const type = SECTION_HEADINGS.get(heading[2].trim());
          if (type) {
            if (sections.has(type)) duplicates.push(heading[2].trim());
            else {
              current = { type, heading: heading[2].trim(), lines: [] };
              sections.set(type, current);
            }
          }
        }
        continue;
      }
    }
    if (current) current.lines.push(line);
  }
  finish();
  return { sections, duplicates };
}

function splitSectionContent(lines) {
  const prose = [];
  const tables = [];
  let fence = null;
  let table = null;
  for (const line of lines) {
    const fenceMatch = /^\s*(```|~~~)/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      table = null;
      continue;
    }
    if (fence) continue;
    const trimmed = line.trim();
    // 表行以竖线分隔；缺少开头竖线但以竖线结尾的行（如 `TD-x | a | b |`）以及
    // 缺少首尾竖线的 `TD-x | a | b` 行同样视为表行，交由 parseTable 报结构不合法，
    // 避免被当成正文而漏掉其中的过期项。
    if (
      trimmed.startsWith("|") ||
      (trimmed.includes("|") && trimmed.endsWith("|")) ||
      /^TD-[^\s|]+\s*\|/.test(trimmed)
    ) {
      if (!table) {
        table = [];
        tables.push(table);
      }
      table.push(line);
    } else {
      table = null;
      if (trimmed !== "") prose.push(trimmed);
    }
  }
  return { prose, tables };
}

function parseTable(rawLines, columns, label, report) {
  if (!rawLines || rawLines.length < 2) {
    report(`${label}缺少表头或分隔行`);
    return { ok: false, rows: [] };
  }
  const header = splitRow(rawLines[0]);
  if (!header) {
    report(`${label}表头行结构不合法`);
    return { ok: false, rows: [] };
  }
  const separator = splitRow(rawLines[1]);
  if (!isSeparatorRow(separator) || separator.length !== header.length) {
    report(`${label}缺少合法分隔行`);
    return { ok: false, rows: [] };
  }
  const expected = new Set(columns);
  const seen = new Set();
  const duplicates = [];
  for (const name of header) {
    if (seen.has(name)) duplicates.push(name);
    seen.add(name);
  }
  const missing = columns.filter((name) => !seen.has(name));
  const extra = header.filter((name) => !expected.has(name));
  if (missing.length > 0 || extra.length > 0 || duplicates.length > 0 || header.length !== columns.length) {
    const details = [];
    if (missing.length) details.push(`缺少列：${missing.join("、")}`);
    if (extra.length) details.push(`多余列：${extra.join("、")}`);
    if (duplicates.length) details.push(`重复列：${duplicates.join("、")}`);
    if (details.length === 0) details.push(`列数应为 ${columns.length}，实为 ${header.length}`);
    report(`${label}表头不符合规定（${details.join("；")}）`);
    return { ok: false, rows: [] };
  }
  const index = new Map(header.map((name, i) => [name, i]));
  const rows = [];
  for (let i = 2; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const cells = splitRow(line);
    if (!cells || cells.length !== header.length) {
      report(`${label}第 ${i - 1} 条数据行结构不合法（列数应为 ${header.length}）：${line.trim().slice(0, 120)}`);
      continue;
    }
    const get = (name) => cells[index.get(name)];
    rows.push({ raw: line.trim(), cells, get });
  }
  return { ok: true, rows };
}

function slugifyHeading(text) {
  const plain = text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .trim()
    .toLowerCase();
  return plain
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
}

function anchorCounts(content) {
  const counts = new Map();
  const add = (name) => {
    if (!name) return;
    counts.set(name, (counts.get(name) || 0) + 1);
  };
  let fence = null;
  for (const line of content.split(/\r?\n/)) {
    const fenceMatch = /^\s*(```|~~~)/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence) continue;
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const raw = heading[2].trim();
      for (const candidate of new Set([slugifyHeading(raw), raw])) add(candidate);
    }
    for (const match of line.matchAll(/<a\b[^>]*\b(?:id|name)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      add(match[1]);
    }
  }
  return counts;
}

function extractLinks(cell) {
  const links = [];
  let leftover = "";
  let last = 0;
  const re = /\[([^\]]*)\]\(([^)]*)\)/g;
  let match;
  while ((match = re.exec(cell))) {
    leftover += cell.slice(last, match.index);
    last = re.lastIndex;
    let rawTarget = match[2].trim();
    if (rawTarget.startsWith("<")) {
      const close = rawTarget.indexOf(">");
      rawTarget = close >= 0 ? rawTarget.slice(1, close) : rawTarget.slice(1);
    } else {
      rawTarget = rawTarget.split(/\s+/)[0] || "";
    }
    links.push({ text: match[1], target: rawTarget });
  }
  leftover += cell.slice(last);
  return { links, leftover: leftover.trim() };
}

/** 相对 99-governance.md 解析仓内相对 Markdown 链接，返回归一后的引用键或错误。 */
function resolveLinkTarget(target) {
  if (!target) return { error: "链接目标为空" };
  const hashIndex = target.indexOf("#");
  let rawPath = hashIndex >= 0 ? target.slice(0, hashIndex) : target;
  let rawAnchor = hashIndex >= 0 ? target.slice(hashIndex + 1) : "";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawPath) || rawPath.startsWith("//")) {
    return { error: `不得使用外部或协议链接：${target}` };
  }
  if (rawPath.startsWith("/")) return { error: `须为仓内相对路径：${target}` };
  try {
    rawPath = decodeURIComponent(rawPath);
    rawAnchor = decodeURIComponent(rawAnchor);
  } catch {
    return { error: `链接编码不合法：${target}` };
  }
  if (rawPath.includes("\\")) return { error: `路径分隔符不合法：${target}` };
  const normalized = rawPath === "" ? GOV_REL : path.posix.normalize(path.posix.join(GOV_DIR, rawPath));
  if (normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    return { error: `链接越出仓库：${target}` };
  }
  return {
    path: normalized,
    anchor: rawAnchor,
    key: rawAnchor ? `${normalized}#${rawAnchor}` : normalized
  };
}

export function parseRecords({ text, read, today, legacy = false, final = true, issue = () => {} } = {}) {
  const reported = new Set();
  const report = (message) => {
    const m = String(message);
    if (reported.has(m)) return;
    reported.add(m);
    issue(m);
  };

  const readFn = typeof read === "function" ? read : () => null;
  const contentCache = new Map();
  const readCached = (rel) => {
    if (contentCache.has(rel)) return contentCache.get(rel);
    let value = null;
    try {
      value = readFn(rel);
    } catch {
      value = null;
    }
    if (typeof value !== "string") value = null;
    contentCache.set(rel, value);
    return value;
  };
  const anchorsCache = new Map();
  const anchorsFor = (rel, content) => {
    if (!anchorsCache.has(rel)) anchorsCache.set(rel, anchorCounts(content));
    return anchorsCache.get(rel);
  };

  const splitRef = (ref) => {
    const hashIndex = ref.indexOf("#");
    if (hashIndex < 0) return { path: ref, anchor: "" };
    return { path: ref.slice(0, hashIndex), anchor: ref.slice(hashIndex + 1) };
  };

  /** 在该树直接有效：仓内文件存在，且带锚点时文件内恰有一处匹配的标题或显式锚点。 */
  const direct = (ref) => {
    if (typeof ref !== "string" || ref === "") return false;
    const { path: rel, anchor } = splitRef(ref);
    if (!rel || rel.startsWith("/") || rel.startsWith("../") || rel === ".." || rel.includes("\\")) return false;
    const content = readCached(rel);
    if (content === null) return false;
    if (!anchor) return true;
    const counts = anchorsFor(rel, content);
    return counts.get(anchor) === 1;
  };

  const active = new Map();
  const activeRefs = new Map();
  const activeOwners = new Map();
  const events = new Map();
  const migrations = [];
  const pendingRefs = []; // { ref, context }
  const migrationMap = new Map(); // fromKey -> { toKey, rowIndex }
  const ambiguousMigrationKeys = new Set();

  const lines = String(text ?? "").split(/\r?\n/);
  const { sections, duplicates } = splitSections(lines);
  for (const heading of duplicates) {
    report(`治理文件存在重复的三级标题：${heading}`);
  }

  // ---------- 当前临时决策 ----------
  const activeSection = sections.get("active");
  if (!activeSection) {
    report("缺少「### 当前临时决策」小节");
  } else {
    const { prose, tables } = splitSectionContent(activeSection.lines);
    const sentenceLines = prose.filter((line) => line.includes(EMPTY_SENTENCE));
    const sentencePresent = sentenceLines.length > 0;
    if (sentencePresent) {
      const exactSole = prose.length === 1 && prose[0] === EMPTY_SENTENCE;
      if (tables.length > 0) report("「当前临时决策」中空态原句与活动表不得混写");
      else if (!exactSole) report(`「当前临时决策」空态原句须独占：${EMPTY_SENTENCE}`);
    } else if (tables.length === 0) {
      report("「当前临时决策」须为原句或非空活动表");
    } else {
      if (tables.length > 1) report("「当前临时决策」存在多个活动表");
      const table = parseTable(tables[0], ACTIVE_COLUMNS, "当前临时决策活动表", report);
      if (table.ok) {
        if (table.rows.length === 0) report("「当前临时决策」活动表不得为空表");
        for (const row of table.rows) {
          const id = row.get("编号");
          const scope = row.get("范围");
          const expiry = row.get("失效条件");
          const owner = row.get("负责人");
          const deadline = row.get("升级期限");
          if (!id || id === DASH) {
            report("当前临时决策活动表存在缺少编号的行");
            continue;
          }
          if (!ID_RE.test(id)) {
            report(`当前临时决策活动表编号不合法（须以 TD- 开头，后缀至少一字符且不含空白）：${id}`);
          }
          if (active.has(id)) report(`当前临时决策活动表编号重复：${id}`);
          if (FROZEN_ARCHIVE_IDS.has(id)) report(`活动表不得复用已归档编号：${id}`);
          for (const [name, value] of [["范围", scope], ["失效条件", expiry], ["负责人", owner]]) {
            if (!value || value === DASH) report(`当前临时决策 ${id} 缺少必填字段「${name}」`);
          }
          if (!activeRefs.has(id)) activeRefs.set(id, []);
          for (const fieldName of ["范围", "失效条件", "负责人"]) {
            const value = row.get(fieldName);
            if (!value || value === DASH) continue;
            const { links, leftover } = extractLinks(value);
            if (/\[[^\]\n]*\]\(/.test(leftover)) {
              report(`当前临时决策 ${id} 字段「${fieldName}」存在未闭合的 Markdown 链接：${value}`);
            }
            for (const link of links) {
              const resolved = resolveLinkTarget(link.target);
              if (resolved.error) {
                report(`当前临时决策 ${id} 字段「${fieldName}」${resolved.error}`);
                continue;
              }
              activeRefs.get(id).push(resolved.key);
              pendingRefs.push({ ref: resolved.key, context: `当前临时决策 ${id} 字段「${fieldName}」` });
            }
          }
          if (!deadline || deadline === DASH) {
            report(`当前临时决策 ${id} 缺少升级期限`);
          } else if (!isValidDate(deadline)) {
            report(`当前临时决策 ${id} 升级期限须为真实日历日期 YYYY-MM-DD：${deadline}`);
          } else if (final && deadline < today) {
            report(`当前临时决策 ${id} 升级期限 ${deadline} 已过期（今天 ${today}）`);
          }
          active.set(id, deadline);
          activeOwners.set(id, owner);
        }
      }
    }
  }

  // ---------- 已升格临时决策（冻结六条） ----------
  const archiveSection = sections.get("archive");
  const archiveRefs = [];
  if (!archiveSection) {
    report("缺少「### 已升格临时决策（归档，编号保留供旧 Spec 引用）」小节");
  } else {
    const { tables } = splitSectionContent(archiveSection.lines);
    if (tables.length === 0) {
      report("「已升格临时决策」缺少归档表");
    } else {
      if (tables.length > 1) report("「已升格临时决策」存在多个表格");
      const table = parseTable(tables[0], ARCHIVE_COLUMNS, "已升格临时决策归档表", report);
      if (table.ok) {
        if (table.rows.length !== FROZEN_ARCHIVE.length) {
          report(`已升格临时决策归档表须逐行保留冻结的 ${FROZEN_ARCHIVE.length} 条记录，实为 ${table.rows.length} 条`);
        }
        const limit = Math.min(table.rows.length, FROZEN_ARCHIVE.length);
        for (let i = 0; i < limit; i += 1) {
          const row = table.rows[i];
          const expected = FROZEN_ARCHIVE[i];
          const same = expected.every((cell, idx) => (row.cells[idx] ?? "") === cell);
          if (!same) {
            report(`已升格临时决策归档第 ${i + 1} 行与冻结记录不一致（应为 ${expected[0]} 原样保留）`);
            continue;
          }
          // 原字段已逐格精确冻结（含 § 与括注文字），此处只校验其中的仓内相对链接目标。
          const { links } = extractLinks(row.get("升格到"));
          if (links.length === 0) {
            report(`已升格临时决策归档 ${expected[0]} 的原去向须为仓内相对 Markdown 链接`);
            continue;
          }
          for (const link of links) {
            const resolved = resolveLinkTarget(link.target);
            if (resolved.error) {
              report(`已升格临时决策归档 ${expected[0]} 原去向${resolved.error}`);
              continue;
            }
            archiveRefs.push({ ref: resolved.key, context: `已升格临时决策归档 ${expected[0]} 原去向` });
          }
        }
      }
    }
  }

  // ---------- 临时决策处置历史 ----------
  const eventsSection = sections.get("events");
  if (!eventsSection) {
    if (!legacy) report("缺少「### 临时决策处置历史」小节");
  } else {
    const { tables } = splitSectionContent(eventsSection.lines);
    if (tables.length === 0) {
      report("「临时决策处置历史」缺少处置历史表");
    } else {
      if (tables.length > 1) report("「临时决策处置历史」存在多个表格");
      const table = parseTable(tables[0], EVENT_COLUMNS, "临时决策处置历史表", report);
      if (table.ok) {
        const rowsById = new Map();
        for (const row of table.rows) {
          const id = row.get("编号");
          const orderRaw = row.get("次序");
          const action = row.get("动作");
          const date = row.get("日期");
          const from = row.get("原期限");
          const label = id ? `${id}（次序 ${orderRaw || "?"}）` : `（次序 ${orderRaw || "?"}）`;
          if (!id || id === DASH) {
            report("处置历史存在缺少编号的行");
            continue;
          }
          if (!ID_RE.test(id)) {
            report(`处置历史 ${label} 编号不合法（须以 TD- 开头，后缀至少一字符且不含空白）：${id}`);
          }
          for (const name of ["编号", "次序", "动作", "日期", "原期限", "责任人", "复核人", "理由", "依据", "裁决"]) {
            const value = row.get(name);
            if (!value || value === DASH) report(`处置历史 ${label} 缺少必填字段「${name}」`);
          }
          if (FROZEN_ARCHIVE_IDS.has(id)) report(`处置历史不得为已归档编号追加事件：${id}`);
          const order = /^[1-9]\d*$/.test(orderRaw) ? Number(orderRaw) : NaN;
          if (!Number.isInteger(order)) report(`处置历史 ${label} 次序须为从 1 起的正整数：${orderRaw}`);
          if (!ACTIONS.has(action)) report(`处置历史 ${label} 动作不合法：${action}`);
          const dateOk = isValidDate(date);
          if (!dateOk) report(`处置历史 ${label} 日期须为真实日历日期 YYYY-MM-DD：${date}`);
          else if (date > today) report(`处置历史 ${label} 处置日期 ${date} 晚于 UTC 当天 ${today}`);
          if (!isValidDate(from)) report(`处置历史 ${label} 原期限须为真实日历日期 YYYY-MM-DD：${from}`);

          const refs = [];
          const markLink = (fieldName) => {
            const value = row.get(fieldName);
            const { links, leftover } = extractLinks(value);
            if (links.length === 0 || leftover !== "") {
              report(`处置历史 ${label} 字段「${fieldName}」须为仓内相对 Markdown 链接：${value}`);
              return;
            }
            for (const link of links) {
              const resolved = resolveLinkTarget(link.target);
              if (resolved.error) {
                report(`处置历史 ${label} 字段「${fieldName}」${resolved.error}`);
                continue;
              }
              refs.push(resolved.key);
              pendingRefs.push({ ref: resolved.key, context: `处置历史 ${label} 字段「${fieldName}」` });
            }
          };
          const requireText = (fieldName) => {
            const value = row.get(fieldName);
            if (!value || value === DASH) report(`处置历史 ${label} 缺少字段「${fieldName}」`);
          };
          const requireDash = (...fieldNames) => {
            for (const fieldName of fieldNames) {
              if (row.get(fieldName) !== DASH) {
                report(`处置历史 ${label} 动作「${action}」不适用字段「${fieldName}」应填 ${DASH}`);
              }
            }
          };

          let to = null;
          if (ACTIONS.has(action)) {
            // 依据、裁决对五种动作均必填且为链接
            markLink("依据");
            markLink("裁决");
            if (action === "升格") {
              markLink("承接");
              markLink("验证");
              requireDash("差异", "影响", "下一步", "新期限");
            } else if (action === "修订后升格") {
              markLink("承接");
              markLink("验证");
              requireText("差异");
              requireDash("影响", "下一步", "新期限");
            } else if (action === "被替代") {
              markLink("承接");
              requireText("影响");
              requireDash("验证", "差异", "下一步", "新期限");
            } else if (action === "废止") {
              if (row.get("承接") !== DASH) markLink("承接");
              requireText("影响");
              requireDash("验证", "差异", "下一步", "新期限");
            } else if (action === "延期") {
              requireText("下一步");
              requireDash("承接", "验证", "差异", "影响");
              const newDate = row.get("新期限");
              if (!newDate || newDate === DASH) {
                report(`处置历史 ${label} 延期缺少新期限`);
              } else if (!isValidDate(newDate)) {
                report(`处置历史 ${label} 延期新期限须为真实日历日期 YYYY-MM-DD：${newDate}`);
              } else {
                if (isValidDate(from) && newDate <= from) {
                  report(`处置历史 ${label} 延期新期限 ${newDate} 须严格晚于原期限 ${from}`);
                }
                if (dateOk && newDate <= date) {
                  report(`处置历史 ${label} 延期新期限 ${newDate} 须严格晚于处置日期 ${date}`);
                }
                to = newDate;
              }
            }
          } else {
            // 动作不合法时仍尽量检查依据/裁决链接
            if (row.get("依据") !== DASH && row.get("依据")) markLink("依据");
            if (row.get("裁决") !== DASH && row.get("裁决")) markLink("裁决");
          }

          if (!Number.isInteger(order)) continue;
          if (!rowsById.has(id)) rowsById.set(id, []);
          rowsById.get(id).push({ raw: row.raw, from, to, action, refs, date, order, owner: row.get("责任人") });
        }

        for (const [id, list] of rowsById) {
          list.sort((a, b) => a.order - b.order);
          const seenOrders = new Set();
          let prev = null;
          let terminated = false;
          for (let k = 0; k < list.length; k += 1) {
            const item = list[k];
            if (seenOrders.has(item.order)) {
              report(`处置历史 ${id} 存在重复事件键（编号与次序）：次序 ${item.order}`);
            }
            seenOrders.add(item.order);
            if (k === 0 && item.order !== 1) {
              report(`处置历史 ${id} 次序须从 1 连续递增，实为从 ${item.order} 起始`);
            }
            if (prev && item.order !== prev.order + 1) {
              report(`处置历史 ${id} 次序不连续：${prev.order} 之后为 ${item.order}`);
            }
            if (prev && isValidDate(prev.date) && isValidDate(item.date) && item.date < prev.date) {
              report(`处置历史 ${id} 处置日期逆序：次序 ${item.order} 的 ${item.date} 早于次序 ${prev.order} 的 ${prev.date}`);
            }
            if (terminated) {
              report(`处置历史 ${id} 已终止后仍追加事件：次序 ${item.order}`);
            }
            if (prev && item.from !== prev.to) {
              report(`处置历史 ${id} 原期限不衔接：次序 ${item.order} 原期限 ${item.from} 与前一事件新期限 ${prev.to ?? DASH} 不一致`);
            }
            if (item.action && TERMINAL_ACTIONS.has(item.action)) terminated = true;
            prev = item;
          }
          events.set(id, list.map(({ raw, from, to, action, refs, owner }) => ({ raw, from, to, action, refs, owner })));
        }
      }
    }
  }

  // ---------- 当前活动表与处置历史的衔接 ----------
  for (const [id, list] of events) {
    if (list.length === 0) continue;
    const last = list[list.length - 1];
    const isActive = active.has(id);
    if (last.action && TERMINAL_ACTIONS.has(last.action)) {
      if (isActive) report(`已终止编号不得继续列于活动表：${id}`);
    } else if (last.action === "延期") {
      if (!isActive) {
        report(`延期后的编号须保留于活动表：${id}`);
      } else {
        if (last.to && active.get(id) !== last.to) {
          report(`活动表 ${id} 升级期限 ${active.get(id)} 与最后延期新期限 ${last.to} 不一致`);
        }
        const activeOwner = activeOwners.get(id);
        if (last.owner && last.owner !== DASH && activeOwner && activeOwner !== DASH && activeOwner !== last.owner) {
          report(`活动表 ${id} 负责人 ${activeOwner} 与最后延期责任人 ${last.owner} 不一致`);
        }
      }
    }
  }

  // ---------- 历史引用迁移 ----------
  const migrationsSection = sections.get("migrations");
  if (!migrationsSection) {
    if (!legacy) report("缺少「### 历史引用迁移」小节");
  } else {
    const { tables } = splitSectionContent(migrationsSection.lines);
    if (tables.length === 0) {
      report("「历史引用迁移」缺少迁移表");
    } else {
      if (tables.length > 1) report("「历史引用迁移」存在多个表格");
      const table = parseTable(tables[0], MIGRATION_COLUMNS, "历史引用迁移表", report);
      if (table.ok) {
        for (const row of table.rows) {
          const raw = row.raw;
          const sourceValue = row.get("原引用");
          const targetValue = row.get("后继引用");
          const date = row.get("日期");
          const decisionValue = row.get("裁决");
          const refs = [];
          let sourceKey = null;
          let targetKey = null;
          const parseMigrationCell = (fieldName, value, allowDash = false) => {
            if (allowDash && value === DASH) return null;
            const { links, leftover } = extractLinks(value || "");
            if (links.length !== 1 || leftover !== "") {
              report(`历史引用迁移 ${raw} 字段「${fieldName}」须为单个仓内相对 Markdown 链接`);
              return null;
            }
            const resolved = resolveLinkTarget(links[0].target);
            if (resolved.error) {
              report(`历史引用迁移 ${raw} 字段「${fieldName}」${resolved.error}`);
              return null;
            }
            return resolved.key;
          };
          sourceKey = parseMigrationCell("原引用", sourceValue);
          targetKey = parseMigrationCell("后继引用", targetValue);
          const decisionKey = parseMigrationCell("裁决", decisionValue);
          if (!isValidDate(date)) {
            report(`历史引用迁移 ${raw} 日期须为真实日历日期 YYYY-MM-DD：${date}`);
          } else if (date > today) {
            report(`历史引用迁移 ${raw} 日期 ${date} 晚于 UTC 当天 ${today}`);
          }
          if (sourceKey) refs.push(sourceKey);
          if (targetKey) refs.push(targetKey);
          if (decisionKey) refs.push(decisionKey);
          migrations.push({ raw, refs });

          if (sourceKey) {
            if (migrationMap.has(sourceKey)) {
              ambiguousMigrationKeys.add(sourceKey);
              report(`历史引用迁移存在同键重复（分叉）：${sourceKey}`);
            } else {
              migrationMap.set(sourceKey, { toKey: targetKey, rowIndex: migrations.length - 1 });
            }
          }
          for (const [fieldName, key] of [["原引用", sourceKey], ["后继引用", targetKey], ["裁决", decisionKey]]) {
            if (key) pendingRefs.push({ ref: key, context: `历史引用迁移 ${raw} 字段「${fieldName}」` });
          }
        }
      }
    }
  }

  // ---------- 历史引用迁移拓扑：独立检查迁移图环路（与终点是否直接有效无关） ----------
  const reportedCycles = new Set();
  for (const start of migrationMap.keys()) {
    const chain = [];
    const indexInChain = new Map();
    let current = start;
    while (current && migrationMap.has(current)) {
      if (indexInChain.has(current)) {
        const cycle = chain.slice(indexInChain.get(current)).concat(current);
        const signature = [...new Set(cycle)].sort().join("\u0000");
        if (!reportedCycles.has(signature)) {
          reportedCycles.add(signature);
          report(`历史引用迁移存在环路：${cycle.join(" → ")}`);
        }
        break;
      }
      indexInChain.set(current, chain.length);
      chain.push(current);
      current = migrationMap.get(current).toKey;
    }
  }

  // ---------- 历史引用可达性（直接有效或沿唯一后继逐步解析到有效目标） ----------
  const resolveRef = (startRef) => {
    if (direct(startRef)) return { ok: true };
    let current = startRef;
    const visited = new Set();
    for (let step = 0; step < 10000; step += 1) {
      if (visited.has(current)) return { ok: false, reason: `迁移环路上遇到 ${current}` };
      visited.add(current);
      if (ambiguousMigrationKeys.has(current)) return { ok: false, reason: `${current} 存在同键重复迁移，去向不唯一` };
      const mapping = migrationMap.get(current);
      if (!mapping) return { ok: false, reason: `缺少 ${current} 的迁移映射且该引用已失效` };
      if (!mapping.toKey) return { ok: false, reason: `${current} 的迁移后继缺失` };
      if (direct(mapping.toKey)) return { ok: true };
      current = mapping.toKey;
    }
    return { ok: false, reason: "迁移链路过长或成环" };
  };

  for (const { ref, context } of [...archiveRefs, ...pendingRefs]) {
    const result = resolveRef(ref);
    if (!result.ok) report(`${context} 引用不可达：${result.reason}`);
  }

  return { active, activeRefs, events, migrations, direct };
}
