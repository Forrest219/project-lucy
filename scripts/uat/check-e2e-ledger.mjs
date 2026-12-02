#!/usr/bin/env node
/** Join the registered demand, development and UAT records in the e2e ledger. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inventoryPrimarySpecRels, inventoryTableRows } from "../lint-spec-docs.mjs";
import {
  classifyVerdict, isDocument, isRunReport, markdownCells, markdownLines, markdownLinks, parseIndexRows, suiteRunPath,
} from "../lint/uat-verdict-gate.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LEDGER = "docs/governance/e2e-ledger.md";
const UAT = "docs/qa/uat";
const REQUIREMENT = /^REQ-(?:030-)?\d{3,4}$/;
const SUITE = /^docs\/qa\/uat\/suites\/([a-z0-9-]+)\/suite\.md$/;
const HEADER = ["清单 ID", "REQ", "开发台 Spec", "测试台 Suite", "最近 UAT", "备注"];

function ids(cell) {
  return new Set(cell.match(/(?<![\w-])(?:REQ-(?:030-)?\d{3,4}|P[012]-[A-Z0-9]+)(?![\w-])/g) ?? []);
}

function ledgerLinks(cell) {
  return markdownLinks(cell).filter(({ target }) => !/^(?:[a-z]+:|\/|#)/i.test(target))
    .map(({ label, target }) => ({ label: label.replace(/`/g, ""), rel: path.posix.join("docs/governance", target) }));
}

function developmentSpecs(cell) {
  const legacySpecs = ledgerLinks(cell).map(({ rel }) => rel).filter((rel) => /^webui\/docs\/[^/]+-spec\.md$/.test(rel));
  return [...inventoryPrimarySpecRels(cell), ...legacySpecs];
}

function parseLedger(text) {
  const lines = markdownLines(text);
  const start = lines.findIndex((line) => /^## 2\. 勾连表/.test(line));
  const end = lines.findIndex((line, i) => i > start && line.startsWith("## "));
  const section = start < 0 ? [] : lines.slice(start + 1, end < 0 ? undefined : end);
  const headerAt = section.findIndex((line) => markdownCells(line).join("|") === HEADER.join("|"));
  const separator = markdownCells(section[headerAt + 1] ?? "");
  if (headerAt < 0 || separator.length !== HEADER.length || separator.some((cell) => !/^:?-{3,}:?$/.test(cell))) {
    throw new Error("勾连表缺少 §2 六列主表");
  }
  const rows = [];
  for (const line of section.slice(headerAt + 2)) {
    if (!line.startsWith("|")) break;
    const cells = markdownCells(line);
    const [alias, id, development, suite, recent] = cells;
    if (cells.length !== HEADER.length || !REQUIREMENT.test(id)) {
      throw new Error(`勾连表主行格式错误：${cells.join(" | ")}`);
    }
    rows.push({ alias, id, development, suite, recent });
  }
  if (rows.length === 0) throw new Error("勾连表主表为空");
  return rows;
}

export function checkLedger({ ledgerText, inventories, indexText, registry, exists }) {
  const rows = parseLedger(ledgerText);
  const issues = [];
  const demand = new Map();
  const suites = new Map();
  const joins = new Map();
  for (const inventory of inventories) {
    const { rows: entries, headerError } = inventoryTableRows(inventory);
    if (headerError || entries.length === 0) throw new Error(headerError ?? "需求台表为空");
    for (const entry of entries) {
      if (demand.has(entry.id)) issues.push(`${entry.id} 在需求台重复登记`);
      demand.set(entry.id, entry);
    }
  }
  for (const row of parseIndexRows(indexText)) {
    if (!row.dir) continue;
    if (suites.has(row.suiteId)) issues.push(`${row.suiteId} 在 INDEX 重复登记`);
    suites.set(row.suiteId, { ...row, owners: ids(row.ledger) });
  }

  for (const { alias, id, development, suite, recent } of rows) {
    const fail = (message) => issues.push(`${id} ${message}`);
    const entry = demand.get(id);
    if (!entry) fail("需求台缺少同一稳定 ID");
    if (joins.has(id)) fail("勾连表重复登记");
    if (entry && alias !== id && !ids(entry.aliases).has(alias)) fail(`需求台别名不匹配：${alias}`);

    const devLinks = ledgerLinks(development);
    const devSpecs = developmentSpecs(development);
    const primarySpecs = developmentSpecs(entry?.links ?? "");
    for (const { rel } of devLinks.filter(({ rel }) => /^(?:docs\/(?:specs|plans)\/|webui\/docs\/).*\.md$/.test(rel))) {
      if (!exists(rel)) fail(`开发台链接不存在：${rel}`);
    }
    if (primarySpecs.length && !primarySpecs.some((rel) => devSpecs.includes(rel))) {
      fail("开发台未链接需求台登记的主 Spec");
    }

    const suiteLinks = ledgerLinks(suite);
    const dependencies = suite.startsWith("无独立 Suite");
    const suiteIds = new Set();
    const dirs = new Set();
    for (const { label, rel } of suiteLinks.filter(({ rel }) => SUITE.test(rel))) {
      const dir = rel.match(SUITE)[1];
      const indexed = suites.get(label);
      if (!exists(rel)) fail(`套件文档不存在：${rel}`);
      if (!indexed || indexed.dir !== dir) {
        fail(`套件名称与 INDEX 路径不对应：${label} → ${dir}`);
        continue;
      }
      const containsStableId = [...indexed.owners].some((owner) => REQUIREMENT.test(owner));
      if (!indexed.owners.has(id) && (containsStableId || !indexed.owners.has(alias))) {
        fail(`INDEX 的 ${label} 主行未勾连此需求／别名`);
      }
      suiteIds.add(label);
      if (!dependencies) dirs.add(dir);
    }
    if (!suiteIds.size && !dependencies && !/^\**`?(?:not_registered|n\/a)(?=$|[`* （(])/.test(suite)) {
      fail("未登记可解析的套件链接或适用状态");
    }
    joins.set(id, suiteIds);

    // Some historical rows put the report beside the suite title. Validate both cells.
    const references = [...new Set([...suiteLinks, ...ledgerLinks(recent)].map(({ rel }) => rel))];
    let hasEvidence = false;
    for (const rel of references.filter((rel) => rel.startsWith(UAT + "/") || rel.includes("/runs/"))) {
      if (!exists(rel)) {
        fail(`测试台链接不存在：${rel}`);
        continue;
      }
      if (rel === `${UAT}/INDEX.md` && dirs.size) hasEvidence = true;
      if (rel.includes("/runs/")) {
        const uatRel = rel.slice(UAT.length + 1);
        if (!rel.startsWith(UAT + "/") || ![...dirs].some((dir) => suiteRunPath(dir, uatRel)) || !isRunReport(uatRel)) {
          fail(`跑次不属于本行套件：${rel}`);
        } else {
          hasEvidence = true;
        }
      }
    }
    const verdict = classifyVerdict(recent.startsWith("**") ? recent : `**${recent}**`);
    if (["PASS", "PASS WITH GAP", "PASS WITH FINDINGS", "FAIL", "NOT PASS"].includes(verdict) && !hasEvidence) {
      fail("最近 UAT 总判定缺少本套件报告或 INDEX 指针");
    }
  }
  for (const [suiteId, { owners }] of suites) {
    if (registry[suiteId]?.tier !== "strict") continue;
    for (const id of owners) {
      if (!/^REQ-\d{4}$/.test(id)) continue;
      if (!joins.get(id)?.has(suiteId)) issues.push(`${id} 缺少与 ${suiteId} 对应的勾连表主行`);
    }
  }
  return { issues, rowCount: rows.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
  try {
    const { issues, rowCount } = checkLedger({
      ledgerText: read(LEDGER),
      inventories: ["docs/backlog/README.md", "docs/backlog/archive.md"].map(read),
      indexText: read(`${UAT}/INDEX.md`),
      registry: JSON.parse(read(`${UAT}/suite-faces.json`)).suites,
      exists: (rel) => isDocument(ROOT, rel),
    });
    for (const issue of issues) console.error(`[e2e-ledger][FAIL] ${issue}`);
    console.log(`[e2e-ledger] 勾连行 ${rowCount}；违规 ${issues.length}`);
    process.exitCode = issues.length ? 1 : 0;
  } catch (error) {
    console.error(`[e2e-ledger] ${error.message}`);
    process.exitCode = 2;
  }
}
