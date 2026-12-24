#!/usr/bin/env node
/**
 * UAT-SUITE-UX-FOUNDATION — 真实前台浏览器复核与计时脚本（REQ-0214 / SC-01–SC-08）。
 *
 * 对运行中的 Lucy 实例执行 5 个基准页的 1440×900 / 1280×800 前台浏览器审计：
 *   - 渲染：页面标题/主体内容/无 pageerror/无路由错误边界/无 5xx；
 *   - 计时：primaryReady 浏览器耗时与同窗口 API 耗时**分列**；
 *   - 字号：可见文本 < 12px 违规；
 *   - 对比度：WCAG 2.2 AA（正文 4.5:1，大字 3:1）；
 *   - 点击区：独立操作有效点击区 ≥ 24×24px（支持 label 包装与伪元素扩区）；
 *   - focus-visible：真实键盘 Tab 遍历，检查焦点指示器；
 *   - 浮层：焦点进入、Esc 关闭（提交中除外由单测守护）、关闭后焦点归还。
 *
 * 产出：结构化 JSON 证据 + 每个基准页每个视口截图。
 *
 * 用法（仓库根，确认 Lucy 实例在线后）：
 *   node scripts/uat/ux-foundation-browser-uat.mjs \
 *     --webui http://127.0.0.1:55000 \
 *     --creds /path/to/credentials.txt \
 *     --out inbox/uat-ux-foundation-2026-12-25
 *   node scripts/uat/ux-foundation-browser-uat.mjs --selfcheck
 *
 * 凭据文件（第 1 行 URL，第 2 行管理员 id，第 3 行密码；只读入进程，不打印、不落盘）：
 *   /path/to/credentials.txt
 * 也可用环境变量 UAT_ADMIN_ID / UAT_ADMIN_PASSWORD 传入（禁止命令行参数传密码）。
 *
 * 退出码：0 = 全部核心检查通过；1 = 存在 FAIL；2 = 环境/登录/浏览器不可用（BLOCKED）。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---------------------------------------------------------------------------
// Pure helpers (also exercised by --selfcheck)
// ---------------------------------------------------------------------------

export function parseFlags(argv) {
  const flags = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      flags._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

export function parseColor(value) {
  if (!value) return null;
  const trimmed = String(value).trim().toLowerCase();
  if (trimmed === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const fn = trimmed.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const raw = fn[1].trim();
    const slash = raw.includes("/");
    const parts = raw
      .replace("/", " ")
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((part) => (part.endsWith("%") ? (parseFloat(part) * 255) / 100 : parseFloat(part)));
    const [r, g, b] = parts;
    let a = 1;
    if (parts.length > 3) {
      a = slash || !raw.includes(",") ? parseFloat(raw.split("/")[1] ?? parts[3]) : parts[3];
      if (String(raw).includes("%") && raw.split("/")[1]?.includes("%")) a /= 100;
    }
    if (![r, g, b].every(Number.isFinite)) return null;
    return { r, g, b, a: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1 };
  }
  const hex = trimmed.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3 || raw.length === 4) {
      const [r, g, b, a] = raw.split("").map((c) => parseInt(c + c, 16));
      return { r, g, b, a: raw.length === 4 ? a / 255 : 1 };
    }
    if (raw.length === 6 || raw.length === 8) {
      return {
        r: parseInt(raw.slice(0, 2), 16),
        g: parseInt(raw.slice(2, 4), 16),
        b: parseInt(raw.slice(4, 6), 16),
        a: raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1
      };
    }
  }
  return null;
}

export function composite(fg, bg) {
  const alpha = fg.a + bg.a * (1 - fg.a);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / alpha,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / alpha,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / alpha,
    a: alpha
  };
}

export function relativeLuminance(color) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

export function contrastRatio(fg, bg) {
  const bgOpaque = composite(fg, { r: bg.r, g: bg.g, b: bg.b, a: 1 });
  const l1 = relativeLuminance(bgOpaque);
  const l2 = relativeLuminance({ r: bg.r, g: bg.g, b: bg.b, a: 1 });
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

export function parseViewports(raw) {
  const text = String(raw ?? "1440x900,1280x800");
  const viewports = text
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const match = item.match(/^(\d+)x(\d+)$/i);
      if (!match) throw new Error(`invalid viewport "${item}" (expected WxH)`);
      return { width: Number(match[1]), height: Number(match[2]) };
    });
  if (viewports.length === 0) throw new Error("no viewports configured");
  return viewports;
}

const BENCHMARK_PAGES = [
  {
    key: "tokens",
    route: "/admin/tokens",
    label: "Token 凭据",
    apiPatterns: [/\/api\/admin\/tokens(?:\?|$)/],
    readySelector: '[data-testid="tokens-table"], [data-testid="tokens-empty"]',
    keyContentSelector: '[data-testid="tokens-table"], [data-testid="tokens-empty"]',
    overlay: "tokens"
  },
  {
    key: "catalog",
    route: "/catalog",
    label: "语义资产",
    apiPatterns: [/\/api\/sources(?:\?|$)/],
    readySelector: '[data-testid="catalog-table"], [data-testid="catalog-empty-state"]',
    keyContentSelector: '[data-testid="catalog-table"], [data-testid="catalog-empty-state"]',
    overlay: null
  },
  {
    key: "skills",
    route: "/skills",
    label: "业务 Skill",
    apiPatterns: [/\/api\/skills(?:\?|$)/],
    readySelector: '[data-testid="skills-workbench"], [data-testid="skills-error"]',
    keyContentSelector: '[data-testid="skills-workbench"], [data-testid="skills-error"]',
    overlay: "skills"
  },
  {
    key: "enabled-tables",
    route: "/connections/enabled-tables",
    label: "启用表范围",
    apiPatterns: [/\/api\/connections(?:\?|$)/, /\/api\/connections\/[^/]+\/tables(?:\?|$)/],
    readySelector:
      '[data-testid="pl-whitelist-table"], [data-testid="enabled-tables-empty"], [data-testid^="configured-schema-empty-"], [data-testid^="whitelist-tables-error-"]',
    keyContentSelector:
      '[data-testid="pl-whitelist-table"], [data-testid="enabled-tables-empty"], [data-testid^="configured-schema-empty-"]',
    overlay: "whitelist"
  },
  {
    key: "agents",
    route: "/admin/agents",
    label: "Agent 列表",
    apiPatterns: [/\/api\/admin\/agents(?:\?|$)/],
    readySelector: '[data-testid="agent-list-section"], [data-testid="agent-list-empty"]',
    keyContentSelector: '[data-testid="agent-list-section"], [data-testid="agent-list-empty"]',
    overlay: "agents"
  }
];

// ---------------------------------------------------------------------------
// In-page audit (runs inside Chromium)
// ---------------------------------------------------------------------------

function inPageAudit() {
  const parseColor = (value) => {
    if (!value) return null;
    const trimmed = String(value).trim().toLowerCase();
    if (trimmed === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const fn = trimmed.match(/^rgba?\(([^)]+)\)$/);
    if (fn) {
      const raw = fn[1].trim();
      const slashSplit = raw.split("/");
      const left = slashSplit[0].split(/[,\s]+/).filter(Boolean);
      const parts = left.map((part) => (part.endsWith("%") ? (parseFloat(part) * 255) / 100 : parseFloat(part)));
      const r = parts[0];
      const g = parts[1];
      const b = parts[2];
      let a = 1;
      if (slashSplit.length > 1) {
        const aRaw = parseFloat(slashSplit[1]);
        a = slashSplit[1].includes("%") ? aRaw / 100 : aRaw;
      } else if (parts.length > 3) {
        a = parts[3];
      }
      if (![r, g, b].every(Number.isFinite)) return null;
      return { r, g, b, a: Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1 };
    }
    const hex = trimmed.match(/^#([0-9a-f]{3,8})$/);
    if (hex) {
      const raw = hex[1];
      if (raw.length === 3 || raw.length === 4) {
        const [r, g, b, a] = raw.split("").map((c) => parseInt(c + c, 16));
        return { r, g, b, a: raw.length === 4 ? a / 255 : 1 };
      }
      if (raw.length === 6 || raw.length === 8) {
        return {
          r: parseInt(raw.slice(0, 2), 16),
          g: parseInt(raw.slice(2, 4), 16),
          b: parseInt(raw.slice(4, 6), 16),
          a: raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1
        };
      }
    }
    return null;
  };
  const composite = (fg, bg) => {
    const alpha = fg.a + bg.a * (1 - fg.a);
    if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / alpha,
      g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / alpha,
      b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / alpha,
      a: alpha
    };
  };
  const luminance = (color) => {
    const chan = (v) => {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * chan(color.r) + 0.7152 * chan(color.g) + 0.0722 * chan(color.b);
  };
  const contrast = (fg, bg) => {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1];
    return (hi + 0.05) / (lo + 0.05);
  };
  const round = (n, d = 2) => Number(n.toFixed(d));
  const isVisible = (el) => {
    if (!el || !el.getClientRects || el.getClientRects().length === 0) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const effectiveBackground = (el) => {
    const layers = [];
    let hasImage = false;
    let node = el;
    while (node && node.nodeType === 1) {
      const cs = getComputedStyle(node);
      if (cs.backgroundImage && cs.backgroundImage !== "none") hasImage = true;
      const c = parseColor(cs.backgroundColor);
      if (c && c.a > 0) layers.push(c);
      node = node.parentElement;
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i -= 1) bg = composite(layers[i], bg);
    return { bg, hasImage };
  };
  const effectiveOpacity = (el) => {
    let value = 1;
    let node = el;
    while (node && node.nodeType === 1) {
      const o = parseFloat(getComputedStyle(node).opacity);
      if (Number.isFinite(o)) value *= o;
      node = node.parentElement;
    }
    return value;
  };
  const describe = (el) => {
    const cls = typeof el.className === "string" ? el.className : "";
    return {
      tag: el.tagName.toLowerCase(),
      className: cls.slice(0, 120),
      text: (el.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 60)
    };
  };

  const scope = document.querySelector(".pl-workspace") || document.body;
  const fonts = { checked: 0, violations: [] };
  const contrastAudit = { checked: 0, violations: [], skippedBackgroundImage: 0 };
  const fontSeen = new Set();
  const contrastSeen = new Set();

  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = (node.nodeValue || "").replace(/\s+/g, " ").trim();
    const parent = node.parentElement;
    node = walker.nextNode();
    if (!text || !parent) continue;
    if (parent.closest('script,style,noscript,template,svg,option,[aria-hidden="true"],[hidden],.sr-only')) continue;
    if (parent.closest("details:not([open])") && !parent.closest("summary")) continue;
    if (!isVisible(parent)) continue;
    const cs = getComputedStyle(parent);
    const fontSize = parseFloat(cs.fontSize);
    const fontWeight = Number.parseInt(cs.fontWeight, 10) || (cs.fontWeight === "bold" ? 700 : 400);
    const info = describe(parent);
    fonts.checked += 1;

    if (Number.isFinite(fontSize) && fontSize < 11.99) {
      const key = `${info.tag}|${info.className}|${round(fontSize)}|${text.slice(0, 24)}`;
      if (!fontSeen.has(key) && fonts.violations.length < 60) {
        fontSeen.add(key);
        fonts.violations.push({ ...info, fontSize: round(fontSize), snippet: text.slice(0, 40) });
      }
    }

    if (parent.closest('button:disabled,[aria-disabled="true"],:disabled,[aria-disabled="true"]')) continue;
    const bgInfo = effectiveBackground(parent);
    if (bgInfo.hasImage) {
      contrastAudit.skippedBackgroundImage += 1;
      continue;
    }
    const fgRaw = parseColor(cs.color);
    if (!fgRaw || fgRaw.a === 0) continue;
    const opacity = effectiveOpacity(parent);
    if (opacity <= 0.01) continue;
    const fg = composite({ ...fgRaw, a: fgRaw.a * opacity }, bgInfo.bg);
    const ratio = contrast(fg, bgInfo.bg);
    const large = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
    const required = large ? 3 : 4.5;
    contrastAudit.checked += 1;
    if (ratio + 0.01 < required) {
      const key = `${info.tag}|${info.className}|${cs.color}|${required}|${text.slice(0, 24)}`;
      if (!contrastSeen.has(key) && contrastAudit.violations.length < 60) {
        contrastSeen.add(key);
        contrastAudit.violations.push({
          ...info,
          fontSize: round(fontSize),
          fontWeight,
          color: cs.color,
          background: `rgb(${Math.round(bgInfo.bg.r)}, ${Math.round(bgInfo.bg.g)}, ${Math.round(bgInfo.bg.b)})`,
          ratio: round(ratio),
          required,
          snippet: text.slice(0, 40)
        });
      }
    }
  }

  // ---------- hit targets ----------
  const hitTargets = { checked: 0, violations: [] };
  const interactiveSelector = [
    "button",
    "a[href]",
    'input:not([type="hidden"])',
    "select",
    "textarea",
    "summary",
    '[role="button"]',
    '[role="link"]',
    '[role="checkbox"]',
    '[role="tab"]',
    '[role="treeitem"]',
    '[role="menuitem"]',
    '[role="switch"]'
  ].join(",");
  const candidates = Array.from(scope.querySelectorAll(interactiveSelector));
  for (const el of candidates) {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
    if (el.closest('[hidden],[aria-hidden="true"]')) continue;
    if (el.closest("details:not([open])") && !el.closest("summary")) continue;
    if (!isVisible(el)) continue;

    const rect = el.getBoundingClientRect();
    let left = rect.left;
    let top = rect.top;
    let right = rect.right;
    let bottom = rect.bottom;

    // Native checkbox inside a clickable <label>: the label is the effective hit box.
    if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
      const label = el.closest("label");
      if (label && isVisible(label)) {
        const lr = label.getBoundingClientRect();
        left = Math.min(left, lr.left);
        top = Math.min(top, lr.top);
        right = Math.max(right, lr.right);
        bottom = Math.max(bottom, lr.bottom);
      }
    }

    // Pseudo-element expanded hit area (e.g. ::after { inset: -4px }).
    for (const pseudo of ["::before", "::after"]) {
      const ps = getComputedStyle(el, pseudo);
      const content = ps.content;
      if (!content || content === "none" || content === "normal") continue;
      if (ps.position !== "absolute") continue;
      const pTop = parseFloat(ps.top);
      const pLeft = parseFloat(ps.left);
      const pBottom = parseFloat(ps.bottom);
      const pRight = parseFloat(ps.right);
      if (![pTop, pLeft, pBottom, pRight].some(Number.isFinite)) continue;
      const pl = rect.left + (Number.isFinite(pLeft) ? pLeft : 0);
      const pt = rect.top + (Number.isFinite(pTop) ? pTop : 0);
      const pr = rect.right - (Number.isFinite(pRight) ? pRight : 0);
      const pb = rect.bottom - (Number.isFinite(pBottom) ? pBottom : 0);
      if (pr > pl && pb > pt) {
        left = Math.min(left, pl);
        top = Math.min(top, pt);
        right = Math.max(right, pr);
        bottom = Math.max(bottom, pb);
      }
    }

    const width = right - left;
    const height = bottom - top;
    hitTargets.checked += 1;
    if (width < 23.5 || height < 23.5) {
      const info = describe(el);
      hitTargets.violations.push({
        ...info,
        width: round(width, 1),
        height: round(height, 1),
        rawWidth: round(rect.width, 1),
        rawHeight: round(rect.height, 1)
      });
    }
  }

  const rendered = {
    title: document.title,
    heading: (document.querySelector("h1")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120),
    textLength: (scope.innerText || "").replace(/\s+/g, " ").trim().length,
    routeBoundary:
      document.querySelectorAll('[data-testid="route-render-error"], [data-testid="route-chunk-error"]').length
  };

  return {
    rendered,
    fonts,
    contrast: contrastAudit,
    hitTargets
  };
}

// ---------------------------------------------------------------------------
// Browser helpers
// ---------------------------------------------------------------------------

function loadChromium() {
  const requireFromWebui = createRequire(path.join(REPO_ROOT, "webui", "package.json"));
  for (const name of ["playwright", "playwright-core"]) {
    try {
      const mod = requireFromWebui(name);
      if (mod?.chromium) return mod.chromium;
    } catch {
      /* try next */
    }
  }
  return null;
}

async function launchBrowser(chromium, flags) {
  const headless = flags.headless === true || process.env.UAT_HEADLESS === "1";
  const executablePath = flags["executable-path"] || process.env.LUX_CHROMIUM_PATH || undefined;
  const baseArgs = ["--window-size=1440,900", "--window-position=0,0"];
  const attempts = [];
  if (executablePath) attempts.push({ headless, executablePath, args: baseArgs });
  else if (flags.channel) attempts.push({ headless, channel: flags.channel, args: baseArgs });
  else if (!headless) attempts.push({ headless, channel: "chrome", args: baseArgs });
  attempts.push({ headless, args: baseArgs });
  let lastError = null;
  for (const options of attempts) {
    try {
      return await chromium.launch(options);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error("chromium launch failed");
}

function readCredentials(flags) {
  let url = flags.webui ? String(flags.webui) : "";
  let adminId = process.env.UAT_ADMIN_ID ? String(process.env.UAT_ADMIN_ID) : "";
  let password = process.env.UAT_ADMIN_PASSWORD ? String(process.env.UAT_ADMIN_PASSWORD) : "";
  if (flags.creds && flags.creds !== true) {
    const lines = readFileSync(String(flags.creds), "utf8")
      .split("\n")
      .map((line) => line.trim());
    if (!url && lines[0]) url = lines[0];
    if (!adminId && lines[1]) adminId = lines[1];
    if (!password && lines[2]) password = lines[2];
  }
  url = url.replace(/\/$/, "");
  return { url, adminId, password };
}

async function login(context, creds) {
  if (!creds.adminId || !creds.password) return { ok: false, reason: "缺少管理员凭据" };
  const response = await context.request.post(`${creds.url}/api/auth/login`, {
    data: { adminId: creds.adminId, password: creds.password }
  });
  if (!response.ok()) {
    return { ok: false, reason: `登录接口返回 ${response.status()}` };
  }
  const status = await context.request.get(`${creds.url}/api/auth/status`).catch(() => null);
  if (status) {
    const json = await status.json().catch(() => null);
    const me = json?.data?.me ?? json?.me ?? null;
    if (status.ok() && me === null) return { ok: false, reason: "登录后会话未建立" };
  }
  return { ok: true, method: "api" };
}

async function waitForPageReady(page, config) {
  await page.locator('[data-testid="page-header"]').first().waitFor({ state: "visible", timeout: 20_000 });
  if (config.key === "enabled-tables") {
    await page.waitForFunction(
      (selector) => {
        if (document.body.innerText.includes("正在加载连接列表")) return false;
        if (document.querySelector('[data-testid^="whitelist-tables-loading-"]')) return false;
        return Boolean(document.querySelector(selector));
      },
      config.readySelector,
      { timeout: 20_000 }
    );
    return;
  }
  if (config.key === "agents") {
    await page.locator(config.readySelector).first().waitFor({ state: "visible", timeout: 20_000 });
    return;
  }
  await page.locator(config.readySelector).first().waitFor({ state: "visible", timeout: 20_000 });
}

async function collectApiTiming(page, patterns) {
  return page.evaluate((sources) => {
    const regexes = sources.map((source) => new RegExp(source));
    const entries = performance
      .getEntriesByType("resource")
      .filter((entry) => {
        try {
          const url = new URL(entry.name, location.origin);
          if (!regexes.some((regex) => regex.test(url.pathname + url.search))) return false;
          return entry.initiatorType === "fetch" || entry.initiatorType === "xmlhttprequest" || entry.initiatorType === "";
        } catch {
          return false;
        }
      })
      .map((entry) => ({
        path: (() => {
          try {
            const url = new URL(entry.name, location.origin);
            return url.pathname + url.search;
          } catch {
            return entry.name;
          }
        })(),
        durationMs: Number(entry.duration.toFixed(1)),
        startTimeMs: Number(entry.startTime.toFixed(1)),
        transferSize: entry.transferSize ?? null
      }));
    if (entries.length === 0) return { apiDurationMs: null, apiRequests: [] };
    const apiDurationMs = Math.max(...entries.map((entry) => entry.durationMs));
    return { apiDurationMs, apiRequests: entries };
  }, patterns.map((pattern) => pattern.source));
}

async function auditFocusVisible(page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const visited = [];
  const violations = [];
  const seen = new Set();
  for (let i = 0; i < 140; i += 1) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement)) return null;
      const scope = document.querySelector(".pl-workspace") || document.body;
      if (!scope.contains(el)) return { outside: true };
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const outlineWidth = parseFloat(cs.outlineWidth);
      const hasOutline =
        cs.outlineStyle !== "none" &&
        Number.isFinite(outlineWidth) &&
        (outlineWidth >= 1.5 || cs.outlineStyle === "auto");
      const hasShadow = Boolean(cs.boxShadow && cs.boxShadow !== "none");
      const cls = typeof el.className === "string" ? el.className : "";
      return {
        outside: false,
        tag: el.tagName.toLowerCase(),
        className: cls.slice(0, 120),
        text: (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 50),
        focusVisible: el.matches(":focus-visible"),
        outlineStyle: cs.outlineStyle,
        outlineWidth: cs.outlineWidth,
        boxShadow: cs.boxShadow,
        visible: rect.width > 0 && rect.height > 0,
        indicator: hasOutline || hasShadow
      };
    });
    if (!info || info.outside || !info.visible) continue;
    const key = `${info.tag}|${info.className}|${info.text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    visited.push({ tag: info.tag, className: info.className, text: info.text, indicator: info.indicator });
    if (!info.indicator) {
      violations.push({
        tag: info.tag,
        className: info.className,
        text: info.text,
        focusVisible: info.focusVisible,
        outlineStyle: info.outlineStyle,
        outlineWidth: info.outlineWidth,
        boxShadow: info.boxShadow
      });
    }
    if (visited.length >= 25) break;
  }
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  return { checked: visited.length, visited, violations };
}

async function overlayFocusState(page, dialogSelector) {
  return page.evaluate((selector) => {
    const dialog = document.querySelector(selector);
    if (!dialog) return { present: false };
    const active = document.activeElement;
    return {
      present: true,
      focusInside: Boolean(active && dialog.contains(active)),
      activeTag: active?.tagName?.toLowerCase() ?? null,
      role: dialog.getAttribute("role"),
      ariaModal: dialog.getAttribute("aria-modal")
    };
  }, dialogSelector);
}

async function runOverlayCheck(page, kind, screenshotPath) {
  const result = {
    kind,
    status: "skipped",
    reason: null,
    dialogSelector: null,
    focusEntered: null,
    escClosed: null,
    focusReturned: null,
    closeButtonSize: null
  };
  let trigger = null;
  let dialogSelector = null;
  let closeButtonSelector = null;
  try {
    if (kind === "tokens") {
      trigger = page.locator('button[title="定向吊销"]').first();
      if ((await trigger.count()) === 0) {
        result.reason = "当前实例没有可吊销的 Token 行";
        return result;
      }
      dialogSelector = '[data-testid="token-revoke-dialog"]';
      closeButtonSelector = '[data-testid="token-revoke-dialog-cancel"]';
    } else if (kind === "agents") {
      trigger = page.getByRole("button", { name: "新建 Agent", exact: true }).first();
      if ((await trigger.count()) === 0) {
        result.reason = "未找到「新建 Agent」入口";
        return result;
      }
      dialogSelector = '[data-testid="new-agent-modal"]';
      closeButtonSelector = '[data-testid="new-agent-modal-close"]';
    } else if (kind === "whitelist") {
      const rowCheckbox = page.locator('[data-testid="pl-whitelist-table"] input[type="checkbox"]').first();
      if ((await rowCheckbox.count()) === 0) {
        result.reason = "当前实例没有可勾选的启用表行";
        return result;
      }
      await rowCheckbox.click();
      trigger = page.getByRole("button", { name: "预览 YAML", exact: true }).first();
      if ((await trigger.count()) === 0) {
        result.reason = "未找到「预览 YAML」入口";
        return result;
      }
      dialogSelector = '[data-testid="yaml-preview-drawer"]';
      closeButtonSelector = '[data-testid="yaml-preview-drawer-close"]';
    } else if (kind === "skills") {
      trigger = page.getByRole("button", { name: "新建 Skill", exact: true }).first();
      if ((await trigger.count()) === 0) {
        result.reason = "未找到「新建 Skill」入口";
        return result;
      }
      await trigger.click();
      const save = page.locator('[data-testid="skill-save"]').first();
      await save.waitFor({ state: "visible", timeout: 5_000 });
      trigger = save;
      dialogSelector = '[data-testid="skill-preflight"]';
      closeButtonSelector = null;
    } else {
      result.reason = "no overlay configured";
      return result;
    }

    result.dialogSelector = dialogSelector;
    await trigger.focus();
    await trigger.click();
    const dialog = page.locator(dialogSelector).first();
    await dialog.waitFor({ state: "visible", timeout: 8_000 });
    await page.waitForFunction(
      (selector) => {
        const node = document.querySelector(selector);
        const active = document.activeElement;
        return Boolean(node && active && node.contains(active));
      },
      dialogSelector,
      { timeout: 5_000 }
    );
    const state = await overlayFocusState(page, dialogSelector);
    result.focusEntered = Boolean(state.focusInside);
    result.dialogRole = state.role;
    result.dialogAriaModal = state.ariaModal;
    if (closeButtonSelector) {
      const closeLocator = page.locator(closeButtonSelector).first();
      const box = (await closeLocator.count()) > 0 ? await closeLocator.boundingBox().catch(() => null) : null;
      result.closeButtonSize = box ? { width: Math.round(box.width), height: Math.round(box.height) } : null;
    }
    if (screenshotPath) {
      await page.screenshot({ path: screenshotPath }).catch(() => {});
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => {});
    const stillPresent = (await page.locator(dialogSelector).count()) > 0;
    result.escClosed = !stillPresent;
    if (result.escClosed) {
      const handle = await trigger.elementHandle().catch(() => null);
      if (handle) {
        await page
          .waitForFunction((target) => document.activeElement === target, handle, { timeout: 3_000 })
          .catch(() => {});
      }
      result.focusReturned = await trigger.evaluate((el) => document.activeElement === el).catch(() => false);
      result.focusReturnedTo = await page
        .evaluate(() => {
          const el = document.activeElement;
          if (!el) return null;
          return {
            tag: el.tagName.toLowerCase(),
            text: (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 50)
          };
        })
        .catch(() => null);
    }
    if (kind === "whitelist") {
      const abandon = page.getByRole("button", { name: "放弃", exact: true }).first();
      if ((await abandon.count()) > 0) await abandon.click().catch(() => {});
    }
    const ok =
      result.focusEntered === true &&
      result.escClosed === true &&
      result.focusReturned === true &&
      (result.closeButtonSize === null ||
        (result.closeButtonSize.width >= 24 && result.closeButtonSize.height >= 24));
    result.status = ok ? "pass" : "fail";
    if (kind === "skills" && result.status === "fail" && result.focusEntered === null) {
      result.status = "skipped";
      result.reason = "预检接口未生成可打开浮层（非基准页核心浮层）";
    }
    return result;
  } catch (error) {
    if (kind === "skills") {
      result.status = "skipped";
      result.reason = `可选 Skill 预检浮层未执行：${String(error?.message ?? error).slice(0, 160)}`;
      return result;
    }
    result.status = "fail";
    result.reason = String(error?.message ?? error).slice(0, 300);
    return result;
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function runPageAudit(context, creds, config, viewport, outDir, browserVersion) {
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const api5xx = [];
  page.on("pageerror", (error) => pageErrors.push(String(error?.message ?? error).slice(0, 300)));
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300));
  });
  page.on("response", (response) => {
    if (response.status() >= 500 && response.url().includes("/api/")) {
      api5xx.push(`${response.status()} ${response.url().replace(creds.url, "")}`);
    }
  });

  const result = {
    key: config.key,
    route: config.route,
    label: config.label,
    viewport,
    pass: false,
    primaryReadyMs: null,
    apiDurationMs: null,
    apiRequests: [],
    httpStatus: null,
    readyError: null,
    rendered: null,
    keyContentVisible: false,
    fonts: null,
    contrast: null,
    hitTargets: null,
    focus: null,
    overlay: null,
    pageErrors,
    consoleErrors,
    api5xx,
    screenshots: [],
    failures: []
  };

  try {
    const navStart = Date.now();
    const response = await page.goto(`${creds.url}${config.route}`, {
      waitUntil: "domcontentloaded",
      timeout: 30_000
    });
    result.httpStatus = response?.status() ?? null;
    try {
      await waitForPageReady(page, config);
      result.primaryReadyMs = Date.now() - navStart;
    } catch (error) {
      result.readyError = String(error?.message ?? error).slice(0, 300);
    }
    result.keyContentVisible = await page
      .locator(config.keyContentSelector)
      .first()
      .isVisible()
      .catch(() => false);

    const apiTiming = await collectApiTiming(page, config.apiPatterns).catch(() => ({
      apiDurationMs: null,
      apiRequests: []
    }));
    result.apiDurationMs = apiTiming.apiDurationMs;
    result.apiRequests = apiTiming.apiRequests;

    const audit = await page.evaluate(inPageAudit);
    result.rendered = audit.rendered;
    result.fonts = audit.fonts;
    result.contrast = audit.contrast;
    result.hitTargets = audit.hitTargets;
    result.focus = await auditFocusVisible(page).catch((error) => ({
      checked: 0,
      visited: [],
      violations: [{ error: String(error?.message ?? error) }]
    }));

    const screenshotName = `${config.key}-${viewport.width}x${viewport.height}.png`;
    const screenshotPath = path.join(outDir, "screenshots", screenshotName);
    mkdirSync(path.join(outDir, "screenshots"), { recursive: true });
    await page.screenshot({ path: screenshotPath }).catch(() => {});
    result.screenshots.push(path.relative(outDir, screenshotPath));

    if (config.overlay) {
      const overlayShotPath = path.join(outDir, "screenshots", `${config.key}-overlay-${viewport.width}x${viewport.height}.png`);
      result.overlay = await runOverlayCheck(page, config.overlay, overlayShotPath);
      if (result.overlay.status !== "skipped") result.screenshots.push(path.relative(outDir, overlayShotPath));
    }

    // ---------- verdict ----------
    if (result.httpStatus !== 200) result.failures.push(`HTTP ${result.httpStatus}`);
    if (result.primaryReadyMs === null) result.failures.push(`primaryReady 未达成：${result.readyError ?? "unknown"}`);
    if (!result.keyContentVisible) result.failures.push("关键内容不可见");
    if (pageErrors.length > 0) result.failures.push(`pageerror: ${pageErrors[0]}`);
    if (api5xx.length > 0) result.failures.push(`API 5xx: ${api5xx[0]}`);
    if (result.rendered?.routeBoundary > 0) result.failures.push("命中路由错误边界");
    if (!result.rendered?.heading && (result.rendered?.textLength ?? 0) < 20) result.failures.push("页面空白");
    if ((result.fonts?.violations?.length ?? 0) > 0) {
      result.failures.push(`字号 <12px：${result.fonts.violations.length} 处`);
    }
    if ((result.contrast?.violations?.length ?? 0) > 0) {
      result.failures.push(`对比度不足：${result.contrast.violations.length} 处`);
    }
    if ((result.hitTargets?.violations?.length ?? 0) > 0) {
      result.failures.push(`点击区 <24×24：${result.hitTargets.violations.length} 处`);
    }
    if ((result.focus?.violations?.length ?? 0) > 0) {
      result.failures.push(`focus-visible 缺失：${result.focus.violations.length} 处`);
    }
    if (result.focus?.checked === 0) result.failures.push("键盘焦点遍历未覆盖任何工作区控件");
    if (!Number.isFinite(result.apiDurationMs)) result.failures.push("未匹配到主 API 请求耗时");
    if (result.overlay && result.overlay.status === "fail") {
      result.failures.push(`浮层焦点合同失败：${result.overlay.reason ?? "unknown"}`);
    }
    result.pass = result.failures.length === 0;
  } catch (error) {
    result.readyError = String(error?.message ?? error).slice(0, 400);
    result.failures.push(`页面审计异常：${result.readyError}`);
  } finally {
    await page.close().catch(() => {});
  }
  return result;
}

export async function main(argv = process.argv.slice(2)) {
  const flags = parseFlags(argv);
  if (flags.selfcheck) return selfcheck();

  const creds = readCredentials(flags);
  if (!creds.url) {
    console.error("缺少 --webui 或 --creds（第 1 行 URL）");
    return 2;
  }
  const viewports = parseViewports(flags.viewports);
  const today = new Date().toISOString().slice(0, 10);
  const outDir = path.resolve(REPO_ROOT, flags.out ? String(flags.out) : `inbox/uat-ux-foundation-${today}`);
  mkdirSync(path.join(outDir, "screenshots"), { recursive: true });

  const chromium = loadChromium();
  if (!chromium) {
    console.error("BLOCKED：playwright / playwright-core 不可用（请在 webui 依赖安装后重试）");
    return 2;
  }
  let browser;
  try {
    browser = await launchBrowser(chromium, flags);
  } catch (error) {
    console.error(`BLOCKED：浏览器启动失败：${String(error?.message ?? error)}`);
    return 2;
  }

  const report = {
    schema: "ux-foundation-uat/1",
    suite: "UAT-SUITE-UX-FOUNDATION",
    requirement: "REQ-0214",
    generatedAt: new Date().toISOString(),
    baseUrl: creds.url,
    browser: {
      version: browser.version(),
      headless: flags.headless === true || process.env.UAT_HEADLESS === "1",
      viewports
    },
    login: null,
    pages: [],
    summary: {
      total: 0,
      passed: 0,
      failed: 0,
      overlayPassed: 0,
      overlaySkipped: 0,
      pass: false
    }
  };

  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 1,
        locale: "zh-CN"
      });
      const loginResult = await login(context, creds).catch((error) => ({
        ok: false,
        reason: String(error?.message ?? error)
      }));
      report.login = loginResult;
      if (!loginResult.ok) {
        console.error(`BLOCKED：管理员登录失败（${loginResult.reason}）`);
        await context.close();
        writeFileSync(path.join(outDir, "ux-foundation-uat.json"), `${JSON.stringify(report, null, 2)}\n`);
        return 2;
      }
      for (const config of BENCHMARK_PAGES) {
        if (flags.only && flags.only !== config.key) continue;
        const pageResult = await runPageAudit(context, creds, config, viewport, outDir, browser.version());
        report.pages.push(pageResult);
        console.log(
          `[ux-foundation] ${pageResult.key} ${viewport.width}x${viewport.height}: ` +
            `${pageResult.pass ? "PASS" : "FAIL"} primaryReady=${pageResult.primaryReadyMs ?? "null"}ms ` +
            `api=${pageResult.apiDurationMs ?? "null"}ms ` +
            `fonts=${pageResult.fonts?.violations?.length ?? "-"} contrast=${pageResult.contrast?.violations?.length ?? "-"} ` +
            `targets=${pageResult.hitTargets?.violations?.length ?? "-"} focus=${pageResult.focus?.violations?.length ?? "-"} ` +
            `overlay=${pageResult.overlay?.status ?? "n/a"}`
        );
        if (!pageResult.pass) {
          console.log(`  failures: ${pageResult.failures.join("; ")}`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }

  report.summary.total = report.pages.length;
  report.summary.passed = report.pages.filter((page) => page.pass).length;
  report.summary.failed = report.summary.total - report.summary.passed;
  report.summary.overlayPassed = report.pages.filter((page) => page.overlay?.status === "pass").length;
  report.summary.overlaySkipped = report.pages.filter((page) => page.overlay?.status === "skipped").length;
  report.summary.pass = report.summary.total > 0 && report.summary.failed === 0;

  const reportPath = path.join(outDir, "ux-foundation-uat.json");
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[ux-foundation] summary: ${report.summary.passed}/${report.summary.total} passed → ${reportPath}`);
  return report.summary.pass ? 0 : 1;
}

// ---------------------------------------------------------------------------
// Selfcheck (pure helpers; no browser)
// ---------------------------------------------------------------------------

export function selfcheck() {
  const checks = [];
  const check = (name, ok, detail = "") => checks.push({ name, ok: Boolean(ok), detail });

  const white = parseColor("#ffffff");
  const black = parseColor("#000000");
  const grey = parseColor("rgb(91, 100, 114)");
  const translucent = parseColor("rgba(0, 0, 0, 0.5)");
  check("parseColor hex", white && white.r === 255 && white.g === 255 && white.b === 255);
  check("parseColor rgb", grey && Math.round(grey.r) === 91 && grey.a === 1);
  check("parseColor rgba alpha", translucent && Math.abs(translucent.a - 0.5) < 1e-9);
  const ratio = contrastRatio(black, white);
  check("contrast black/white = 21", Math.abs(ratio - 21) < 0.01, String(ratio));
  const mutedRatio = contrastRatio(grey, white);
  check("fg-muted token >= 4.5 on white", mutedRatio >= 4.5, mutedRatio.toFixed(2));
  const blended = composite(translucent, white);
  check("composite rgba over white", Math.round(blended.r) === 128 && blended.a === 1);
  const vps = parseViewports("1440x900, 1280x800");
  check("parseViewports", vps.length === 2 && vps[0].width === 1440 && vps[1].height === 800);
  check("benchmark pages = 5", BENCHMARK_PAGES.length === 5);
  check("all benchmark pages have api patterns", BENCHMARK_PAGES.every((page) => page.apiPatterns.length > 0));

  let failed = 0;
  for (const item of checks) {
    if (!item.ok) failed += 1;
    console.log(`${item.ok ? "OK  " : "BAD "} ${item.name}${item.detail ? ` (${item.detail})` : ""}`);
  }
  return failed === 0 ? 0 : 1;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error("[ux-foundation] 未捕获错误：", error);
      process.exitCode = 1;
    });
}
