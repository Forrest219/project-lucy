#!/usr/bin/env node
/** Validate UAT index claims against registered faces and recorded runs. */
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_UAT_DIR = path.join(REPO_ROOT, "docs/qa/uat");

export const FACE_VOCAB = new Set(["webui", "mcp", "api"]);

const VERDICT = /^(PASS WITH FINDINGS|PASS WITH GAPS?|PASS|NOT PASS|FAIL|BLOCKED|SEED_ONLY|NOT RUN|SKIPPED)(?=$|[（(：:。；;])/;
const PASS_LIKE = new Set(["PASS", "PASS WITH GAP"]);
const RUN_PATH = /^suites\/([a-z0-9-]+)\/runs\/(?:[a-zA-Z0-9._-]+\/)*[a-zA-Z0-9._-]+\.md$/;

export function markdownCells(line) {
  return line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
}

export function markdownLinks(cell) {
  return [...cell.matchAll(/(?<!!)\[([^\]]+)\]\(([^\s)]+)\)/g)].map(([, label, target]) => ({
    label,
    target: target.split("#")[0],
  }));
}

export function markdownLines(text) {
  const lines = [];
  let fenced = null;
  for (const line of text.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split("\n")) {
    const fence = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!fenced && fence) {
      fenced = fence[1];
    } else if (fenced && fence?.[1].startsWith(fenced) && !fence[2].trim()) {
      fenced = null;
    } else if (!fenced) {
      lines.push(line);
    }
  }
  return lines;
}

export function classifyVerdict(rawCell) {
  const declaration = rawCell.match(/^\*\*([^*]+)\*\*/);
  const verdict = declaration?.[1].trim().match(VERDICT)?.[1];
  return verdict === "PASS WITH GAPS" ? "PASS WITH GAP" : verdict ?? null;
}

export function parseIndexRows(indexText) {
  const rows = [];
  for (const line of markdownLines(indexText)) {
    if (!/^ {0,3}\|/.test(line)) continue;
    const cells = markdownCells(line);
    const [id, ledger = "", suite = "", , runs = "", result = ""] = cells;
    const suiteId = id.replace(/^`(.+)`$/, "$1").match(/^(UAT-SUITE-[A-Z0-9-]+)$/)?.[1];
    if (!suiteId) continue;
    const suiteLinks = markdownLinks(suite).filter(({ target }) => /^suites\/[^/]+\/suite\.md$/.test(target));
    rows.push({
      suiteId,
      ledger,
      dir: suiteLinks[0]?.target.match(/^suites\/([a-z0-9-]+)\/suite\.md$/)?.[1] ?? null,
      suiteLinks: suiteLinks.length,
      runLinks: markdownLinks(runs).map(({ target }) => target).filter((target) => /(?:^|\/)runs\//.test(target)),
      verdict: classifyVerdict(result),
      columns: cells.length,
    });
  }
  return rows;
}

export function isDocument(root, rel) {
  try {
    const full = path.resolve(root, rel);
    return realpathSync(full) === path.join(realpathSync(root), rel) && statSync(full).isFile();
  } catch {
    return false;
  }
}

export function suiteRunPath(dir, link) {
  const target = link.startsWith("runs/") ? `suites/${dir}/${link}` : link;
  if (RUN_PATH.exec(target)?.[1] !== dir || target.split("/").some((part) => part === "." || part === "..")) return null;
  return target;
}

export function isRunReport(rel) {
  return !/(?:^|\/)readme\.md$/i.test(rel);
}

function measured(value) {
  const duration = /^([0-9]+(?:\.[0-9]+)?)(?:[–-]([0-9]+(?:\.[0-9]+)?))?\s*(?:ms|s)$/;
  const match = duration.exec(value ?? "");
  return match && Number(match[1]) > 0 && (!match[2] || Number(match[2]) >= Number(match[1]));
}

function hasLocalMcpTiming(report) {
  return markdownLines(report).some((line) => {
    if (!line.startsWith("|")) return false;
    const [label, scenario, control, candidate] = markdownCells(line);
    return label === "MCP 计时" && /[\p{L}\p{N}]/u.test(scenario ?? "")
      && measured(control) && measured(candidate);
  });
}

function hasBrowserEvidence(report) {
  const lines = markdownLines(report);
  for (let i = 2; i < lines.length; i++) {
    if (!lines[i].startsWith("|")) continue;
    const [label, mode, browser, api, ...extra] = markdownCells(lines[i]);
    if (label !== "WebUI 证据" || mode !== "前台" || extra.length
        || !measured(browser) || !(measured(api) || api === "未发请求")) continue;
    const heading = markdownCells(lines[i - 2]);
    const separator = markdownCells(lines[i - 1]);
    if (heading.join("|") === "证据项|模式|浏览器耗时|API 耗时"
        && separator.length === 4 && separator.every((cell) => /^:?-{3,}:?$/.test(cell))) return true;
  }
  return false;
}

function hasMipReference(uatDir, dir, runs) {
  const sources = [`suites/${dir}/suite.md`, ...runs];
  return sources.some((rel) => isDocument(uatDir, rel) && markdownLines(readFileSync(path.join(uatDir, rel), "utf8")).flatMap(markdownLinks)
    .some(({ label, target }) => {
      const resolved = path.posix.join(path.posix.dirname(rel), target);
      return /\bUAT-MIP\b/.test(label)
        && /^suites\/mcp-inquiry-performance\/(?:suite\.md|cases\.md|runs\/.+\.md)$/.test(resolved)
        && isDocument(uatDir, resolved);
    }));
}

export function evaluateSuiteRows({ rows, registry, uatDir }) {
  const violations = [];
  const warnings = [];
  const seen = new Set();
  const add = (list, rule, suiteId, message) => list.push({ rule, suiteId, message });
  for (const row of rows) {
    const { suiteId, dir, verdict, runLinks } = row;
    const entry = registry[suiteId];
    const passLike = PASS_LIKE.has(verdict);
    if (!dir) {
      if (passLike || verdict === "PASS WITH FINDINGS") {
        add(violations, "aux-row-no-pass", suiteId, "无 suite.md 路径的行不得主张通过");
      }
      continue;
    }

    if (seen.has(suiteId)) add(violations, "duplicate-suite-row", suiteId, "INDEX 重复登记套件");
    seen.add(suiteId);
    if (!entry) {
      add(violations, "missing-faces-declaration", suiteId, `未在 suite-faces.json 登记验收面（dir=${dir}）`);
      continue;
    }

    if (!["strict", "legacy"].includes(entry.tier)) {
      add(violations, "invalid-tier", suiteId, "验收面登记须标记 strict 或 legacy");
    }
    const findings = entry.tier === "legacy" ? warnings : violations;
    const emit = (rule, message) => add(findings, rule, suiteId, message);
    if (!Array.isArray(entry.faces) || entry.faces.length === 0 || entry.faces.some((face) => !FACE_VOCAB.has(face))) {
      add(violations, "invalid-faces", suiteId, `验收面声明非法：${JSON.stringify(entry.faces)}（词表 webui/mcp/api）`);
      continue;
    }
    if (entry.dir !== dir || row.suiteLinks !== 1) {
      emit("suite-directory-mismatch", `INDEX 套件目录 ${dir} 与 registry 的 ${entry.dir} 须唯一对应`);
    }
    if (!isDocument(uatDir, `suites/${dir}/suite.md`)) {
      emit("suite-file-missing", `套件文件不可读：suites/${dir}/suite.md`);
    }
    if (row.columns !== 6 || verdict === null) {
      emit("unparseable-verdict", "套件主行须有六列，结果列以粗体总判定开头");
    }

    const reports = [];
    for (const link of runLinks) {
      const rel = suiteRunPath(dir, link);
      if (!rel) {
        emit("run-suite-mismatch", `跑次须在本套件 runs/ 下：${link}`);
      } else if (!isDocument(uatDir, rel)) {
        emit("run-file-missing", `跑次文件不存在或不是普通文档：${rel}`);
      } else if (isRunReport(rel)) {
        reports.push(rel);
      }
    }
    const requiresRun = passLike || ["PASS WITH FINDINGS", "FAIL", "NOT PASS"].includes(verdict);
    if (requiresRun && !runLinks.some((link) => isRunReport(link))) {
      emit("verdict-requires-run-link", "该判定须有本套件 runs/ 下的报告链接");
    }
    if (!passLike) continue;
    if (entry.faces.includes("webui") && reports.length > 0
        && !reports.some((rel) => hasBrowserEvidence(readFileSync(path.join(uatDir, rel), "utf8")))) {
      emit("webui-pass-requires-browser-evidence", "通过判定须引用含前台、浏览器计时和独立 API 计时的本套件跑次");
    }
    if (entry.faces.includes("mcp")) {
      const mip = entry.mip;
      if (!mip || !["local", "linked", "exempt"].includes(mip.status)) {
        emit("mcp-pass-requires-mip-linkage", "验收面含 mcp 且通过，须登记 mip local／linked／exempt");
      } else if (mip.status !== "linked" && !(typeof mip.reason === "string" && mip.reason.trim().length >= 4)) {
        emit(`mip-${mip.status}-requires-reason`, `mip ${mip.status} 须写明分级理由`);
      } else if (mip.status === "local" && !reports.some((rel) =>
        hasLocalMcpTiming(readFileSync(path.join(uatDir, rel), "utf8")))) {
        emit("mip-local-requires-timing", "本套件跑次须列出 MCP 计时、场景、对照耗时与候选耗时");
      } else if (mip.status === "linked" && !hasMipReference(uatDir, dir, reports)) {
        emit("mip-linked-requires-reference", "mip linked 须从套件或跑次链接到实际 UAT-MIP 文档");
      }
    }
  }
  for (const suiteId of Object.keys(registry)) {
    if (!seen.has(suiteId)) add(violations, "orphan-registry-entry", suiteId, "suite-faces.json 条目在 INDEX 中无对应套件主行");
  }
  return { violations, warnings };
}

function loadRegistry(registryPath) {
  if (!existsSync(registryPath)) {
    console.error(`[uat-verdict] registry 不存在：${registryPath}`);
    process.exit(2);
  }
  try {
    const parsed = JSON.parse(readFileSync(registryPath, "utf8"));
    if (!parsed || typeof parsed.suites !== "object" || parsed.suites === null) {
      console.error("[uat-verdict] registry 缺少 suites 对象");
      process.exit(2);
    }
    return parsed.suites;
  } catch (err) {
    console.error(`[uat-verdict] registry 解析失败：${err.message}`);
    process.exit(2);
  }
}

function main() {
  const argv = process.argv.slice(2);
  let uatDir = DEFAULT_UAT_DIR;
  const idx = argv.indexOf("--uat-dir");
  if (idx !== -1) {
    uatDir = path.resolve(argv[idx + 1]);
  }

  const indexPath = path.join(uatDir, "INDEX.md");
  const registryPath = path.join(uatDir, "suite-faces.json");
  if (!existsSync(indexPath)) {
    console.error(`[uat-verdict] INDEX 不存在：${indexPath}`);
    process.exit(2);
  }
  const rows = parseIndexRows(readFileSync(indexPath, "utf8"));
  const registry = loadRegistry(registryPath);
  const { violations, warnings } = evaluateSuiteRows({ rows, registry, uatDir });

  for (const w of warnings) {
    console.log(`[uat-verdict][WARN:${w.rule}] ${w.suiteId} — ${w.message}`);
  }
  for (const v of violations) {
    console.error(`[uat-verdict][FAIL:${v.rule}] ${v.suiteId} — ${v.message}`);
  }

  const summary = `套件行 ${rows.length}；strict 违规 ${violations.length}；legacy 告警 ${warnings.length}`;
  if (violations.length > 0) {
    console.error(`[uat-verdict] ${summary} — 未通过`);
    process.exit(1);
  }
  console.log(`[uat-verdict] ${summary} — 通过`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
