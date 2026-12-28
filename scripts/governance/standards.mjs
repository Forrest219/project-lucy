// REQ-0334. Only canonical definition sites count. A successful lookup says
// nothing about the scope or approval of a clause.
import path from "node:path";
import { realpathSync, statSync } from "node:fs";

export const sources = {
  AR: "docs/roadmap/lucy-20261212-product-architecture-framework.md",
  MCP: "docs/design/design-2026-12-11-mcp-capability-architecture-spec.md",
  AUTH: "docs/design/design-2026-12-12-permission-authorization-architecture-spec.md",
  治理面: "docs/roadmap/lucy-20261209-governance-plane-unified-architecture.md",
  ADJ: "docs/governance/arch-decisions.md"
};
export const legacyFile = "docs/governance/alignment-legacy.json";
export const standard = file => /^docs\/(specs|plans|roadmap)\/lucy-\d{8}-[^/]+\.md$/.test(file);
const clean = s => s.trim().replace(/^\*\*(.+)\*\*$/, "$1").trim();
const cells = s => s.trim().slice(1).replace(/\|$/, "").split("|").map(clean);
const tokenKey = s => s.toUpperCase().replace(/\s+/g, "");
const kindOf = token => token.match(/^(MCP|治理面|AUTH|ADJ|AR)/)?.[1];

export function linesOf(text) {
  let fence = "", comment = false;
  return text.split(/\r?\n/).map(line => {
    if (fence) {
      const end = line.trim();
      if (end.length >= fence.length && [...end].every(c => c === fence[0])) fence = "";
      return "";
    }
    if (!comment && /^(?: {4}| *\t)/.test(line)) return "";
    if (comment) line = "<!--" + line;
    line = line.replace(/<!--.*?-->/g, "");
    comment = line.includes("<!--");
    if (comment) line = line.split("<!--")[0];
    fence = line.match(/^\s*(`{3,}|~{3,})/)?.[1] ?? "";
    return fence ? "" : line.trim();
  });
}

// Older contracts put ledger identity in a second header table. Mentions in
// status, cross-references and body examples never identify the owning REQ.
export function requirementId(text) {
  const ids = new Set();
  for (const line of linesOf(text.split("\n", 60).join("\n"))) {
    if (/^#{2,6}\s/.test(line)) break;
    if (!line.startsWith("|")) continue;
    const [key, value] = cells(line);
    if (!["稳定 ID", "需求编号", "需求正文", "关联需求"].includes(key)) continue;
    for (const match of (value ?? "").matchAll(/\bREQ-\d+(?:-\d+)?\b/g)) ids.add(match[0]);
  }
  return ids.size === 1 ? [...ids][0] : undefined;
}

export function metadata(text) {
  const rows = new Map();
  const lines = linesOf(text.split("\n", 60).join("\n"));
  const start = lines.findIndex(l => l.startsWith("|"));
  for (let i = start; i >= 0 && lines[i]?.startsWith("|"); i++) {
    const [key, value = "", ...extra] = cells(lines[i]);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push({ value, line: i + 1, extra });
  }
  return rows;
}

function issue(file, line, message, rule = "alignment") {
  return { file, line, rule, message: "L" + line + " " + message };
}
const ruleHeaders = { AUTH: "规则|主题|唯一正文|正反设计走查", AR: "规则|共同要求|可核对出口", ADJ: "稳定 ID|日期|冲突|两侧原文与批准情况|裁定与适用范围|承接" };
export function catalog(read) {
  const definitions = new Map(), versions = new Map(), errors = [], entries = new Map();
  for (const [kind, file] of Object.entries(sources)) {
    let text;
    try { text = read(file); } catch { /* report all missing sources together */ }
    const error = (n, msg) => errors.push(issue(file, n, msg, "arch-source"));
    if (!text) { error(1, "正文不可读，请恢复框架指定来源"); continue; }
    const fields = metadata(text);
    if (kind !== "ADJ") {
      const rows = [...(fields.get("版本") ?? []), ...(fields.get("文档类型 / 版本") ?? [])];
      const version = rows[0]?.value.match(/(?:^|\/\s*)(v\d+\.\d+(?:\.\d+)?(?:-draft)?)$/)?.[1];
      if (rows.length !== 1 || !version) error(1, "请提供唯一可解析的正文版本");
      versions.set(kind, version);
    }
    let section = "", table = "", history = false;
    function define(key, line) {
      key = tokenKey(key);
      if (definitions.has(key)) error(line, "重复定义 " + key + "，请核对首处 L" + definitions.get(key).line);
      else definitions.set(key, { file, line });
    }
    for (const [index, line] of linesOf(text).entries()) {
      const n = index + 1;
      if (/^##\s/.test(line)) {
        section = line.match(/^##\s+(\d+)(?=[.、\s])/)?.[1] ?? "";
        history = /^##\s+(?:v\d|变更|修订|历史|附录.*历史)/.test(line);
      }
      if (history) continue;
      const heading = line.match(/^#{2,6}\s+(\d+(?:\.\d+)*)(?:[.、])?(?:\s|$)/);
      if (heading && (kind === "MCP" || kind === "治理面")) define(kind + "§" + heading[1], n);
      if (kind === "MCP" && section === "8") {
        const adr = line.match(/^\d+[.)]\s+(?:\*\*)?(ADR-\d{2})(?!\d)/);
        if (adr) define("MCP" + adr[1], n);
      }
      if (!line.startsWith("|")) { table = ""; continue; }
      const columns = cells(line);
      if (!table) table = columns.join("|");
      const [first, second] = columns;
      if (kind === "AR" && section === "1" && table.startsWith("入口|当前版本")) {
        const link = first.match(/^\[.+?\]\(([^)]+)\)$/)?.[1];
        const target = first === "本文" ? file : link && path.posix.join(path.posix.dirname(file), link);
        if (target) {
          if (entries.has(target)) error(n, "框架入口重复 " + target);
          entries.set(target, { version: second?.split(/[（\s]/)[0], line: n });
        }
      }
      if (kind === "MCP" && section === "7" && table.startsWith("阶段|")) {
        const phase = first.match(/^(?:\*\*)?(Phase\s+\d+)(?!\d)/);
        if (phase) define("MCP" + phase[1], n);
      }
      if (table === ruleHeaders[kind] && (kind === "ADJ" || section === "2")) {
        const id = first.match(/^(AUTH-\d{2}|AR-\d{2}|ADJ-\d{3})(?:\s|$)/)?.[1];
        if (id?.startsWith(kind + "-")) define(id, n);
      }
    }
    if (![...definitions.keys()].some(k => kindOf(k) === kind)) error(1, "未找到定义，请核对正式章节或规则索引表");
  }
  for (const [kind, actual] of versions) {
    const entry = entries.get(sources[kind]);
    if (!entry || entry.version !== actual) errors.push(issue(sources.AR, entry?.line ?? 1,
      "框架版本 " + (entry?.version ?? "缺失") + " 与 " + sources[kind] + " " + actual + " 不符，请同步 §1", "arch-source"));
  }
  return { definitions, versions, errors };
}

export function architecture(file, rows, index) {
  const errors = [], refs = [];
  const fields = rows.get("架构对齐") ?? [];
  const fail = (line, message) => errors.push(issue(file, line, message, "arch-align"));
  if (fields.length > 1) fail(fields[1].line, "架构对齐重复，请合并为一行");
  for (const { value, line, extra } of fields) {
    const tokens = value.split(/[·、；;]/).map(t => t.trim()).filter(Boolean);
    if (!tokens.length || extra.length) fail(line, "请填写单元格「架构对齐」的完整编号");
    for (const token of tokens) {
      const key = tokenKey(token);
      const owner = sources[kindOf(key)];
      if (!owner || !/^(?:(?:MCP|治理面)\s*§\s*\d+(?:\.\d+)*|MCP\s*(?:ADR-\d{2}|Phase\s+\d+)|(?:AUTH|AR)-\d{2}|ADJ-\d{3})$/i.test(token)) {
        fail(line, "「架构对齐」引用无法识别：" + token + "，请核对框架编号");
        continue;
      }
      refs.push({ owner, key, file, line });
      if (!index.definitions.has(key)) fail(line, token + " 不存在于 " + owner + "，请核对正式定义");
    }
  }
  return { errors, refs };
}

function empty(s) {
  return /^(?:[-—…]*|todo|tbd|待填(?:写)?|请填写.*|[（(]写明.*[）)])$/i.test(s.replace(/[*_`]/g, "").trim());
}
function validLink(root, file, link, tracked, design) {
  if (!link.endsWith(".md") || /[\\:#?%]/.test(link) || path.isAbsolute(link)) return false;
  const target = path.posix.join(path.posix.dirname(file), link);
  if (target === file || target.startsWith("../") || (tracked && !tracked.has(target))) return false;
  if (design && !/^webui\/docs\/design-system\/\d\d-[^/]+\.md$/.test(target)) return false;
  try {
    const abs = path.resolve(root, target);
    return statSync(abs).isFile() && realpathSync(abs) === path.join(realpathSync(root), target);
  } catch { return false; }
}
export function registration({ root, file, text, rows, legacy, tracked, paired }) {
  const errors = [];
  if (!standard(file) || (legacy && !rows.has("适用域") && !rows.has("对齐依据"))) return errors;
  function requireValue(key) {
    const values = rows.get(key) ?? [];
    const entry = values[0];
    if (values.length !== 1 || entry.extra.length || empty(entry.value)) {
      errors.push(issue(file, entry?.line ?? 1, "请填写唯一有效的「" + key + "」"));
      return "";
    }
    return entry.value;
  }
  function links(key) {
    const raw = requireValue(key);
    const pattern = /\[[^\]\n]+\]\(([^()\s]+)\)/g;
    const targets = Array.from(raw.matchAll(pattern), m => m[1]);
    if (!targets.length || /[`\\]|!\[/.test(raw) || /[\[\]()]/.test(raw.replace(pattern, "")) ||
        targets.some(t => !validLink(root, file, t, tracked, key === "设计章节"))) {
      errors.push(issue(file, rows.get(key)?.[0].line ?? 1, key + "「" + raw + "」须指向仓内有效的相对正文文件"));
    }
    return targets.map(t => path.posix.join(path.posix.dirname(file), t));
  }
  const domains = requireValue("适用域").split("、").map(t => t.trim());
  const refs = links("对齐依据");
  if (domains.length === 1 && domains[0] === "不适用") requireValue("原因");
  else if (domains.some(d => !["产品取舍", "架构", "WebUI"].includes(d)) || new Set(domains).size !== domains.length) {
    errors.push(issue(file, rows.get("适用域")?.[0].line ?? 1, "请选择不重复的产品取舍、架构、WebUI 或单独不适用"));
  }
  if (domains.includes("架构")) requireValue("架构对齐");
  if (domains.includes("WebUI")) links("设计章节");
  if (domains.includes("产品取舍")) {
    const spec = file.replace(/^docs\/plans\//, "docs/specs/").replace(/-plan\.md$/, "-spec.md");
    if (file.startsWith("docs/plans/") && refs.includes(spec) && paired?.(spec)) return errors;
    const lines = linesOf(text);
    const start = lines.indexOf("## 产品取舍");
    const end = lines.findIndex((l,i) => i > start && /^#{1,2} /.test(l));
    const section = start < 0 ? [] : lines.slice(start+1, end < 0 ? undefined : end);
    for (const label of ["任务","取舍","可验证结果"]) {
      const matches = section.map(l => l.replace(/^[-*]\s+/, "")).filter(l => l.startsWith(label + "："));
      if (matches.length !== 1 || empty(matches[0].slice(label.length+1))) errors.push(issue(file, start+1 || 1, "产品取舍须逐行写明" + label));
    }
  }
  return errors;
}
