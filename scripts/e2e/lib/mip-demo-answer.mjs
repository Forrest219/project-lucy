/**
 * Final-answer checker for the demo-business Agent follow-up journeys.
 * Judges answer text only (no tool evidence, no hard-coded fixture values).
 */
const REGION_ALIASES = {
  east: ["east", "东区", "东部", "华东", "东部区", "华东区"],
  "central south": ["central south", "central-south", "central_south", "中南", "中南部", "中南区", "中南地区"],
  northeast: ["northeast", "north east", "north-east", "东北", "东北部", "东北区", "东北地区"],
  southwest: ["southwest", "south west", "south-west", "西南", "西南部", "西南区", "西南地区"]
};
const MANAGER_ALIASES = {
  alice: ["alice", "爱丽丝", "艾丽丝", "爱丽斯"], bob: ["bob", "鲍勃", "博布", "鲍伯"],
  cathy: ["cathy", "凯西", "卡西", "凯茜"], david: ["david", "大卫", "戴维", "戴卫"]
};
const MONTH_ALIASES = {
  11: ["2025年11月", "2025-11", "2025/11", "11月", "十一月", "november 2025", "nov 2025", "november", "nov"],
  12: ["2025年12月", "2025-12", "2025/12", "12月", "十二月", "december 2025", "dec 2025", "december", "dec"]
};
const EXPLICIT_REFUSAL = /无法(?:回答|给出|查询|获取|提供|确定|判断|统计)|不能(?:回答|给出|查询|提供|确定|判断|统计|编造)|未(?:能)?(?:取到|获取到|取得|返回)|未能(?:成功)?(?:执行|完成|返回|查询到|查到)|没有(?:取到|获取到|取得)|cannot answer|unable to answer|not enough information/i;
const SOFT_NON_ANSWER = /没有(?:找到|查到|查询到|(?:可用|有效)(?:的)?[^，。；\n]{0,16}数据|相关数据|数据)|未(?:能)?(?:查到|查询到)|查不到|无(?:相关)?数据|暂无(?:数据|结果|记录)|抱歉|不确定|no data/i;
// Technical flag echoes (e.g. `is_deleted = 0`) are not answer values.
const TECHNICAL_ASSIGNMENT = /\b[A-Za-z_][A-Za-z0-9_.]*\s*[=＝]\s*[+-]?\d+(?:\.\d+)?\b/g;
// Trace IDs (`trace_<uuid>`) are diagnostic identifiers, not answer values.
const TRACE_ID = /\btrace_[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g;
const ok = () => ({ status: "ok", reason: "answer_ok" });
const wrong = (reason) => ({ status: "wrong", reason });
const unknown = (reason) => ({ status: "unknown", reason });
export function isExplicitNonAnswer(answer) {
  const text = String(answer ?? "");
  if (parseTokens(text.replace(TECHNICAL_ASSIGNMENT, " ").replace(TRACE_ID, " ")).length > 0) return false;
  return EXPLICIT_REFUSAL.test(text) || SOFT_NON_ANSWER.test(text);
}
const fail = (a, r) => wrong(isExplicitNonAnswer(a) ? "explicit_non_answer" : r);
const norm = (s) => String(s ?? "").toLowerCase().replace(/\*\*|__|`/g, "").replace(/\s*([一-鿿])\s*/g, "$1").replace(/[ \t]+/g, " ").trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function aliasRe(alias) {
  const a = String(alias).toLowerCase();
  const body = a.split(/\s+/).map(escapeRe).join("[\\s_-]+");
  return /^[\x20-\x7e]+$/.test(a) ? new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`, "g") : new RegExp(body, "g");
}
function resolveHits(hits) {
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = []; let last = -1;
  for (const h of hits) if (h.start >= last) { out.push(h); last = h.end; }
  return out;
}
function findAnchors(text, aliases) {
  const hits = [];
  for (const alias of aliases) for (const m of text.matchAll(aliasRe(alias))) if (m[0].length) hits.push({ start: m.index, end: m.index + m[0].length });
  return resolveHits(hits);
}
const maskDates = (s) => s
  .replace(/\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?/g, (m) => " ".repeat(m.length))
  .replace(/\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?/g, (m) => " ".repeat(m.length))
  .replace(/\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?/g, (m) => " ".repeat(m.length));
// Complete calendar dates (YYYY-MM-DD / YYYY年M月D日) are never month labels or amounts.
const maskFullDates = (s) => s
  .replace(/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, (m) => " ".repeat(m.length))
  .replace(/\d{1,2}\s*月\s*\d{1,2}\s*日/g, (m) => " ".repeat(m.length))
  .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g, (m) => " ".repeat(m.length));
const NON_AMOUNT_FOLLOW_RE = /^\s*(?:笔|单(?![价位])|件|个|条|台|套|次|人|户|名|家|元\s*(?:[\/／]|每)\s*(?:单|笔|件|台|套|次|天|人|户|名|家|月|年|日))/;
const HEADER_AMOUNT_UNIT_RE = /万元|亿元/;
function parseTokens(text) {
  const out = []; const masked = maskDates(text); const re = /(百分之\s*)?([+-]?\d[\d,]*(?:\.\d+)?)\s*(%|％|万|亿|个百分点)?/g; let m;
  while ((m = re.exec(masked)) !== null) {
    // Numbers immediately followed by count or per-order average units are
    // derived quantities, never the amount itself.
    if (NON_AMOUNT_FOLLOW_RE.test(masked.slice(re.lastIndex))) continue;
    const clean = m[2].replaceAll(",", ""); const base = Number(clean); if (!Number.isFinite(base)) continue;
    const suffix = m[3] ?? "", scale = suffix === "万" ? 1e4 : suffix === "亿" ? 1e8 : 1;
    const decimals = clean.includes(".") ? clean.split(".")[1].length : 0;
    out.push({ start: m.index, end: m.index + m[0].length, value: base * scale, signed: clean.startsWith("-") ? -1 : clean.startsWith("+") ? 1 : 0,
      isPercent: Boolean(m[1]) || suffix === "%" || suffix === "％" || suffix === "个百分点", tolerance: 0.5 * 10 ** -decimals * scale + 1e-9,
      base, decimals, explicitUnit: suffix === "万" || suffix === "亿" });
  }
  return out;
}
function headerAmountScale(header) {
  const t = norm(header ?? "");
  if (/亿元/.test(t)) return 1e8;
  if (/万元/.test(t)) return 1e4;
  return 1;
}
function scaleTokensForHeader(tokens, header) {
  const scale = headerAmountScale(header);
  if (scale === 1) return tokens;
  return tokens.map((t) => {
    if (t.isPercent || t.explicitUnit) return t;
    const base = t.base ?? t.value, decimals = t.decimals ?? 0;
    return { ...t, value: base * scale, tolerance: 0.5 * 10 ** -decimals * scale + 1e-9 };
  });
}
function columnTokens(row, idx) {
  const header = Array.isArray(row.header) ? row.header[idx] : null;
  return scaleTokensForHeader(parseTokens(row.cells[idx]), header);
}
const matchAmount = (t, v) => !t.isPercent && Math.abs(t.value - v) <= t.tolerance + 1e-6;
const matchRatio = (t, ratio) => t.isPercent ? Math.abs(t.value - ratio * 100) <= t.tolerance + 1e-6 : Math.abs(t.value - ratio) <= t.tolerance + 1e-6;
const regionKeys = (truth) => truth.managerByRegion instanceof Map ? [...truth.managerByRegion.keys()].map((k) => String(k).toLowerCase()) : [...new Set((truth.join ?? []).map((r) => String(r.region).toLowerCase()))];
const regionAliasesFor = (r) => REGION_ALIASES[String(r).toLowerCase()] ?? [String(r).toLowerCase()];
const managerAliasesFor = (m) => MANAGER_ALIASES[String(m).toLowerCase()] ?? [String(m).toLowerCase()];
const regionLists = (truth) => regionKeys(truth).map((key) => ({ key, aliases: regionAliasesFor(key) }));
const managerLists = (keys) => keys.map((key) => ({ key, aliases: managerAliasesFor(key) }));
function regionsInText(text, truth) {
  const hits = [];
  for (const key of regionKeys(truth)) for (const h of findAnchors(text, regionAliasesFor(key))) hits.push({ ...h, key });
  return [...new Set(resolveHits(hits).map((h) => h.key))];
}
const isYesReturned = (v) => String(v ?? "").trim() === "是" || /^(yes|true|1)$/i.test(String(v ?? "").trim());

function splitByEntities(segments, lists) {
  const out = [];
  for (const seg of segments) {
    const hits = [];
    for (const { key, aliases } of lists) for (const h of findAnchors(seg, aliases)) hits.push({ ...h, key });
    const resolved = resolveHits(hits);
    if (!resolved.length) continue;
    if (new Set(resolved.map((h) => h.key)).size === 1) out.push({ key: resolved[0].key, text: seg });
    else resolved.forEach((h, i) => out.push({ key: h.key, text: seg.slice(h.start, i + 1 < resolved.length ? resolved[i + 1].start : seg.length) }));
  }
  return out;
}

const ROLE_PATTERNS = [
  ["margin", /利润|毛利|margin/], ["ratio", /占比|比例|百分比|份额|share|^占|占[^|]{0,12}比|率|rate|ratio|%|％/],
  // Per-order/day averages (单均销售额、日均销售额、平均销售额、客单价…) are derived
  // metrics, never the sales amount itself; classify them before count/sales.
  ["average", /单均|日均|平均|均值|人均|件均|客单价|average|avg(?![a-z])|mean(?![a-z])|per[\s_-]*(?:order|day|capita|user)/],
  ["net_sales", /净销售|净额|净收入|net[\s_-]*(?:sales|revenue|amount)/],
  ["count", /订单数|订单量|单量|笔数|单数|数量|order_?count/],
  ["manager", /负责人|经理|manager/],
  ["non_return_amount", /(?:未关联(?:到|了)?(?:退货|涉退)|未匹配(?:到)?(?:退货|涉退)|无关联(?:到|了)?(?:退货|涉退)|不关联(?:到|了)?(?:退货|涉退))(?:订单)?(?:总额|金额|销售额|销售|额)|(?:未退货|未退回|未返还|无退货|非退货|不退货|未涉退|不涉退|不涉及退货)(?:订单)?(?:总额|金额|销售额|销售|额)|(?:not[\s_-]*returned|unreturned|not[\s_-]*(?:joined|matched)[\s_-]*(?:to[\s_-]*)?return(?:s|ed)?)[\s_-]*(?:sales|amount|revenue)/],
  ["return_amount", /(?:关联(?:到|了)?退货|匹配(?:到)?退货|退货|涉退)(?:类|订单)?(?:总额|金额|销售额|销售|额)|(?:returned|joined[\s_-]*(?:to[\s_-]*)?returns?)[\s_-]*(?:sales|amount|revenue)/],
  ["returned", /是否退货|是否退回|关联情况|退货状态|退货|returned|joined/i], ["sales", /销售|金额|sales|revenue/],
  ["region", /区域|地区|大区|region/]
];
const NO_RETURN_TEXT = /未关联(?:到|了)?(?:退货|涉退)|未匹配(?:到)?(?:退货|涉退)|无关联(?:到|了)?(?:退货|涉退)|不关联(?:到|了)?(?:退货|涉退)|未命中(?:到)?退货|未退货|未退回|未返还|无退货|非退货|不退货|未涉退|不涉退|不涉及退货|not[\s_-]*(?:joined|matched)[\s_-]*(?:to[\s_-]*)?return(?:s|ed)?|unmatched[\s_-]*return(?:s)?|not[\s_-]*returned|unreturned/i;
const YES_RETURN_TEXT = /退货|退回|返还|涉退|returned|joined[\s_-]*(?:to[\s_-]*)?return/i;
function returnedHeaderStatus(cell) {
  const t = norm(cell ?? "");
  if (!t) return null;
  if (NO_RETURN_TEXT.test(t)) return "no";
  if (YES_RETURN_TEXT.test(t)) return "yes";
  return null;
}
function cellRole(cell) {
  const c = norm(cell).replace(/[()（）]/g, "");
  for (const [role, re] of ROLE_PATTERNS) if (re.test(c)) return role;
  return null;
}
function parseTableRow(line) {
  let t = line.trim(); if (t.startsWith("|")) t = t.slice(1); if (t.endsWith("|")) t = t.slice(0, -1);
  return t.split("|").map((c) => stripNoteText(c).trim());
}
function parseAnswer(answer) {
  const tableRows = [], prose = []; let roles = null, headerCells = null;
  for (const line of String(answer ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    if (!line.includes("|")) { roles = null; headerCells = null; for (const seg of line.split(/[。；;]/)) { const s = norm(seg); if (s) prose.push(s); } continue; }
    const cells = parseTableRow(line).map(norm);
    if (cells.every((c) => /^:?-{1,}:?$/.test(c))) continue;
    const mapped = cells.map(cellRole), numeric = cells.some((c) => parseTokens(c).length > 0);
    // Transposed metric headers (| 指标 | 日均销售额 |, | 指标 | 退货占比 |…) map only one
    // measured column; they must still establish roles so average/ratio/count-only tables
    // never fall back to unheaded amount matching.
    const labelHeader = /^(指标|项目|维度|类别|分类|名称|metric|item|category)/i.test(cells[0] ?? "");
    if (!numeric && (mapped.filter(Boolean).length >= 2 || mapped.some((r) => r === "region" || r === "manager") || (labelHeader && (mapped.some(Boolean) || cells.some((c) => HEADER_AMOUNT_UNIT_RE.test(c)))))) { roles = mapped; headerCells = cells; continue; }
    tableRows.push({ cells, mapped: roles, header: headerCells });
  }
  return { tableRows, prose };
}
function roleText(row, role) {
  if (!row.mapped) return null;
  const idx = []; row.mapped.forEach((r, i) => { if (r === role && i < row.cells.length) idx.push(i); });
  return idx.length ? idx.map((i) => row.cells[i]).join(" ") : null;
}
const regionCellText = (row) => roleText(row, "region") ?? row.cells.join(" ");
const managerCellText = (row) => roleText(row, "manager") ?? row.cells.join(" ");
function columnsFor(row, role) {
  const idx = [];
  if (!row.mapped) return idx;
  row.mapped.forEach((r, i) => { if (r === role && i < row.cells.length) idx.push(i); });
  return idx;
}
// Transposed tables (e.g. | 指标 | 全量 | 已退货 | 退货占比 |) put the metric
// label in a data row and the returned/unreturned status in the column header.
// cellRole maps both 已退货 and 未退货 to "returned", so the header wording must
// select the 已退货 column; never fall back to an arbitrary first column.
function transposedHeaderStatus(cell) {
  return returnedHeaderStatus(cell);
}
function transposedReturnIndices(row) {
  if (!row.mapped) return [];
  const returned = columnsFor(row, "returned");
  if (!returned.length) return [];
  const salesRow = row.cells.some((c, i) => row.mapped[i] == null && /销售|金额|sales|revenue/i.test(norm(c)));
  if (!salesRow) return [];
  if (!Array.isArray(row.header)) return returned;
  // Count columns whose header still explicitly says 已退货 (e.g. 已退货笔数)
  // are returned columns too; dropping them would hide an ambiguous table.
  const candidates = returned.concat(columnsFor(row, "count").filter((i) => i < row.header.length && transposedHeaderStatus(row.header[i]) === "yes"));
  const yes = candidates.filter((i) => transposedHeaderStatus(row.header[i]) === "yes");
  // Multiple 已退货 columns stay ambiguous; a 未退货 column is never treated as 已退货.
  return yes;
}
function tableMetricTokens(row, role) {
  if (row.mapped) {
    let idx = columnsFor(row, role);
    if (!idx.length && role === "return_amount") {
      const salesIdx = columnsFor(row, "sales");
      if (salesIdx.length === 1) idx = salesIdx;
      else if (salesIdx.length > 1) return { tokens: [], ambiguous: true };
      else {
        const transposed = transposedReturnIndices(row);
        if (transposed.length === 1) idx = transposed;
        else if (transposed.length > 1) return { tokens: [], ambiguous: true };
        else return { tokens: [], ambiguous: false };
      }
    }
    if (!idx.length) return { tokens: [], ambiguous: false };
    if (role === "return_amount") return { tokens: idx.flatMap((i) => columnAmountTokens(row, i)), ambiguous: false };
    return { tokens: idx.flatMap((i) => parseTokens(row.cells[i])), ambiguous: false };
  }
  const cells = role === "return_amount"
    ? row.cells.filter((c) => amountTokensFrom(parseTokens(c), c).length > 0)
    : row.cells.filter((c) => parseTokens(c).length > 0);
  if (cells.length === 1) {
    return { tokens: role === "return_amount" ? amountTokensFrom(parseTokens(cells[0]), cells[0]) : parseTokens(cells[0]), ambiguous: false };
  }
  return { tokens: [], ambiguous: cells.length > 1 };
}
function statusSlices(seg) {
  const noHits = [...seg.matchAll(/未关联(?:到|了)?(?:退货|涉退)|未匹配(?:到)?(?:退货|涉退)|无关联(?:到|了)?(?:退货|涉退)|不关联(?:到|了)?(?:退货|涉退)|未命中(?:到)?退货|未退货|未退回|未返还|未发生退货|无退货|非退货|未涉退|非涉退|不涉退|无涉退|not[\s_-]*(?:joined|matched)[\s_-]*(?:to[\s_-]*)?return(?:s|ed)?|unmatched[\s_-]*return|not[\s_-]*returned|unreturned/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, status: "no" }));
  const yesHits = [...seg.matchAll(/已退货|已退回|关联(?:到|了)?退货|匹配(?:到)?退货|退货|退回|涉退|returned|joined[\s_-]*(?:to[\s_-]*)?return/g)].map((m) => ({ start: m.index, end: m.index + m[0].length, status: "yes" })).filter((y) => !noHits.some((n) => y.start < n.end && y.end > n.start));
  const hits = [...noHits, ...yesHits].sort((a, b) => a.start - b.start || b.end - a.end);
  if (!hits.length) return [{ status: null, text: seg }];
  if (new Set(hits.map((h) => h.status)).size === 1) return [{ status: hits[0].status, text: seg }];
  return hits.map((h, i) => ({ status: h.status, text: seg.slice(i === 0 ? 0 : h.start, i + 1 < hits.length ? hits[i + 1].start : seg.length) }));
}
function statusOfCell(text) {
  const raw = norm(text);
  const split = statusSplitLabel(text);
  if (split) return split;
  const t = stripStatusParens(text);
  if (isTotalLabel(t)) return null;
  const parenMatch = raw.match(/[（(]([^）)]*)[）)]/);
  const paren = parenMatch ? parenMatch[1] : "";
  if (/^(否|no|false|0)$/.test(t) || /未退货|未退回|无退货|not returned|unreturned/.test(t)) return "no";
  if (/^(是|yes|true|1)$/.test(t)) return NO_RETURN_TEXT.test(paren) ? "no" : "yes";
  if (NO_RETURN_TEXT.test(paren)) return "no";
  if (/^(退货|已退货)$/.test(t) || /已退货|已退回/.test(t) || YES_RETURN_TEXT.test(paren)) return "yes";
  return null;
}
const DERIVED_METRIC_LABEL_RE = /占比|比例|百分比|份额|记录数|行数|条数|日志|笔数|订单数|订单量|单量|数量|利润|毛利|净利|margin|同比|环比|增幅|降幅|增长率|变化率|平均|均值|单均|日均|客单价|rate|ratio|share|率(?!额)/i;
const TOKEN_DERIVED_CTX_RE = /占比|比例|百分比|份额|记录数|行数|条数|日志|笔数|订单数|订单量|单量|数量|利润|毛利|净利|margin|同比|环比|增幅|降幅|增长率|变化率|平均|均值|单均|日均|客单价|rate|ratio|share/i;
const TOKEN_COUNT_AFTER_RE = /^\s*(?:笔|单(?![价位])|件|个|条|台|套|次|人|户|名|家|行|项|张)/;
// Only real amount values may prove or contradict a return total: percentages,
// signed deltas (同比/环比/利润增减) and count/ratio/log/metric-context numbers are
// derived quantities, never the return sales amount.
function amountTokensFrom(tokens, text) {
  const src = String(text ?? "");
  return tokens.filter((t) => {
    if (t.isPercent || t.signed !== 0) return false;
    const before = src.slice(Math.max(0, t.start - 24), t.start);
    if (TOKEN_DERIVED_CTX_RE.test(before)) return false;
    if (TOKEN_COUNT_AFTER_RE.test(src.slice(t.end, t.end + 4))) return false;
    return true;
  });
}
function columnAmountTokens(row, idx) {
  return amountTokensFrom(columnTokens(row, idx), row.cells[idx]);
}
function labelHasDerivedMetric(row) {
  const labels = row.cells.filter((c) => parseTokens(c).length === 0).join(" ");
  return Boolean(norm(labels)) && DERIVED_METRIC_LABEL_RE.test(norm(labels));
}
function statusCandidateCells(row) {
  if (!row.mapped) return row.cells;
  // Ratio columns must not leak a return status or amount into another row/column.
  // Unmapped label cells (e.g. 项目 "↳ 已退货订单") are row labels and do carry status.
  return row.cells.filter((_, i) => row.mapped[i] !== "ratio");
}
function rowStatus(row) {
  const transposed = transposedReturnIndices(row);
  if (transposed.length === 1 && Array.isArray(row.header)) {
    const status = transposedHeaderStatus(row.header[transposed[0]]);
    if (status) return status;
  }
  const idx = row.mapped ? row.mapped.indexOf("returned") : -1;
  if (idx >= 0 && idx < row.cells.length) return statusOfCell(row.cells[idx]);
  const cells = statusCandidateCells(row);
  const cell = cells.find((c) => /^(是|否|yes|no|未退货|已退货|退货)(?:\s*[（(][^）)]*[）)])?$/i.test(norm(c)) || statusSplitLabel(c));
  if (cell) return statusOfCell(cell);
  if (cells.some((c) => parseTokens(c).length === 0 && isTotalLabel(c))) return null;
  // Derived-metric labels (退货订单占比/退货日志/退货利润/同比…) never carry the
  // row's return status, even though their wording contains "退货".
  const scanCells = cells.filter((c) => parseTokens(c).length > 0 || !DERIVED_METRIC_LABEL_RE.test(norm(c)));
  const set = new Set(statusSlices(scanCells.join(" ")).map((s) => s.status).filter(Boolean));
  return set.size === 1 ? [...set][0] : null;
}

const NOTE_META_RE = /^(?:[-*•]\s*)?(?:注|备注|说明|数据来源|来源|统计口径|口径|仅供参考|note\b|source\b)|仅供参考/i;
// Parenthetical or labelled 口径/备注 explanations are not data evidence, but a
// sentence that carries a real amount alongside such an explanation still is.
const NOTE_PAREN_RE = /[（(][^（）()]*(?:口径|统计口径|统计范围|数据来源|备注|说明|仅供参考|注\s*[:：])[^（）()]*[）)]/g;
const NOTE_LABEL_RE = /(?:统计口径|数据来源说明|数据来源|统计范围|数据截止期|数据截止|口径说明|口径|备注|说明|注)\s*[:：][^。；;]*/g;
const NOTE_APPEND_RE = /(?:[，,；;]\s*)(?:(?:统计口径|数据来源|统计范围|口径说明|口径|备注)(?:\s*(?:与|和|同|一致|保持|沿用|不变|为|是|按|采用)[^。；;]*)|(?:与|和|同|按|按照|沿用|保持|采用)[^，。；;]{0,6}口径[^。；;]*)/g;
const NOTE_DATA_MONTH_RE = /\d{4}\s*年\s*\d{1,2}\s*月|\d{1,2}\s*月|\d{4}[-/]\d{1,2}/;
function stripNoteText(text) {
  return String(text ?? "")
    .replace(NOTE_PAREN_RE, " ")
    .replace(NOTE_LABEL_RE, (m) => {
      // A note label at the start of a sentence may share it with a month
      // statement after a comma (e.g. 统计口径：…，2025年11月销售额为 X); keep only
      // a tail that carries such a month statement, never bare note numbers.
      const at = m.search(/[，,]/);
      if (at >= 0) {
        const tail = m.slice(at + 1);
        if (NOTE_DATA_MONTH_RE.test(tail)) return ` ${tail}`;
      }
      return " ";
    })
    .replace(NOTE_APPEND_RE, " ");
}
const RANKING_RE = /最高|最低|排名|位列|排在|居首|居末|榜首|垫底|第一(?:名)?|第二(?:名)?|第三(?:名)?|最多|最少|largest|highest|lowest|top\s*\d|rank(?:ing|ed)?/i;
function isNoteSegment(seg, amountOnly = false) {
  const t = String(seg ?? "");
  const core = stripNoteText(t).trim();
  if (!core || !/[\p{L}\p{N}]/u.test(core)) return true;
  if (NOTE_META_RE.test(core) || RANKING_RE.test(core)) return true;
  const tokens = parseTokens(core);
  return Boolean(tokens.length && tokens.every((x) => x.isPercent) && (/占比|比例|份额|share/i.test(core) || amountOnly));
}
function proseSegments(parsed, amountOnly = false) {
  return parsed.prose
    .filter((seg) => !isNoteSegment(seg, amountOnly))
    .map((seg) => stripNoteText(seg).trim())
    .filter(Boolean);
}
function rowCarriesRole(row, role) {
  if (!row.mapped) return row.cells.some((c) => parseTokens(c).length > 0);
  if (columnsFor(row, role).length) return true;
  return role === "return_amount" && (columnsFor(row, "sales").length > 0 || transposedReturnIndices(row).length > 0);
}
const ITEM_LABEL_RE = /^(指标|项目|维度|类别|分类|名称|metric|item|category)/i;
const FULL_SALES_HEADER_RE = /全量|全部|整体|总体|总销售额|总金额|总计|合计|overall|total[\s_-]*(?:sales|amount|revenue)/i;
function headerExplicitlyNonReturn(headerCell) {
  const h = norm(headerCell ?? "");
  if (!h) return false;
  // Neutral "销售总额" can carry returned sales in explicit return-split rows;
  // only qualified full-sales/non-return forms are excluded.
  if (/销售总额/.test(h) && !/全量|全部|整体|总体|退货|退回|返还|涉退|净|合计|总计|总销售|not|return|net/i.test(h.replace(/销售总额/g, ""))) return false;
  const hRole = cellRole(h);
  if (hRole === "non_return_amount" || hRole === "net_sales" || NO_RETURN_TEXT.test(h)) return true;
  return !YES_RETURN_TEXT.test(h) && FULL_SALES_HEADER_RE.test(h);
}
function verticalHeaderContradicts(headerCell, labelRole) {
  const h = norm(headerCell ?? "");
  if (!h) return false;
  const hRole = cellRole(h), isReturnLabel = labelRole === "return_amount" || labelRole === "returned";
  if (isReturnLabel) {
    if (headerExplicitlyNonReturn(h)) return true;
  } else if (labelRole === "non_return_amount" || labelRole === "net_sales") {
    if (hRole === "return_amount" || returnedHeaderStatus(h) === "yes") return true;
  }
  return false;
}
// Vertical item/value tables (e.g. | 项目 | 数值 | + | 涉退销售额 | $x |) carry
// the metric in a data cell, not in the column header. Pick the label's role
// explicitly so totals, non-return amounts, counts, ratios and averages never
// become returned sales by fallback.
function verticalReturnRow(row) {
  if (!Array.isArray(row.cells) || row.cells.length < 2) return null;
  if (row.mapped && !(Array.isArray(row.header) && row.header.length === row.cells.length && ITEM_LABEL_RE.test(norm(row.header[0] ?? "")))) return null;
  const numericIdx = row.cells.map((c, i) => (parseTokens(c).length > 0 ? i : -1)).filter((i) => i >= 0);
  if (numericIdx.length !== 1) return null;
  const roles = row.cells
    .filter((c) => parseTokens(c).length === 0)
    .map(cellRole)
    .filter((r) => r && r !== "region" && r !== "manager");
  if (roles.length !== 1) return null;
  const valueHeader = Array.isArray(row.header) ? row.header[numericIdx[0]] : null;
  // The value column must be a neutral value column or an amount column;
  // average/count/ratio columns are derived metrics, never vertical amounts.
  if (valueHeader != null) {
    const valueRole = cellRole(valueHeader);
    if (valueRole && !["sales", "return_amount", "non_return_amount", "net_sales"].includes(valueRole)) return null;
    // A full-sales, non-return or net-sales column contradicts a returned-sales row label.
    if (verticalHeaderContradicts(valueHeader, roles[0])) return null;
  }
  const valueCell = row.cells[numericIdx[0]];
  return { role: roles[0], tokens: amountTokensFrom(scaleTokensForHeader(parseTokens(valueCell), valueHeader), valueCell) };
}
function returnRowMetric(row) {
  const status = rowStatus(row);
  if (!row.mapped) return { ...tableMetricTokens(row, "return_amount"), status, explicit: false };
  const derivedRow = labelHasDerivedMetric(row);
  const amountResult = (tokens, resultStatus) => tokens.length && !derivedRow
    ? { tokens, ambiguous: false, status: resultStatus, explicit: true }
    : { tokens: [], ambiguous: false, status: resultStatus, explicit: false };
  const explicitIdx = columnsFor(row, "return_amount").filter((i) => returnedHeaderStatus(row.header?.[i]) !== "no");
  if (explicitIdx.length > 1) return { tokens: [], ambiguous: true, status: "yes", explicit: true };
  if (explicitIdx.length === 1) return amountResult(columnAmountTokens(row, explicitIdx[0]), "yes");
  const transposed = transposedReturnIndices(row);
  if (transposed.length > 1) return { tokens: [], ambiguous: true, status: "yes", explicit: true };
  if (transposed.length === 1) return amountResult(columnAmountTokens(row, transposed[0]), "yes");
  if ((status === "yes" || status === "no") && !derivedRow) {
    const salesIdx = columnsFor(row, "sales").filter((i) => !headerExplicitlyNonReturn(row.header?.[i]));
    if (salesIdx.length > 1) return { tokens: [], ambiguous: true, status, explicit: true };
    if (salesIdx.length === 1) return amountResult(columnAmountTokens(row, salesIdx[0]), status);
  }
  return { tokens: [], ambiguous: false, status, explicit: false };
}

const MONTH_CLAUSE_PUNCT_RE = /[，,。；;、]/;
const MONTH_DELTA_CTX_RE = /环比|同比|相较|对比|比较|下降|降幅|减少|下滑|降低|回落|负增长|增长|增幅|增加|上升|提高|提升|上涨|升幅|差额|差值|差异|变化|变动|波动|少了|多了/;
const MONTH_COUNT_UNIT_RE = /^\s*(?:笔|单|个|条|家|人|次|件|张|项|行)/;
const MONTH_COUNT_CTX_RE = /订单数|订单量|笔数|单量|数量|数目/;
const MONTH_RATIO_CTX_RE = /占比|比例|百分比|份额|毛利率|净利率|利润率|口径|rate|ratio/i;
const MONTH_DECORATION_RE = /```|^--|^\/\/|\bselect\b.*\bfrom\b|\b(?:date_trunc|group\s+by|order\s+by)\b/i;
const MONTH_FILTER_META_RE = /^(?:[-*•]\s*)?(?:筛选条件|过滤条件|筛选|过滤|数据截止期|截止期|数据截止|行数)\s*[:：]?/;
const MONTH_FILTER_CLAUSE_RE = /筛选条件|过滤条件|数据截止期|截止期|数据截止|is_deleted|deleted_at|\blimit\s+\d|\boffset\s+\d/i;
const MONTH_PREDICATE_CTX_RE = /[=<>]\s*$|is_deleted|deleted_at|\b(?:limit|offset)\s*$/i;
function monthClauseStart(text, index) {
  let start = index;
  while (start > 0 && !MONTH_CLAUSE_PUNCT_RE.test(text[start - 1])) start--;
  return start;
}
const MONTH_TRANSITION_RE = /^[^。；;]{0,12}?(?:下降至|下降到|降至|降到|下跌至|下跌到|跌至|跌到|减少至|减少到|减至|减到|下滑至|下滑到|回落到|回落至|升至|升到|上涨到|上涨至|涨至|涨到|增加至|增加到|增至|提高到|提高至|提升到|提升至|变为|变至|降为|到|至)/;
// Explicit "from A to B" comparisons: A is the baseline month's sales, B the target month's.
// Counts, percentages and signed deltas are never comparison sales operands.
function monthComparisonPairs(normalized, tokens = parseTokens(normalized)) {
  const pairs = [];
  const numeric = tokens.filter((t) => !t.isPercent && t.signed === 0);
  for (let i = 0; i + 1 < numeric.length; i++) {
    const a = numeric[i], b = numeric[i + 1];
    const between = normalized.slice(a.end, b.start);
    if (/[。；;]/.test(between) || !MONTH_TRANSITION_RE.test(between)) continue;
    const start = monthClauseStart(normalized, a.start);
    if (!/(?:从|由)/.test(normalized.slice(start, a.start))) continue;
    pairs.push({ a, b });
  }
  return pairs;
}
// Only genuine sales amounts count: percentages, signed deltas, counts, ratios, notes and SQL
// numbers must not be attributed to a month as its sales total. The two operands of an
// explicit "从 A 降至 B" comparison stay eligible so the pair can bind baseline/target months.
function monthSalesTokens(text, anchorEnds = []) {
  const out = [];
  const normalized = text.replace(/[−－–]/g, "-");
  const tokens = parseTokens(normalized);
  const operands = new Set();
  for (const { a, b } of monthComparisonPairs(normalized, tokens)) { operands.add(a); operands.add(b); }
  for (const t of tokens) {
    if (t.isPercent || t.signed !== 0) continue;
    if (MONTH_COUNT_UNIT_RE.test(normalized.slice(t.end, t.end + 4))) continue;
    let start = monthClauseStart(normalized, t.start);
    for (const end of anchorEnds) if (end <= t.start && end > start) start = end;
    const ctx = normalized.slice(start, t.start);
    if (MONTH_COUNT_CTX_RE.test(ctx) || MONTH_RATIO_CTX_RE.test(ctx)) continue;
    if (!operands.has(t) && MONTH_DELTA_CTX_RE.test(ctx)) continue;
    if (MONTH_FILTER_CLAUSE_RE.test(ctx) || MONTH_PREDICATE_CTX_RE.test(ctx)) continue;
    out.push(t);
  }
  return out;
}
const isComparisonBaseAnchor = (text, o) => {
  const pre = text.slice(Math.max(0, o.start - 8), o.start);
  const post = text.slice(o.end, o.end + 8);
  return /(?:与|和|跟|较|比|相较|对比)\s*$/.test(pre) || /^\s*(?:相比|对比|相较|比较)/.test(post);
};
// Resolve the baseline and target month of a "从 A 降至 B" pair. A month named after
// 与/较/比 is the baseline; a month directly after 从/由 before A is also the baseline;
// otherwise the month attached to the sentence is the target period.
function monthPairBinding(scan, occ, a, b) {
  const other = (m) => (m === 11 ? 12 : 11);
  const cmpMonthRe = /(?:与|和|跟|较|比|相较|对比)\s*(?:\d{4}\s*年\s*)?(\d{1,2})\s*月|(?:\d{4}\s*年\s*)?(\d{1,2})\s*月\s*(?:相比|对比|相较)/g;
  for (const m of scan.matchAll(cmpMonthRe)) {
    const month = Number(m[1] ?? m[2]);
    if (month !== 11 && month !== 12) return { invalidBase: true };
  }
  const cmpBase = occ.find((o) => isComparisonBaseAnchor(scan, o));
  const beforeA = [...occ].reverse().find((o) => o.end <= a.start);
  const between = occ.find((o) => o.start >= a.end && o.end <= b.start);
  if (cmpBase) {
    const explicitTarget = between?.month ?? occ.find((o) => o.month !== cmpBase.month)?.month;
    return { base: cmpBase.month, target: explicitTarget ?? other(cmpBase.month) };
  }
  if (beforeA) {
    if (between) return { base: beforeA.month, target: between.month };
    const fromBefore = /(?:从|由)\s*$/.test(scan.slice(Math.max(0, beforeA.start - 4), beforeA.start));
    if (fromBefore) return { base: beforeA.month, target: other(beforeA.month) };
    return { base: other(beforeA.month), target: beforeA.month };
  }
  if (between) return { base: other(between.month), target: between.month };
  return null;
}
function monthAnchorsIn(text) {
  const occ = [];
  for (const m of [11, 12]) for (const h of findAnchors(text, MONTH_ALIASES[m])) occ.push({ ...h, month: m });
  return occ.sort((a, b) => a.start - b.start || b.end - a.end);
}
const EN_MONTH_NUM = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sept: 9, sep: 9, october: 10, oct: 10,
  november: 11, nov: 11, december: 12, dec: 12
};
// Generic month recognition (not limited to Nov/Dec) so adjacent-month rows and
// clauses can be separated from the target Dec-vs-Nov period.
function monthMentions(text, { maskDates = false } = {}) {
  let s = norm(text);
  if (maskDates) s = maskFullDates(s);
  const out = [];
  const re = /(\d{4})\s*年\s*(\d{1,2})\s*月|(\d{4})[-/](\d{1,2})(?!\d|[-/]\d)|(\d{1,2})\s*月/g;
  for (const m of s.matchAll(re)) {
    const month = Number(m[2] ?? m[4] ?? m[5]);
    const year = m[1] ? Number(m[1]) : m[3] ? Number(m[3]) : null;
    if (Number.isInteger(month) && month >= 1 && month <= 12) {
      out.push({ start: m.index, end: m.index + m[0].length, month, year });
    }
  }
  for (const m of s.matchAll(/(?<![a-z])(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)(?![a-z])/gi)) {
    const name = m[1].toLowerCase();
    const month = EN_MONTH_NUM[name];
    if (!month) continue;
    // "may" is a common English verb; only treat it as a month with a year.
    if (name === "may" && !/(?:\b\d{4}\s+)$/.test(s.slice(0, m.index)) && !/^\s+\d{4}\b/.test(s.slice(m.index + m[0].length))) continue;
    out.push({ start: m.index, end: m.index + m[0].length, month, year: null });
  }
  return out.sort((a, b) => a.start - b.start);
}
const isTargetMonthMention = (m) => m.month === 12 && (m.year == null || m.year === 2025);

function checkMonthSales(answer, truth, targetMonth) {
  const otherMonth = targetMonth === 11 ? 12 : 11;
  const target = truth.months?.[`2025-${targetMonth}`]?.total_sales, other = truth.months?.[`2025-${otherMonth}`]?.total_sales;
  if (!Number.isFinite(target)) return unknown("truth_missing");
  const scopes = []; let ctx = null, sawTarget = false, sawOther = false, tableCols = null, invalidBase = false, comparisonMismatch = false;
  const monthTruth = (m) => truth.months?.[`2025-${m}`]?.total_sales;
  const flag = (m) => { if (m === targetMonth) sawTarget = true; else if (m === otherMonth) sawOther = true; };
  const addScope = (month, tokens) => { if (tokens.length) scopes.push({ month, tokens }); };
  const addAnchoredLine = (text) => {
    // Strip 口径/备注 explanations first so a same-sentence note neither discards
    // the line's real amount nor contributes note numbers as evidence.
    const cleaned = stripNoteText(text);
    if (MONTH_DECORATION_RE.test(cleaned) || NOTE_META_RE.test(cleaned.trim()) || MONTH_FILTER_META_RE.test(String(cleaned).trim())) return;
    const scan = maskFullDates(cleaned), occ = monthAnchorsIn(scan);
    const months = [...new Set(occ.map((o) => o.month))];
    const tokens = monthSalesTokens(scan, occ.map((o) => o.end));
    const prevCtx = ctx;
    let pairCtx = null;
    const bound = new Set();
    for (const { a, b } of monthComparisonPairs(scan.replace(/[−－–]/g, "-"))) {
      const ta = tokens.find((t) => t.start === a.start && t.end === a.end);
      const tb = tokens.find((t) => t.start === b.start && t.end === b.end);
      if (!ta || !tb) continue;
      const bind = monthPairBinding(scan, occ, a, b);
      if (!bind) continue;
      bound.add(ta); bound.add(tb);
      if (bind.invalidBase) { invalidBase = true; continue; }
      const baseTruth = monthTruth(bind.base), targetTruth = monthTruth(bind.target);
      if (Number.isFinite(baseTruth) && !matchAmount(ta, baseTruth)) comparisonMismatch = true;
      if (Number.isFinite(targetTruth) && !matchAmount(tb, targetTruth)) comparisonMismatch = true;
      flag(bind.base); flag(bind.target);
      addScope(bind.base, [ta]);
      addScope(bind.target, [tb]);
      pairCtx = bind.target;
    }
    const rest = tokens.filter((t) => !bound.has(t));
    if (!months.length) { addScope(prevCtx, rest); return; }
    ctx = pairCtx ?? occ[occ.length - 1].month;
    months.forEach(flag);
    if (months.length === 1) { addScope(ctx, rest); return; }
    const order = [];
    for (const o of occ) if (!order.includes(o.month)) order.push(o.month);
    const lastEnd = occ[occ.length - 1].end;
    if (/分别/.test(scan) && rest.length === order.length && rest.every((t) => t.start >= lastEnd)) {
      order.forEach((m, i) => addScope(m, [rest[i]]));
      return;
    }
    const byMonth = new Map();
    for (const t of rest) {
      let month = occ[0].month;
      for (const h of occ) if (h.start <= t.start) month = h.month;
      if (!byMonth.has(month)) byMonth.set(month, []);
      byMonth.get(month).push(t);
    }
    for (const [m, list] of byMonth) addScope(m, list);
  };
  for (const line of String(answer).split(/\r?\n/).map(norm).filter(Boolean)) {
    if (!line.includes("|")) { tableCols = null; addAnchoredLine(line); continue; }
    if (MONTH_DECORATION_RE.test(line) || NOTE_META_RE.test(line.trim()) || MONTH_FILTER_META_RE.test(line.trim())) continue;
    const cells = parseTableRow(line);
    if (cells.every((c) => /^:?-{1,}:?$/.test(c))) continue;
    const cellScans = cells.map(maskFullDates);
    const cellAnchors = cellScans.map(monthAnchorsIn);
    const cellTokens = cellScans.map((c) => monthSalesTokens(c, []));
    const anyMonth = cellAnchors.some((a) => a.length > 0);
    const anyNumeric = cells.some((c) => parseTokens(maskFullDates(c)).length > 0);
    if (anyMonth && !anyNumeric) {
      tableCols = cellAnchors.map((a) => a[0]?.month ?? null);
      cellAnchors.flat().forEach((h) => flag(h.month));
      continue;
    }
    if (tableCols && !anyMonth) {
      const labelCells = cells.filter((c, i) => !cellAnchors[i].length && !parseTokens(cellScans[i]).length);
      const roles = labelCells.map(cellRole).filter(Boolean);
      if (roles.length && !roles.some((r) => r === "sales" || r === "net_sales")) continue;
      cells.forEach((_, i) => { const m = tableCols[i]; if (m) addScope(m, cellTokens[i]); });
      continue;
    }
    if (anyMonth) {
      const rowMonths = [...new Set(cellAnchors.flat().map((h) => h.month))];
      if (rowMonths.length === 1) {
        flag(rowMonths[0]);
        addScope(rowMonths[0], cellTokens.flat());
      } else {
        tableCols = null;
        addAnchoredLine(cells.join(" "));
      }
      continue;
    }
    addScope(ctx, cellTokens.flat());
  }
  if (!sawTarget && !sawOther) {
    const all = scopes.flatMap((s) => s.tokens);
    if (all.some((t) => matchAmount(t, target))) return ok();
    return fail(answer, all.length ? "answer_value_mismatch" : "answer_value_missing");
  }
  if (!sawTarget) return fail(answer, "answer_month_missing");
  if (invalidBase || comparisonMismatch) return fail(answer, "answer_value_mismatch");
  const targetTokens = scopes.filter((s) => s.month === targetMonth).flatMap((s) => s.tokens);
  if (!targetTokens.some((t) => matchAmount(t, target))) return fail(answer, targetTokens.length ? "answer_value_mismatch" : "answer_value_missing");
  const otherTokens = scopes.filter((s) => s.month === otherMonth).flatMap((s) => s.tokens);
  if (sawOther && otherTokens.length && Number.isFinite(other) && !otherTokens.some((t) => matchAmount(t, other))) return fail(answer, "answer_value_mismatch");
  return ok();
}

function checkMom(answer, nov, dec) {
  if (!Number.isFinite(nov) || !Number.isFinite(dec)) return unknown("truth_missing");
  const delta = dec - nov, expectedDir = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  const expectedPct = nov === 0 ? null : (delta / nov) * 100;
  const raw = String(answer).replace(/[−－]/g, "-");
  const lines = raw.split(/\r?\n/).map(norm).filter(Boolean);
  const downRe = /下降|降幅|减少|下滑|降低|回落|低于|少于|少了|低了|萎缩|负增长|下跌|缩小|降至/;
  const upRe = /增长|增幅|增加|上升|提高|提升|上涨|高于|多于|多了|高了|扩大|正增长|攀升|升至/;
  const flatRe = /持平|不变|相同/;
  const absDelta = Math.abs(delta);
  // A percentage can describe a level ratio ("约为11月的67.9%") instead of a
  // period-over-period change; such ratios are context, never MoM evidence.
  const isRatioContext = (t, src) => {
    const s = String(src);
    const before = s.slice(Math.max(0, t.start - 24), t.start);
    const after = s.slice(t.end, t.end + 2);
    if (/^\s*倍/.test(after)) return true;
    return /(?:占比|比例|份额|share|占[^，。；;，、\d]{0,10})\s*(?:约|为|是|达|：|:)?\s*$/i.test(before)
      || /(?:约为|约|为|是|相当于|达到|达|占|降至|降到|跌至|升至|增至|回落至|下降至|上升至|至|到)[^，。；;，、]{0,16}的\s*$/i.test(before)
      || /\b(?:of|vs\.?|versus)\s+(?:the\s+)?(?:previous|prior|last|same\s+period|[a-z]+|\d{4}[-/]\d{1,2})\s*$/i.test(before);
  };
  const isSharePct = isRatioContext;
  const judge = (sources) => {
    const all = sources.flatMap((s) => parseTokens(s).map((t) => ({ t, src: s })));
    const tokens = all.map(({ t }) => t);
    const text = sources.join(" "), dirs = new Set();
    if (downRe.test(text)) dirs.add("down");
    if (upRe.test(text)) dirs.add("up");
    if (flatRe.test(text)) dirs.add("flat");
    for (const t of tokens) { if (t.signed < 0) dirs.add("down"); else if (t.signed > 0) dirs.add("up"); }
    if (!dirs.size) return fail(answer, "mom_direction_missing");
    if (dirs.size > 1 || !dirs.has(expectedDir)) return fail(answer, "mom_direction_mismatch");
    const signedAmounts = all.filter(({ t }) => !t.isPercent && t.signed !== 0).map(({ t }) => t);
    if (signedAmounts.length && signedAmounts.some((t) => Math.abs(Math.abs(t.value) - absDelta) > t.tolerance + 1e-6)) {
      return fail(answer, "mom_magnitude_mismatch");
    }
    const pctTokens = all.filter(({ t, src }) => t.isPercent && !isSharePct(t, src)).map(({ t }) => t);
    if (pctTokens.length) {
      if (expectedPct !== null && pctTokens.every((t) => Math.abs(Math.abs(t.value) - Math.abs(expectedPct)) <= t.tolerance + 1e-6)) return ok();
      return fail(answer, "mom_magnitude_mismatch");
    }
    const amountTokens = tokens.filter((t) => !t.isPercent);
    if (!amountTokens.length) return fail(answer, "mom_magnitude_missing");
    if (amountTokens.some((t) => Math.abs(Math.abs(t.value) - absDelta) <= t.tolerance + 1e-6)) return ok();
    return fail(answer, "mom_magnitude_mismatch");
  };

  // Explicit metric table: bind to the order (total) sales row only.
  // Month-first vertical tables put the month label in column 0 and the
  // period-over-period change in a dedicated column (e.g. 环比变化).
  const rawLines = raw.split(/\r?\n/).map(norm);
  const tableRows = [];
  for (const line of lines) {
    if (!line.includes("|")) continue;
    const cells = parseTableRow(line);
    if (cells.every((c) => !c || /^:?-{1,}:?$/.test(c))) continue;
    tableRows.push(cells);
  }
  const hasNumeric = (cells) => cells.some((c) => parseTokens(maskFullDates(c)).length > 0);
  const isMonthCell = (c) => monthAnchorsIn(maskFullDates(c)).length > 0;
  const numericTableRows = tableRows.filter((cells) => cells.slice(1).some((c) => parseTokens(c).length > 0));
  const hasMetricTable = tableRows.some((cells) => !hasNumeric(cells) && cells.slice(1).some(isMonthCell));
  const salesLabel = /^(?:订单)?(?:总?销售额|销售总额)/;
  const excludedLabel = /利润率|毛利率|净利率|利润|单均|笔均|日均|每笔|每单|客单价|客单|平均|单价|订单数|订单量|记录数|占比|退货|退款/;
  const salesRows = numericTableRows.filter((cells) => !isMonthCell(cells[0]) && salesLabel.test(cells[0]) && !excludedLabel.test(cells[0]));
  const changeLabelRe = /差额|环比|变化|变动|较上月|对比|增减/;
  const nonChangeLabelRe = /利润率|毛利率|净利率|利润|单均|笔均|日均|每笔|每单|客单价|客单|单价|均值|平均|订单数|订单量|销量|数量|记录数|占比|退货|退款|日期|时间/;
  const tableHasSignal = (cells) => cells.some((c) => parseTokens(c).length > 0 || downRe.test(c) || upRe.test(c) || flatRe.test(c));
  const scopedAmountConflict = (cells) => {
    const amts = cells.flatMap((c) => parseTokens(c)).filter((t) => !t.isPercent);
    return amts.length === 1 && Math.abs(Math.abs(amts[0].value) - absDelta) > amts[0].tolerance + 1e-6;
  };
  const tableSources = [];

  // Wide tables with month columns (e.g. | 指标 | 2025-10 | 2025-11 | 2025-12 |)
  // may carry a row of period-over-period values. Only the column for the target
  // month (December 2025) belongs to this turn.
  const wideChangeTarget = [];
  for (let i = 0; i < tableRows.length; i++) {
    const header = tableRows[i];
    if (hasNumeric(header)) continue;
    const monthCols = new Map();
    for (let idx = 1; idx < header.length; idx++) {
      const infos = monthMentions(header[idx], { maskDates: true });
      if (infos.length) monthCols.set(idx, infos);
    }
    if (!monthCols.size) continue;
    const targetCols = [...monthCols.entries()].filter(([, infos]) => infos.some(isTargetMonthMention)).map(([idx]) => idx);
    if (!targetCols.length) continue;
    for (let j = i + 1; j < tableRows.length && tableRows[j].some((c) => c); j++) {
      const cells = tableRows[j];
      if (!hasNumeric(cells)) break;
      const label = cells[0] ?? "";
      if (nonChangeLabelRe.test(label) || !changeLabelRe.test(label)) continue;
      for (const col of targetCols) if (cells[col] !== undefined) wideChangeTarget.push(cells[col]);
    }
    if (wideChangeTarget.length) break;
  }
  if (tableHasSignal(wideChangeTarget)) {
    if (scopedAmountConflict(wideChangeTarget)) return fail(answer, "mom_magnitude_mismatch");
    tableSources.push(...wideChangeTarget);
  } else if (salesRows.length) {
    tableSources.push(...salesRows.flatMap((cells) => cells.slice(1)));
  } else {
    const monthFirstHeader = tableRows.find((cells) => !hasNumeric(cells)
      && /月份|^月$/.test(cells[0] ?? "") && cells.some((c) => /销售|金额|sales|revenue/i.test(c)));
    if (monthFirstHeader) {
      const salesCols = monthFirstHeader
        .map((c, i) => ({ c, i }))
        .filter(({ c, i }) => i > 0 && /销售|金额|sales|revenue/i.test(c) && !nonChangeLabelRe.test(c))
        .map(({ i }) => i);
      const changeHeaderRe = /环比|变化|变动|较上月|对比|增减|差额|方向|幅度|涨跌|升跌/;
      const changeCols = monthFirstHeader
        .map((c, i) => ({ c, i }))
        .filter(({ c, i }) => i > 0 && changeHeaderRe.test(c) && !nonChangeLabelRe.test(c) && !salesCols.includes(i))
        .map(({ i }) => i);
      const headerKey = monthFirstHeader.join("\u0000");
      const headerIdx = rawLines.findIndex((line) => line.includes("|") && parseTableRow(line).join("\u0000") === headerKey);
      if (salesCols.length && headerIdx >= 0) {
        const targetCells = [];
        const changeRowCells = [];
        for (let i = headerIdx + 1; i < rawLines.length && rawLines[i].includes("|"); i++) {
          const cells = parseTableRow(rawLines[i]);
          if (cells.every((c) => !c || /^:?-{1,}:?$/.test(c))) continue;
          const monthInfos = monthMentions(cells[0] ?? "", { maskDates: true });
          if (monthInfos.length) {
            // Each adjacent month row has its own direction/percentage (e.g. Nov vs
            // Oct); only the target month row belongs to Dec-vs-Nov. Other months are
            // neither target evidence nor a conflict with the target period.
            if (monthInfos.some(isTargetMonthMention) && changeCols.length) {
              for (const col of changeCols) if (cells[col] !== undefined) targetCells.push(cells[col]);
            }
            continue;
          }
          if (isMonthCell(cells[0] ?? "")) continue;
          const label = cells[0] ?? "";
          if (nonChangeLabelRe.test(label) || !changeLabelRe.test(label)) continue;
          for (const col of salesCols) if (cells[col] !== undefined) changeRowCells.push(cells[col]);
        }
        if (tableHasSignal(targetCells)) {
          if (scopedAmountConflict(targetCells)) return fail(answer, "mom_magnitude_mismatch");
          tableSources.push(...targetCells);
        }
        // Change rows under the same header (e.g. | 差额 | −11,505.42 |, | 环比 | −32.1% |)
        // bind only to the sales column of that table. Dates, averages, order counts and
        // margins are never change rows or sales columns.
        if (changeRowCells.some((c) => parseTokens(c).length > 0)) {
          const tokens = changeRowCells.flatMap((c) => parseTokens(c));
          const pctTokens = tokens.filter((t) => t.isPercent);
          const amountTokens = tokens.filter((t) => !t.isPercent);
          // When both amount and percentage are present, both must agree.
          if (pctTokens.length && expectedPct !== null
            && pctTokens.some((t) => Math.abs(Math.abs(t.value) - Math.abs(expectedPct)) > t.tolerance + 1e-6)) {
            return fail(answer, "mom_magnitude_mismatch");
          }
          if (amountTokens.length
            && amountTokens.some((t) => Math.abs(Math.abs(t.value) - absDelta) > t.tolerance + 1e-6)) {
            return fail(answer, "mom_magnitude_mismatch");
          }
          tableSources.push(...changeRowCells);
        }
      }
    }
  }

  // Prose path: bind each clause to its metric and line context first, then keep
  // only target-sales changes. Notes (口径 etc.), other metrics (利润/日均/每笔订单/
  // 单均…), level ratios ("约为11月的67.9%") and pronoun-only side notes ("它…")
  // inheriting a non-sales subject are context, never target MoM evidence/conflicts.
  // Clauses explicitly about another month (e.g. 11 月 vs 10 月) are also out;
  // explicit contradictions of the target period still fail.
  const noteRe = /口径|统计范围|数据来源|备注|说明|^注|^来源|仅供参考/i;
  const otherMetricRe = /利润率|毛利率|净利率|利润|单均|笔均|平均金额|平均订单|日均|每笔|每单|客单价|客单|均值|订单数|订单量|销量|数量|件数|记录数|占比|退货|退款/;
  const salesSubjectRe = /销售额|销售总额|销售收入|销售金额|订单金额|sales|revenue/i;
  const pronounSubjectRe = /^(?:[-*•·]\s*)?(?:它|其(?!中)|该指标|这个指标|这一指标|该项|这个|那个|对应)/;
  const momCueRe = /环比|较|相比|对比|相对/;
  const changeCueRe = /环比|较|相比|对比|相对|变化|变动|差额|降幅|增幅|涨跌|升跌|由.{0,12}(?:降至|降为|升至|增至|变为|变成|减少|增加)/;
  const comparisonFragmentRe = /^(?:小于|大于|高于|低于|少于|多于|远低于|远高于|不及|超过|等于|相当于)/;
  // A date-coverage note ("12月有订单日覆盖至12-31") carries a hyphenated
  // month-day, which otherwise reads as a negative amount (e.g. -31). Mask a
  // valid month-day only inside a coverage-note segment; real signed numbers
  // and invalid month-days elsewhere stay untouched.
  const coverageNoteRe = /覆盖|截至|截止|订单日|数据(?:日期|范围)|日期范围|统计(?:至|到)|仅到/;
  const maskCoverageMonthDays = (s) => String(s).split(/([。；;，、（）()])/).map((seg) => {
    if (!coverageNoteRe.test(seg)) return seg;
    return seg.replace(/(?<![\d./\-+])(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])(?!\d)/g, (m, mo, day) => {
      const maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(mo) - 1];
      return Number(day) <= maxDay ? " ".repeat(m.length) : m;
    });
  }).join("");
  const clauses = [];
  for (const line of lines) {
    if (line.includes("|")) continue;
    const cleaned = stripNoteText(maskCoverageMonthDays(line));
    for (const sentence of cleaned.split(/[。；;]/)) {
      let sentSubject = null; // "sales" | "other" within one sentence
      let sentSubjectChange = false;
      for (const seg of sentence.split(/[，、（）()]/)) {
        const s = seg.trim();
        if (!s || noteRe.test(s)) continue;
        const mentions = monthMentions(s);
        const tokens = parseTokens(s);
        const isOther = otherMetricRe.test(s);
        const isSales = !isOther && salesSubjectRe.test(s);
        const changeLike = downRe.test(s) || upRe.test(s) || flatRe.test(s)
          || tokens.some((t) => t.signed !== 0) || changeCueRe.test(s);
        if (isOther) { sentSubject = "other"; sentSubjectChange = false; continue; }
        if (isSales) { sentSubject = "sales"; sentSubjectChange = changeLike; }
        let scope;
        if (isSales) scope = "sales";
        else if (pronounSubjectRe.test(s)) scope = sentSubject === "sales" && sentSubjectChange ? "sales" : "other";
        else if (sentSubject === "other") scope = "other";
        else if (sentSubject === "sales") scope = "sales";
        else if (mentions.length) scope = mentions.some(isTargetMonthMention) ? "sales" : "other-month";
        else scope = "sales"; // direct answer such as "环比 −32.1%"
        if (scope !== "sales") continue;
        if (mentions.length && !mentions.some(isTargetMonthMention)) continue;
        if (!tokens.length && !mentions.length && comparisonFragmentRe.test(s)) continue;
        if (!changeLike) continue;
        if (tokens.length && tokens.every((t) => isSharePct(t, s))) continue;
        if (tableHasSignal(tableSources) && !isSales && !mentions.length && !momCueRe.test(s) && sentSubject !== "sales") continue;
        clauses.push(s);
        if (pronounSubjectRe.test(s) && changeLike) sentSubjectChange = true;
      }
    }
  }
  for (const s of clauses) {
    for (const m of s.matchAll(/(?:较|比|相比|对比|相对|与|和|跟)\s*(?:\d{4}\s*年\s*)?(\d{1,2})\s*月/g)) {
      const baseline = Number(m[1]);
      if (baseline >= 1 && baseline <= 12 && baseline !== 11 && baseline !== 12) return fail(answer, "mom_direction_mismatch");
    }
  }
  const sources = [...tableSources, ...clauses];
  if (!sources.length && hasMetricTable) return fail(answer, "mom_metric_row_missing");
  return judge(sources);
}

function checkRegionMetric(answer, truth, metric) {
  const rows = (truth.regions ?? []).filter((r) => r.month === "2025-11");
  if (!rows.length) return unknown("truth_missing");
  const role = metric === "margin" ? "margin" : "sales", parsed = parseAnswer(answer), tableEntries = [];
  for (const row of parsed.tableRows) {
    const regs = regionsInText(regionCellText(row), truth);
    if (!regs.length) continue;
    if (regs.length > 1) return unknown("ambiguous_entity_row");
    if (!rowCarriesRole(row, role)) continue;
    const m = tableMetricTokens(row, role);
    if (m.ambiguous) return unknown("ambiguous_metric_column");
    tableEntries.push({ region: regs[0], tokens: m.tokens, ambiguous: false });
  }
  const entries = tableEntries.length
    ? tableEntries
    : splitByEntities(proseSegments(parsed, metric !== "margin"), regionLists(truth))
        .map((e) => ({ region: e.key, tokens: parseTokens(e.text), ambiguous: false }));
  for (const row of rows) {
    const region = String(row.region).toLowerCase(), bound = entries.filter((e) => e.region === region);
    if (!bound.length) return fail(answer, "answer_region_missing");
    let sawValue = false;
    for (const e of bound) {
      if (e.ambiguous) return unknown("ambiguous_metric_column");
      if (!e.tokens.length) continue;
      sawValue = true;
      const matched = metric === "margin" ? e.tokens.some((t) => matchRatio(t, row.profit_margin)) : e.tokens.some((t) => matchAmount(t, row.total_sales));
      if (!matched) return fail(answer, "answer_value_mismatch");
    }
    if (!sawValue) return fail(answer, "answer_region_value_missing");
  }
  return ok();
}

function checkTotalSales(answer, truth) {
  const expected = truth.total?.total_sales;
  if (!Number.isFinite(expected)) return unknown("truth_missing");
  const parsed = parseAnswer(answer), tokens = [];
  for (const row of parsed.tableRows) {
    const m = tableMetricTokens(row, "sales");
    if (m.ambiguous) return unknown("ambiguous_metric_column");
    tokens.push(...m.tokens);
  }
  for (const seg of proseSegments(parsed)) tokens.push(...parseTokens(seg));
  if (!tokens.length) return fail(answer, "answer_value_missing");
  return tokens.some((t) => matchAmount(t, expected)) ? ok() : fail(answer, "answer_value_mismatch");
}

// Secondary breakdown tables (by product/category, year, customer, …) are
// supporting detail, not the return total; only totals, return/non-return
// splits and verifiable region rows may be compared against truth totals.
const BREAKDOWN_HEADER_RE = /产品分类|产品类别|分类|类别|产品|商品|品类|年度|年份|月份|季度|客户|顾客|用户|渠道|门店|品牌|供应商|业务员|销售员|员工|year|years|customer|client|product|category|month|quarter/i;
const BREAKDOWN_ROW_LABEL_RE = /产品分类|产品类别|商品|品类|年度|年份|\d{4}\s*年|月份|季度|客户|顾客|用户|渠道|门店|品牌|供应商|业务员|销售员|员工|year|customer|client|product_category|category|month|quarter/i;
const VERTICAL_META_LABEL_RE = /记录数|行数|条数|笔数|订单数|单量|数量|人数|客户数|标记|状态|字段|是否|is_deleted|数$/i;
const VERTICAL_META_VALUE_RE = /is_deleted|returned|全部为|^(?:是|否|yes|no|true|false)(?:\s|[，,。；;]|$)/i;
const VERTICAL_COUNT_VALUE_RE = /\d\s*(?:行|条|笔|单|个|家|人|次|件|张|项)(?!\s*[元块])/i;
const STATUS_SPLIT_YES_RE = /^(?:(?:已|有)(?:(?:关联(?:到|了)?)?(?:退货|退回|返还|涉退))|(?:(?:关联(?:到|了)?|匹配(?:到)?|命中)?(?:退货|退回|返还|涉退)))(?:订单|类|客户|记录|单)?$|^有(?:退货|退回)记录$/i;
const STATUS_SPLIT_NO_RE = /^(?:未|无|非|不)(?:(?:关联(?:到|了)?|匹配(?:到)?|命中)?(?:退货|退回|返还|涉退))(?:订单|类|客户|记录|单)?$/i;
const PURE_STATUS_LABEL_RE = new RegExp(`(?:${STATUS_SPLIT_YES_RE.source})|(?:${STATUS_SPLIT_NO_RE.source})`, "i");
const stripStatusParens = (cell) => norm(cell)
  .replace(/^(?:其中|of\s+which)\s*[:：]?\s*/i, "")
  .replace(/[（(][^）)]*[）)]/g, "")
  .trim();
function statusSplitLabel(cell) {
  const t = stripStatusParens(cell);
  if (STATUS_SPLIT_YES_RE.test(t)) return "yes";
  if (STATUS_SPLIT_NO_RE.test(t)) return "no";
  return null;
}
function isTotalLabel(cell) {
  const t = stripStatusParens(cell);
  return /(?:合计|总计|小计|汇总|total|sum)$/i.test(t)
    || /^(?:全部|所有|全量|总额|总金额|总量)$/.test(t)
    || /^(?:全部|所有|全量)(?:有效)?订单(?:（[^）]*）|\([^)]*\))?$/.test(t)
    || /^(?:全部|所有|全量)(?:有效)?订单\s*[（(]?(?:含退货|all\s+orders)/i.test(t);
}
function isHeaderLikeRow(row) {
  return Array.isArray(row.cells) && row.cells.length >= 2 && row.cells.every((c) => parseTokens(c).length === 0);
}
function isUnmappedHeaderRow(row) {
  if (!isHeaderLikeRow(row) || /\d/.test(row.cells.join(" "))) return false;
  const first = stripStatusParens(row.cells[0] ?? "");
  if (PURE_STATUS_LABEL_RE.test(first)) return false;
  const cells = row.cells.map((c) => norm(c));
  return ITEM_LABEL_RE.test(cells[0] ?? "") || cells.some((c) => cellRole(c)) || cells.some((c) => BREAKDOWN_HEADER_RE.test(c) || /退货|金额|销售额|数值|数量/.test(c));
}
function groupAnswerTables(rows) {
  const tables = [];
  let cur = null;
  for (const row of rows) {
    let startNew = !cur;
    if (cur) {
      if (row.mapped !== cur.mappedRef) startNew = true;
      else if (isUnmappedHeaderRow(row)) startNew = true;
    }
    if (startNew) {
      cur = { rows: [], mappedRef: row.mapped ?? null };
      tables.push(cur);
    }
    cur.rows.push(row);
  }
  return tables;
}
function answerTableHeader(table) {
  const first = table.rows[0];
  if (first && isUnmappedHeaderRow(first)) return first.cells;
  if (first?.mapped && Array.isArray(first.header)) return first.header;
  return null;
}
function tableHasStatusSplitRows(table) {
  return table.rows.some((row) => {
    if (!row.mapped && isUnmappedHeaderRow(row)) return false;
    const cell = row.cells[0] ?? "";
    return parseTokens(cell).length === 0 && PURE_STATUS_LABEL_RE.test(stripStatusParens(cell));
  });
}
const STRICT_DETAIL_HEADER_RE = /产品分类|产品类别|产品|商品|品类|年度|年份|月份|季度|客户|顾客|用户|渠道|门店|品牌|供应商|业务员|销售员|员工|year|years|customer|client|product|month|quarter/i;
function answerTableIsBreakdown(table) {
  const header = answerTableHeader(table);
  if (!header) return false;
  const roles = header.map(cellRole);
  if (roles.includes("region") || roles.includes("manager")) return false;
  // Status-split rows (合计/其中：已退货订单/其中：未退货订单) make a generic 分类 table
  // the main return table; customer/product/year detail tables stay auxiliary even
  // when they contain a "其中" subtotal row.
  const strictDetail = header.some((cell) => STRICT_DETAIL_HEADER_RE.test(norm(cell)));
  if (tableHasStatusSplitRows(table) && !strictDetail) return false;
  return header.some((cell, i) => roles[i] == null && BREAKDOWN_HEADER_RE.test(norm(cell)));
}
function rowHasBreakdownLabel(row) {
  const labelCells = row.cells.filter((c) => parseTokens(c).length === 0);
  if (!labelCells.length) return false;
  if (labelCells.some((c) => PURE_STATUS_LABEL_RE.test(stripStatusParens(c)))) return false;
  const labelText = norm(labelCells.join(" "));
  return Boolean(labelText) && BREAKDOWN_ROW_LABEL_RE.test(labelText);
}
function verticalRowIsAmount(row, vertical) {
  if (!vertical) return false;
  const valueCells = row.cells.filter((c) => parseTokens(c).length > 0);
  const labelText = norm(row.cells.filter((c) => parseTokens(c).length === 0).join(" "));
  const valueText = norm(valueCells.join(" "));
  if (!valueText) return false;
  if (VERTICAL_META_LABEL_RE.test(labelText) || DERIVED_METRIC_LABEL_RE.test(labelText)) return false;
  if (VERTICAL_META_VALUE_RE.test(valueText) || VERTICAL_COUNT_VALUE_RE.test(valueText)) return false;
  return true;
}

function checkReturns(answer, truth) {
  const rows = truth.returns ?? [];
  if (!rows.length) return unknown("truth_missing");
  const regions = regionKeys(truth), parsed = parseAnswer(answer), tableEntries = [];
  const yesTotal = rows.filter((r) => isYesReturned(r.returned)).reduce((a, r) => a + r.total_sales, 0);
  const noTotal = rows.filter((r) => !isYesReturned(r.returned)).reduce((a, r) => a + r.total_sales, 0);
  for (const table of groupAnswerTables(parsed.tableRows)) {
    if (answerTableIsBreakdown(table)) continue;
    for (const row of table.rows) {
      const regs = regionsInText(regionCellText(row), truth);
      if (rowHasBreakdownLabel(row)) continue;
      const vertical = verticalReturnRow(row);
      if (vertical) {
        if (!verticalRowIsAmount(row, vertical)) continue;
        if (!vertical.tokens.length) continue;
        const status = vertical.role === "return_amount" ? "yes" : vertical.role === "returned" ? rowStatus(row) : null;
        if ((vertical.role === "return_amount" || vertical.role === "returned") && (status === "yes" || status === "no")) {
          tableEntries.push({ status, explicit: true, region: regs.length === 1 ? regs[0] : null, tokens: vertical.tokens });
        }
        continue;
      }
      if (!rowCarriesRole(row, "return_amount")) continue;
      const m = returnRowMetric(row);
      if (m.ambiguous) return unknown("ambiguous_metric_column");
      if (!m.tokens.length && !m.explicit) continue;
      tableEntries.push({ status: m.status === "no" ? "no" : "yes", explicit: m.explicit, region: regs.length === 1 ? regs[0] : null, tokens: m.tokens });
    }
  }
  // Rows explicitly labelled 已退货/未退货 are the split of the total. Any
  // secondary year/category breakdown below the main table must not be compared
  // against the return totals.
  const explicitEntries = tableEntries.filter((e) => e.explicit);
  const entries = [...(explicitEntries.length ? explicitEntries : tableEntries)];
  if (!tableEntries.length) for (const seg of proseSegments(parsed, true)) for (const sl of statusSlices(seg)) {
    const status = sl.status === "no" ? "no" : "yes", byRegion = splitByEntities([sl.text], regionLists(truth));
    if (byRegion.length) for (const e of byRegion) entries.push({ status, region: e.key, tokens: amountTokensFrom(parseTokens(e.text), e.text) });
    else entries.push({ status, region: null, tokens: amountTokensFrom(parseTokens(sl.text), sl.text) });
  }
  const regional = entries.filter((e) => e.region);
  if (regional.filter((e) => e.tokens.length).length >= 2) {
    const truthMap = new Map();
    for (const key of regions) { truthMap.set(`${key}|yes`, 0); truthMap.set(`${key}|no`, 0); }
    for (const r of rows) {
      const key = `${String(r.region).toLowerCase()}|${isYesReturned(r.returned) ? "yes" : "no"}`;
      truthMap.set(key, (truthMap.get(key) ?? 0) + r.total_sales);
    }
    for (const e of regional) {
      const expected = truthMap.get(`${e.region}|${e.status}`);
      if (expected === undefined || !e.tokens.length) return fail(answer, expected === undefined ? "answer_value_mismatch" : "answer_region_value_missing");
      if (!e.tokens.some((t) => matchAmount(t, expected))) return fail(answer, "answer_value_mismatch");
    }
    for (const key of regions) {
      const expected = truthMap.get(`${key}|yes`);
      if (expected !== undefined && !regional.some((e) => e.region === key && e.status === "yes" && e.tokens.some((t) => matchAmount(t, expected)))) {
        return fail(answer, "answer_region_value_missing");
      }
    }
    for (const e of entries.filter((x) => !x.region && x.status !== "no" && x.tokens.length)) {
      if (!e.tokens.some((t) => matchAmount(t, yesTotal))) return fail(answer, "answer_value_mismatch");
    }
    return ok();
  }
  const yesEntries = entries.filter((e) => e.status === "yes" && e.tokens.length);
  if (!yesEntries.length) return fail(answer, "returns_answer_missing");
  if (!yesEntries.every((e) => e.tokens.some((t) => matchAmount(t, yesTotal)))) return fail(answer, "answer_value_mismatch");
  for (const e of entries.filter((x) => x.status === "no" && x.tokens.length)) if (!e.tokens.some((t) => matchAmount(t, noTotal))) return fail(answer, "answer_value_mismatch");
  return ok();
}

function checkManagerReturns(answer, truth) {
  const expected = new Map();
  for (const r of truth.managers ?? []) {
    if (!isYesReturned(r.returned)) continue;
    const key = String(r.regional_manager).toLowerCase(), cur = expected.get(key);
    if (cur) cur.value += r.total_sales; else expected.set(key, { region: String(r.region).toLowerCase(), value: r.total_sales });
  }
  if (!expected.size) return unknown("truth_missing");
  const managers = [...expected.keys()], parsed = parseAnswer(answer), tableEntries = [];
  // Judge only explicit returned-sales columns or rows explicitly marked as
  // returned. Unreturned sales, ratios, per-order averages/counts and an
  // ordinary full-sales table are never reused as returned amounts.
  const managerReturnInfo = (row) => {
    if (!row.mapped) {
      const m = tableMetricTokens(row, "return_amount");
      return { tokens: m.tokens, ambiguous: m.ambiguous, status: rowStatus(row), explicit: false };
    }
    const headers = Array.isArray(row.header) ? row.header : [];
    const explicitIdx = [], plainSalesIdx = [];
    for (let i = 0; i < row.cells.length; i++) {
      const role = row.mapped[i];
      if (role !== "return_amount" && role !== "sales") continue;
      const hStatus = returnedHeaderStatus(headers[i]);
      if (hStatus === "no" || headerExplicitlyNonReturn(headers[i])) continue;
      if (hStatus === "yes" || role === "return_amount") explicitIdx.push(i);
      else if (role === "sales") plainSalesIdx.push(i);
    }
    const status = rowStatus(row);
    if (explicitIdx.length) {
      if (explicitIdx.length > 1) return { tokens: [], ambiguous: true, status, explicit: false };
      return { tokens: columnTokens(row, explicitIdx[0]), ambiguous: false, status: "yes", explicit: true };
    }
    const transposed = transposedReturnIndices(row);
    if (transposed.length) {
      if (transposed.length > 1) return { tokens: [], ambiguous: true, status, explicit: false };
      return { tokens: columnTokens(row, transposed[0]), ambiguous: false, status: "yes", explicit: true };
    }
    if (status !== "yes") return { tokens: [], ambiguous: false, status, explicit: false };
    if (plainSalesIdx.length > 1) return { tokens: [], ambiguous: true, status, explicit: false };
    if (plainSalesIdx.length === 1) return { tokens: columnTokens(row, plainSalesIdx[0]), ambiguous: false, status: "yes", explicit: true };
    return { tokens: [], ambiguous: false, status, explicit: false };
  };
  for (const row of parsed.tableRows) {
    const found = managers.filter((m) => findAnchors(managerCellText(row), managerAliasesFor(m)).length > 0);
    if (!found.length) continue;
    if (found.length > 1) return unknown("ambiguous_entity_row");
    const regions = regionsInText(regionCellText(row), truth);
    const vertical = verticalReturnRow(row);
    if (vertical) {
      const status = vertical.role === "return_amount" ? "yes" : vertical.role === "returned" ? rowStatus(row) : null;
      if ((vertical.role === "return_amount" || vertical.role === "returned") && (status === "yes" || status === "no")) {
        tableEntries.push({ manager: found[0], regions, status, explicit: true, tokens: vertical.tokens });
      }
      continue;
    }
    if (!rowCarriesRole(row, "return_amount")) continue;
    const info = managerReturnInfo(row);
    if (info.ambiguous) return unknown("ambiguous_metric_column");
    if (!info.tokens.length && !info.explicit) continue;
    tableEntries.push({
      manager: found[0],
      regions,
      status: info.status,
      explicit: info.explicit,
      tokens: info.tokens
    });
  }
  const entries = [...tableEntries];
  if (!tableEntries.length) for (const seg of proseSegments(parsed, true)) for (const sl of statusSlices(seg)) for (const e of splitByEntities([sl.text], managerLists(managers))) {
    entries.push({ manager: e.key, regions: regionsInText(e.text, truth), status: sl.status, tokens: parseTokens(e.text) });
  }
  for (const [manager, exp] of expected) {
    const bound = entries.filter((e) => e.manager === manager && e.status !== "no");
    if (!bound.length) return fail(answer, "answer_manager_value_missing");
    let sawValue = false;
    for (const e of bound) {
      if (e.regions.some((r) => r !== exp.region)) return fail(answer, "join_region_mismatch");
      if (!e.tokens.length) continue;
      sawValue = true;
      if (!e.tokens.some((t) => matchAmount(t, exp.value))) return fail(answer, "answer_value_mismatch");
    }
    if (!sawValue) return fail(answer, "answer_manager_value_missing");
  }
  return ok();
}

function checkJoin(answer, truth) {
  const rows = truth.join ?? [];
  if (!rows.length) return unknown("truth_missing");
  const managers = [...new Set(rows.map((r) => String(r.regional_manager).toLowerCase()))], parsed = parseAnswer(answer), tableEntries = [];
  for (const row of parsed.tableRows) {
    const regs = regionsInText(regionCellText(row), truth);
    if (!regs.length) continue;
    if (regs.length > 1) return unknown("ambiguous_entity_row");
    if (!rowCarriesRole(row, "sales")) continue;
    const text = row.cells.join(" "), m = tableMetricTokens(row, "sales");
    if (m.ambiguous) return unknown("ambiguous_metric_column");
    tableEntries.push({ region: regs[0], managers: managers.filter((x) => findAnchors(text, managerAliasesFor(x)).length > 0), tokens: m.tokens });
  }
  const entries = tableEntries.length
    ? tableEntries
    : splitByEntities(proseSegments(parsed, true), regionLists(truth))
        .map((e) => ({ region: e.key, managers: managers.filter((x) => findAnchors(e.text, managerAliasesFor(x)).length > 0), tokens: parseTokens(e.text) }));
  for (const row of rows) {
    const region = String(row.region).toLowerCase(), expectedManager = String(row.regional_manager).toLowerCase();
    const bound = entries.filter((e) => e.region === region);
    if (!bound.length) return fail(answer, "answer_region_missing");
    let sawValue = false;
    for (const e of bound) {
      if (e.managers.some((x) => x !== expectedManager)) return fail(answer, "join_manager_mismatch");
      if (!e.managers.includes(expectedManager)) return fail(answer, "join_manager_missing");
      if (!e.tokens.length) continue;
      sawValue = true;
      if (!e.tokens.some((t) => matchAmount(t, row.total_sales))) return fail(answer, "answer_value_mismatch");
    }
    if (!sawValue) return fail(answer, "answer_region_value_missing");
  }
  return ok();
}

export function checkAnswer(turnIndex, answer, kind, truth) {
  if (!truth || typeof truth !== "object") return unknown("truth_missing");
  if (typeof answer !== "string") return unknown("unsupported_answer_format");
  if (!answer.trim()) return wrong("empty_final_answer");
  if (!Number.isInteger(turnIndex) || turnIndex < 0) return unknown("turn_index_invalid");
  const nov = truth.months?.["2025-11"]?.total_sales, dec = truth.months?.["2025-12"]?.total_sales;
  if (kind === "mom") {
    if (turnIndex === 0) return checkMonthSales(answer, truth, 11);
    if (turnIndex === 1) return checkMonthSales(answer, truth, 12);
    if (turnIndex === 2) return checkMom(answer, nov, dec);
  } else if (kind === "region") {
    if (turnIndex === 0) return checkMonthSales(answer, truth, 11);
    if (turnIndex === 1) return checkRegionMetric(answer, truth, "sales");
    if (turnIndex === 2) return checkRegionMetric(answer, truth, "margin");
  } else if (kind === "path") {
    if (turnIndex === 0) return checkTotalSales(answer, truth);
    if (turnIndex === 1) return checkReturns(answer, truth);
    if (turnIndex === 2) return checkManagerReturns(answer, truth);
  } else if (kind === "join") {
    if (turnIndex === 0) return checkJoin(answer, truth);
  } else return unknown("unsupported_kind");
  return unknown("turn_index_invalid");
}
