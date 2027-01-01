/**
 * REQ-0393 (A1, ADJ-036): Pure-static HTML template sanitizer & trusted server-side slot renderer.
 * Enforces strict tag/attribute/CSS allowlist, 4-slot semantic alignment, zero scripts/external assets,
 * and generates both sandboxed static HTML and outer accessible approved summary text.
 */

import { createHash } from "node:crypto";
import { APP_HOSTING_LIMITS, type ApprovedReportSummary } from "./config.js";
import { formatFixed2 } from "./calendar-validator.js";

const ALLOWED_TAGS = new Set([
  "main",
  "header",
  "section",
  "div",
  "h1",
  "h2",
  "p",
  "span",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "style"
]);

const ALLOWED_ATTRS = new Set(["class", "data-slot"]);
const REQUIRED_SLOTS = ["period", "current", "previous", "categories"] as const;
const ALLOWED_SLOT_SET = new Set<string>(REQUIRED_SLOTS);
const ALLOWED_GENERIC_TEXT = new Set(["销售概览", "本期", "上期", "商品分类"]);

const CLASS_NAME_RE = /^[a-z][a-z0-9_-]{0,48}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const PX_0_99_RE = /^([0-9]{1,2})px$/;
const FONT_SIZE_RE = /^(1[2-9]|2[0-9]|3[0-6])px$/;
const LINE_HEIGHT_RE = /^(1[4-9]|[2-4][0-9]|5[0-6])px$/;
const FONT_WEIGHT_RE = /^(400|500|600|700)$/;
const GRID_COLS_RE = /^repeat\([1-4],\s*1fr\)$|^1fr(\s+1fr){0,3}$/;
const DISPLAY_RE = /^(block|grid|flex)$/;
const TEXT_ALIGN_RE = /^(left|center|right)$/;

const ALLOWED_CSS_PROPS: Record<string, RegExp> = {
  color: HEX_COLOR_RE,
  "background-color": HEX_COLOR_RE,
  padding: PX_0_99_RE,
  margin: PX_0_99_RE,
  gap: PX_0_99_RE,
  "border-radius": PX_0_99_RE,
  "font-size": FONT_SIZE_RE,
  "font-weight": FONT_WEIGHT_RE,
  "line-height": LINE_HEIGHT_RE,
  display: DISPLAY_RE,
  "grid-template-columns": GRID_COLS_RE,
  "text-align": TEXT_ALIGN_RE
};

export type TemplateValidationResult =
  | {
      ok: true;
      canonicalTemplate: string;
      templateDigest: string;
      elementCount: number;
      styleCss: string;
    }
  | { ok: false; code: string; message: string };

type ElementNode = {
  tag: string;
  attrs: Record<string, string>;
  children: Array<ElementNode | string>;
};

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function validateCssBlock(cssRaw: string): { ok: true; canonicalCss: string } | { ok: false; code: string; message: string } {
  if (/url\s*\(|@import|expression\s*\(|javascript:|behavior:|<\/style/i.test(cssRaw)) {
    return { ok: false, code: "TEMPLATE_CSS_FORBIDDEN_TOKEN", message: "样式包含禁止的外部引用或动态表达式" };
  }
  const stripped = cssRaw.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  if (!stripped) return { ok: true, canonicalCss: "" };

  const rules: string[] = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let consumed = "";
  let m: RegExpExecArray | null;
  while ((m = ruleRe.exec(stripped)) !== null) {
    consumed += m[0];
    const selector = m[1].trim();
    const body = m[2].trim();
    if (!selector.startsWith(".") || !CLASS_NAME_RE.test(selector.slice(1))) {
      return { ok: false, code: "TEMPLATE_CSS_SELECTOR_INVALID", message: `样式选择器仅允许单类选择器: ${selector}` };
    }
    const decls: string[] = [];
    for (const part of body.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx <= 0) {
        return { ok: false, code: "TEMPLATE_CSS_DECL_INVALID", message: `非法样式声明: ${trimmed}` };
      }
      const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const val = trimmed.slice(colonIdx + 1).trim();
      const validator = ALLOWED_CSS_PROPS[prop];
      if (!validator || !validator.test(val)) {
        return { ok: false, code: "TEMPLATE_CSS_PROP_DENIED", message: `不允许的样式属性或取值: ${prop}: ${val}` };
      }
      decls.push(`${prop}: ${val};`);
    }
    if (decls.length > 0) {
      rules.push(`${selector} { ${decls.join(" ")} }`);
    }
  }
  if (consumed.replace(/\s+/g, "") !== stripped.replace(/\s+/g, "")) {
    return { ok: false, code: "TEMPLATE_CSS_SYNTAX_ERROR", message: "样式块存在无法解析的多余语法" };
  }
  return { ok: true, canonicalCss: rules.join("\n") };
}

function parseStrictXmlTemplate(html: string): { ok: true; root: ElementNode; elementCount: number } | { ok: false; code: string; message: string } {
  const trimmed = html.trim();
  if (!trimmed.startsWith("<main") || !trimmed.endsWith("</main>")) {
    return { ok: false, code: "TEMPLATE_ROOT_INVALID", message: "模板必须以单一 <main> 为根节点并显式闭合" };
  }
  if (/<!--|<!\[CDATA\[|<\?|<!doctype/i.test(trimmed)) {
    return { ok: false, code: "TEMPLATE_CONSTRUCT_FORBIDDEN", message: "模板禁止注释、CDATA、处理指令或 DOCTYPE" };
  }

  const stack: ElementNode[] = [];
  let root: ElementNode | null = null;
  let elementCount = 0;
  let idx = 0;

  while (idx < trimmed.length) {
    if (trimmed[idx] === "<") {
      // Closing tag
      if (trimmed[idx + 1] === "/") {
        const closeEnd = trimmed.indexOf(">", idx + 2);
        if (closeEnd < 0) return { ok: false, code: "TEMPLATE_MALFORMED_TAG", message: "存在未闭合的结束标签" };
        const closeTag = trimmed.slice(idx + 2, closeEnd).trim().toLowerCase();
        const top = stack.pop();
        if (!top || top.tag !== closeTag) {
          return { ok: false, code: "TEMPLATE_TAG_MISMATCH", message: `标签闭合不匹配: </${closeTag}>` };
        }
        idx = closeEnd + 1;
        continue;
      }

      // Opening tag
      const openEnd = trimmed.indexOf(">", idx + 1);
      if (openEnd < 0) return { ok: false, code: "TEMPLATE_MALFORMED_TAG", message: "存在未闭合的开始标签" };
      const rawInside = trimmed.slice(idx + 1, openEnd).trim();
      if (rawInside.endsWith("/")) {
        return { ok: false, code: "TEMPLATE_SELF_CLOSING_FORBIDDEN", message: "模板要求显式闭合标签，禁止自闭合语法" };
      }

      const tagMatch = /^([a-zA-Z][a-zA-Z0-9]*)(?:\s+([\s\S]*))?$/.exec(rawInside);
      if (!tagMatch) {
        return { ok: false, code: "TEMPLATE_TAG_SYNTAX", message: `非法标签语法: <${rawInside}>` };
      }
      const tag = tagMatch[1].toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        return { ok: false, code: "TEMPLATE_TAG_FORBIDDEN", message: `禁止使用标签 <${tag}>` };
      }

      const attrs: Record<string, string> = {};
      const attrRaw = (tagMatch[2] ?? "").trim();
      if (attrRaw) {
        const attrRe = /([a-zA-Z][a-zA-Z0-9_-]*)\s*=\s*"([^"]*)"/g;
        let attrConsumed = "";
        let am: RegExpExecArray | null;
        while ((am = attrRe.exec(attrRaw)) !== null) {
          attrConsumed += am[0];
          const k = am[1].toLowerCase();
          const v = am[2].trim();
          if (!ALLOWED_ATTRS.has(k)) {
            return { ok: false, code: "TEMPLATE_ATTR_FORBIDDEN", message: `禁止使用属性 ${k}` };
          }
          if (k in attrs) {
            return { ok: false, code: "TEMPLATE_ATTR_DUPLICATE", message: `重复属性 ${k}` };
          }
          if (k === "class") {
            const parts = v.split(/\s+/).filter(Boolean);
            if (parts.length === 0 || parts.some((p) => !CLASS_NAME_RE.test(p))) {
              return { ok: false, code: "TEMPLATE_CLASS_INVALID", message: `非法 class 值: ${v}` };
            }
          }
          if (k === "data-slot") {
            if (tag !== "div" || !ALLOWED_SLOT_SET.has(v)) {
              return { ok: false, code: "TEMPLATE_SLOT_INVALID", message: `data-slot 仅允许位于 div 且为四个标准槽位之一: ${v}` };
            }
          }
          attrs[k] = v;
        }
        if (attrConsumed.replace(/\s+/g, "") !== attrRaw.replace(/\s+/g, "")) {
          return { ok: false, code: "TEMPLATE_ATTR_SYNTAX", message: `存在非法属性语法（需双引号）: ${attrRaw}` };
        }
      }

      elementCount += 1;
      if (elementCount > APP_HOSTING_LIMITS.maxTemplateElements) {
        return { ok: false, code: "TEMPLATE_TOO_MANY_ELEMENTS", message: `模板元素数超过上限 ${APP_HOSTING_LIMITS.maxTemplateElements}` };
      }

      const node: ElementNode = { tag, attrs, children: [] };
      if (stack.length === 0) {
        if (root) return { ok: false, code: "TEMPLATE_MULTIPLE_ROOTS", message: "模板仅允许单一根元素" };
        root = node;
      } else {
        stack[stack.length - 1].children.push(node);
      }

      // Special raw-text handling for <style>
      if (tag === "style") {
        const closeStyleIdx = trimmed.indexOf("</style>", openEnd + 1);
        if (closeStyleIdx < 0) {
          return { ok: false, code: "TEMPLATE_STYLE_UNCLOSED", message: "<style> 标签未闭合" };
        }
        node.children.push(trimmed.slice(openEnd + 1, closeStyleIdx));
        idx = closeStyleIdx + "</style>".length;
        continue;
      }

      stack.push(node);
      idx = openEnd + 1;
    } else {
      const nextLt = trimmed.indexOf("<", idx);
      const text = trimmed.slice(idx, nextLt < 0 ? trimmed.length : nextLt);
      if (stack.length === 0) {
        if (text.trim()) return { ok: false, code: "TEMPLATE_TEXT_OUTSIDE_ROOT", message: "根节点外存在多余文本" };
      } else if (text.trim()) {
        stack[stack.length - 1].children.push(text.trim());
      }
      idx = nextLt < 0 ? trimmed.length : nextLt;
    }
  }

  if (stack.length !== 0 || !root) {
    return { ok: false, code: "TEMPLATE_UNBALANCED_TAGS", message: "模板标签存在未闭合节点" };
  }
  return { ok: true, root, elementCount };
}

function serializeNode(node: ElementNode, slotHtml?: Record<string, string>): string {
  const attrParts: string[] = [];
  if (node.attrs.class) attrParts.push(`class="${escapeHtml(node.attrs.class)}"`);
  if (node.attrs["data-slot"]) attrParts.push(`data-slot="${escapeHtml(node.attrs["data-slot"])}"`);
  const open = attrParts.length > 0 ? `<${node.tag} ${attrParts.join(" ")}>` : `<${node.tag}>`;

  if (node.tag === "style") {
    const css = node.children.filter((c): c is string => typeof c === "string").join("");
    return `${open}${css}</style>`;
  }

  const slotName = node.attrs["data-slot"];
  if (slotName && slotHtml && slotName in slotHtml) {
    return `${open}${slotHtml[slotName]}</${node.tag}>`;
  }

  const inner = node.children
    .map((child) => (typeof child === "string" ? escapeHtml(child) : serializeNode(child, slotHtml)))
    .join("");
  return `${open}${inner}</${node.tag}>`;
}

/**
 * Validates pure-static HTML template against REQ-0393 rules:
 * - <= 16 KiB UTF-8, <= 100 elements, single <main>, <= 1 <style>
 * - Only 4 empty data-slot divs: period, current, previous, categories
 * - Only generic allowed heading texts (no injected numbers/constants)
 * - Semantic alignment: "本期" heading must pair with data-slot="current", "上期" with "previous",
 *   "商品分类" with "categories" in the same container (rejects swapped period labels!).
 */
export function validateStaticHtmlTemplate(rawHtml: string): TemplateValidationResult {
  const bytes = Buffer.byteLength(rawHtml, "utf8");
  if (bytes === 0) {
    return { ok: false, code: "TEMPLATE_EMPTY", message: "模板内容为空" };
  }
  if (bytes > APP_HOSTING_LIMITS.maxTemplateBytes) {
    return { ok: false, code: "TEMPLATE_TOO_LARGE", message: `模板体积 ${bytes} 字节超过上限 ${APP_HOSTING_LIMITS.maxTemplateBytes} 字节` };
  }
  if (/javascript:|on[a-z]+\s*=|<script|<iframe|<object|<embed|<form|<link|<meta/i.test(rawHtml)) {
    return { ok: false, code: "TEMPLATE_ACTIVE_CONTENT_FORBIDDEN", message: "静态模板禁止脚本、事件处理器、表单或外部嵌入" };
  }

  const parsed = parseStrictXmlTemplate(rawHtml);
  if (!parsed.ok) return parsed;

  let styleCount = 0;
  let canonicalCss = "";
  const foundSlots = new Map<string, ElementNode>();

  const walk = (node: ElementNode, parent: ElementNode | null): { ok: true } | { ok: false; code: string; message: string } => {
    if (node.tag === "style") {
      styleCount += 1;
      if (styleCount > 1) {
        return { ok: false, code: "TEMPLATE_MULTIPLE_STYLES", message: "模板仅允许至多一个 <style> 标签" };
      }
      const cssText = node.children.filter((c): c is string => typeof c === "string").join("");
      const checkedCss = validateCssBlock(cssText);
      if (!checkedCss.ok) return checkedCss;
      canonicalCss = checkedCss.canonicalCss;
      node.children = [canonicalCss];
      return { ok: true };
    }

    const slot = node.attrs["data-slot"];
    if (slot) {
      if (foundSlots.has(slot)) {
        return { ok: false, code: "TEMPLATE_DUPLICATE_SLOT", message: `重复的 data-slot="${slot}"` };
      }
      if (node.children.length > 0) {
        return { ok: false, code: "TEMPLATE_SLOT_NOT_EMPTY", message: `槽位 data-slot="${slot}" 必须为空 div` };
      }
      // Verify semantic alignment with sibling heading inside parent container
      if (parent && (slot === "current" || slot === "previous" || slot === "categories")) {
        const siblingHeadings = parent.children
          .filter((c): c is ElementNode => typeof c !== "string" && (c.tag === "h1" || c.tag === "h2"))
          .map((h) => h.children.filter((t): t is string => typeof t === "string").join("").trim());
        const expectedHeading = slot === "current" ? "本期" : slot === "previous" ? "上期" : "商品分类";
        if (siblingHeadings.length > 0 && !siblingHeadings.includes(expectedHeading)) {
          return {
            ok: false,
            code: "TEMPLATE_SLOT_HEADING_MISMATCH",
            message: `槽位 data-slot="${slot}" 与同块标题(${siblingHeadings.join(",")})语义错位，应匹配「${expectedHeading}」`
          };
        }
      }
      foundSlots.set(slot, node);
    }

    for (const child of node.children) {
      if (typeof child === "string") {
        if (!ALLOWED_GENERIC_TEXT.has(child)) {
          return {
            ok: false,
            code: "TEMPLATE_UNTRUSTED_TEXT",
            message: `模板禁止硬编码业务常量或非通用文本: "${child.slice(0, 40)}"`
          };
        }
      } else {
        const res = walk(child, node);
        if (!res.ok) return res;
      }
    }
    return { ok: true };
  };

  const walked = walk(parsed.root, null);
  if (!walked.ok) return walked;

  for (const reqSlot of REQUIRED_SLOTS) {
    if (!foundSlots.has(reqSlot)) {
      return { ok: false, code: "TEMPLATE_MISSING_SLOT", message: `模板缺少必需槽位 data-slot="${reqSlot}"` };
    }
  }

  const canonicalTemplate = serializeNode(parsed.root);
  const templateDigest = createHash("sha256").update(canonicalTemplate, "utf8").digest("hex");
  return {
    ok: true,
    canonicalTemplate,
    templateDigest,
    elementCount: parsed.elementCount,
    styleCss: canonicalCss
  };
}

export function buildApprovedSummaryText(summary: ApprovedReportSummary): string {
  const demoTag = summary.isDemoRelease ? "（内部授权演示发布集）" : "";
  const lines = [
    `销售概览 · ${summary.sourceLabel}${demoTag}`,
    `来源: ${summary.sourceKey} | 版本: ${summary.readVersion} | 业务截至日: ${summary.businessAsOf} (${summary.timezone})`,
    `本期 (${summary.currentPeriod.start} ~ ${summary.currentPeriod.end}): 销售额 ${formatFixed2(summary.current.salesScaled)} | 利润 ${formatFixed2(summary.current.profitScaled)} | 订单量 ${summary.current.orders}（零行日 ${summary.zeroRowDaysCurrent} 天）`,
    `上期 (${summary.previousPeriod.start} ~ ${summary.previousPeriod.end}): 销售额 ${formatFixed2(summary.previous.salesScaled)} | 利润 ${formatFixed2(summary.previous.profitScaled)} | 订单量 ${summary.previous.orders}（零行日 ${summary.zeroRowDaysPrevious} 天）`,
    "本期商品分类:"
  ];
  if (summary.categories.length === 0) {
    lines.push("- （本期完整范围无业务行，合法零行）");
  } else {
    for (const row of summary.categories) {
      lines.push(`- ${row.category}: 销售额 ${formatFixed2(row.salesScaled)} | 利润 ${formatFixed2(row.profitScaled)} | 订单量 ${row.orders}`);
    }
  }
  return lines.join("\n");
}

const PLATFORM_BASE_CSS = [
  "body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a}",
  "*{box-sizing:border-box}",
  "[data-slot]{margin-top:12px;font-size:14px;font-variant-numeric:tabular-nums}",
  "[data-slot=period]{margin:0;line-height:1.6;align-self:center}",
  "[data-slot=current],[data-slot=previous]{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}",
  "article{font-weight:400}",
  "strong{display:block;font-weight:650;font-size:22px;line-height:1.6}",
  "table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:15px}",
  "td,th{padding:10px 8px;text-align:right;border-bottom:1px solid #cbd5e1;overflow-wrap:anywhere}",
  "td:first-child,th:first-child{text-align:left}",
  "th{font-weight:600}"
].join("");

const SANDBOX_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'";

/**
 * Renders the final self-contained pure-static HTML snapshot by filling the 4 validated slots
 * exclusively from server-approved structured data.
 */
export function renderStaticSnapshotHtml(
  validatedTemplate: Extract<TemplateValidationResult, { ok: true }>,
  summary: ApprovedReportSummary
): { html: string; contentDigest: string; approvedSummaryText: string } {
  const parsed = parseStrictXmlTemplate(validatedTemplate.canonicalTemplate);
  if (!parsed.ok) {
    throw new Error(`Cannot render unvalidated template: ${parsed.code}`);
  }

  const demoBadge = summary.isDemoRelease ? " · 固定授权演示快照" : " · 固定快照";
  const periodHtml =
    `<b><span translate="no" class="notranslate">${escapeHtml(summary.sourceLabel)}</span></b> ` +
    `${escapeHtml(summary.currentPeriod.start)} ~ ${escapeHtml(summary.currentPeriod.end)} · 对比 ${escapeHtml(summary.previousPeriod.start)} ~ ${escapeHtml(summary.previousPeriod.end)}` +
    ` · 业务截至日 <span translate="no" class="notranslate">${escapeHtml(summary.businessAsOf)}</span>`;

  const renderMetricCards = (m: { salesScaled: number; profitScaled: number; orders: number }) =>
    `<article>销售额<strong>${escapeHtml(formatFixed2(m.salesScaled))}</strong></article>` +
    `<article>利润<strong>${escapeHtml(formatFixed2(m.profitScaled))}</strong></article>` +
    `<article>订单量<strong>${escapeHtml(String(m.orders))}</strong></article>`;

  const categoriesBody =
    summary.categories.length === 0
      ? `<tr><td colspan="4">本期完整范围无业务记录（合法零行）</td></tr>`
      : summary.categories
          .map(
            (r) =>
              `<tr><td><span translate="no" class="notranslate">${escapeHtml(r.category)}</span></td>` +
              `<td>${escapeHtml(formatFixed2(r.salesScaled))}</td>` +
              `<td>${escapeHtml(formatFixed2(r.profitScaled))}</td>` +
              `<td>${escapeHtml(String(r.orders))}</td></tr>`
          )
          .join("");

  const categoriesHtml =
    `<table><thead><tr><th>本期分类</th><th>销售额</th><th>利润</th><th>订单量</th></tr></thead>` +
    `<tbody>${categoriesBody}</tbody></table>`;

  const filledMain = serializeNode(parsed.root, {
    period: periodHtml,
    current: renderMetricCards(summary.current),
    previous: renderMetricCards(summary.previous),
    categories: categoriesHtml
  });

  const html =
    `<!doctype html><html lang="zh"><head><meta charset="UTF-8">` +
    `<title>销售概览${escapeHtml(demoBadge)}</title>` +
    `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}">` +
    `<style>${PLATFORM_BASE_CSS}</style></head><body>${filledMain}</body></html>`;

  const contentDigest = createHash("sha256").update(html, "utf8").digest("hex");
  const approvedSummaryText = buildApprovedSummaryText(summary);
  return { html, contentDigest, approvedSummaryText };
}

export const DEFAULT_STATIC_SALES_TEMPLATE = `<main class="report">
  <style>
    .report { color: #1e293b; background-color: #f1f5f9; padding: 24px; display: grid; gap: 20px; font-size: 14px; line-height: 22px; }
    .report-header { background-color: #ffffff; padding: 20px; border-radius: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; text-align: left; }
    .report-title { color: #0f172a; font-size: 28px; font-weight: 700; line-height: 36px; margin: 0px; }
    .period-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
    .period-card { background-color: #ffffff; padding: 20px; border-radius: 12px; display: grid; gap: 16px; }
    .period-heading { color: #1d4ed8; font-size: 20px; font-weight: 600; line-height: 28px; margin: 0px; }
    .category-panel { background-color: #ffffff; padding: 20px; border-radius: 12px; display: grid; gap: 16px; }
    .category-heading { color: #0f172a; font-size: 20px; font-weight: 600; line-height: 28px; margin: 0px; }
  </style>
  <header class="report-header">
    <h1 class="report-title">销售概览</h1>
    <div data-slot="period"></div>
  </header>
  <section class="period-grid">
    <div class="period-card">
      <h2 class="period-heading">本期</h2>
      <div data-slot="current"></div>
    </div>
    <div class="period-card">
      <h2 class="period-heading">上期</h2>
      <div data-slot="previous"></div>
    </div>
  </section>
  <section class="category-panel">
    <h2 class="category-heading">商品分类</h2>
    <div data-slot="categories"></div>
  </section>
</main>`;
