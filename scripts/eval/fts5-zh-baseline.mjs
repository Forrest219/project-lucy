#!/usr/bin/env node
// REQ-0227 / LUCY-029：KTX sqlite-fts5 路中文分词与召回基线评测（纯评测脚本，不改生产检索代码、不引入 embedding）。
//
// 语料与真实 KTX 0.16.0 索引口径一致：
//   - knowledge_pages_fts(path UNINDEXED, key, summary, content, tags)：search_text = key + summary + content + tags
//   - local_sl_sources_fts(connection_id UNINDEXED, source_name UNINDEXED, search_text)：search_text 同 KTX buildSemanticLayerSourceSearchText
// 所有 FTS 表建于内存 SQLite（node:sqlite，零磁盘文件、零外部依赖），按 bm25() ASC 取 top-5。
//
// 四条对照臂：
//   1) unicode61-baseline         现状 KTX 建表（默认 unicode61）+ 现状 normalizeFtsQuery（仅 ASCII 词）
//   2) unicode61-req0227-query    现状建表 + REQ-0227 补丁查询侧汉字二元组（验证 Spec D4：FTS 路对连续中文仍 0 命中）
//   3) trigram                    FTS5 内置 trigram 分词器（tokenize='trigram'）+ 查询侧 3-gram OR
//   4) unicode61-icu-word-seg     unicode61 + 索引侧/查询侧 Intl.Segmenter(zh-CN, word) 词级切分（中文分词器方案代理，非生产实现）
//
// 用法：
//   node scripts/eval/fts5-zh-baseline.mjs [--query-file <path>] [--limit 5] [--json <out.json>] [--md <out.md>]
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import YAML from "yaml";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..");
const fixturesDir = join(repoRoot, "docs/qa/uat/suites/bilingual-retrieval-recall/fixtures");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const queryFile = resolve(String(arg("query-file", join(fixturesDir, "fts5-zh-queries.json"))));
const limit = Math.max(1, Number(arg("limit", "5")));
const outJson = arg("json", "");
const outMd = arg("md", "");

// ---- 与 KTX 0.16.0 dist 一致的查询归一化（现状，仅 ASCII） ----
function ktxNormalizeFtsQuery(query) {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/u)
    .map((term) => term.trim())
    .filter(Boolean);
  return [...new Set(terms)].map((term) => `"${term.replaceAll('"', '""')}"`).join(" OR ");
}
function ktxNormalizeTerms(query) {
  return [...new Set(query.toLowerCase().split(/[^a-z0-9_]+/u).map((t) => t.trim()).filter(Boolean))];
}

// ---- 与 scripts/runtime/patch-ktx-cjk-search-normalizer.cjs 一致的 REQ-0227 查询侧词项（仅用于对照） ----
const HAN_RUN = /\p{Script=Han}+/gu;
const HAN_STOP_CHARS = new Set(Array.from("的了是吗么呢吧啊嘛我你他她它这那哪个什怎有和与及或在把被请"));
const HAN_STOP_BIGRAMS = new Set(["多少", "如何", "为何", "一下", "可以", "能否", "需要", "应该", "请问", "帮忙"]);
const MAX_HAN_TERMS = 64;
function req0227Terms(text) {
  const lower = text.toLowerCase();
  const terms = lower.split(/[^a-z0-9_]+/u).map((term) => term.trim()).filter(Boolean);
  const han = new Set();
  for (const run of lower.match(HAN_RUN) ?? []) {
    const chars = Array.from(run);
    if (chars.length === 1) {
      if (!HAN_STOP_CHARS.has(chars[0])) han.add(chars[0]);
      continue;
    }
    for (let i = 0; i < chars.length - 1; i++) {
      const bigram = chars[i] + chars[i + 1];
      if (HAN_STOP_CHARS.has(chars[i]) || HAN_STOP_CHARS.has(chars[i + 1]) || HAN_STOP_BIGRAMS.has(bigram)) continue;
      han.add(bigram);
    }
  }
  let added = 0;
  for (const term of han) {
    if (added >= MAX_HAN_TERMS) break;
    terms.push(term);
    added += 1;
  }
  return [...new Set(terms)];
}

// ---- trigram 分词器查询词项：ASCII ≥3 字符词 + 汉字连续串滑动 3-gram（trigram 不支持 2 字匹配） ----
function trigramTerms(text) {
  const lower = text.toLowerCase();
  const terms = [];
  for (const t of lower.split(/[^a-z0-9_]+/u)) {
    if (t.trim().length >= 3) terms.push(t.trim());
  }
  for (const run of lower.match(HAN_RUN) ?? []) {
    const chars = Array.from(run);
    for (let i = 0; i < chars.length - 2; i++) terms.push(chars[i] + chars[i + 1] + chars[i + 2]);
  }
  return [...new Set(terms)];
}

// ---- 中文分词器代理：Intl.Segmenter(zh-CN, word)（Node 24 内置 ICU，无第三方依赖） ----
const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
function icuWordTokens(text) {
  const out = [];
  for (const seg of segmenter.segment(text)) {
    if (!seg.isWordLike) continue;
    const t = seg.segment.trim().toLowerCase();
    if (t) out.push(t);
  }
  return out;
}
function icuIndexText(text) {
  return icuWordTokens(text).join(" ");
}

const quoteOr = (terms) => [...new Set(terms)].map((t) => `"${String(t).replaceAll('"', '""')}"`).join(" OR ");

const ARMS = [
  {
    id: "unicode61-baseline",
    tokenize: "",
    indexText: (s) => s,
    terms: ktxNormalizeTerms,
  },
  {
    id: "unicode61-req0227-query",
    tokenize: "",
    indexText: (s) => s,
    terms: req0227Terms,
  },
  {
    id: "trigram",
    tokenize: "tokenize='trigram'",
    indexText: (s) => s,
    terms: trigramTerms,
  },
  {
    id: "unicode61-icu-word-seg",
    tokenize: "",
    indexText: icuIndexText,
    terms: icuWordTokens,
  },
];

// ---- 语料：按 KTX dist 口径构造 search_text ----
const PRIORITY = ["user", "ai", "dbt", "db"];
function resolveDescription(descriptions) {
  if (!descriptions || typeof descriptions !== "object") return null;
  for (const source of PRIORITY) if (descriptions[source]) return descriptions[source];
  return Object.values(descriptions).find(Boolean) ?? null;
}
function buildKnowledgeSearchText(key, summary, content, tags) {
  const parts = [key, summary, content];
  if (tags && tags.length > 0) parts.push(tags.join(" "));
  return parts.join("\n");
}
function buildSemanticLayerSourceSearchText(source) {
  const parts = [String(source.name).replace(/_/g, " ")];
  const sourceDesc = resolveDescription(source.descriptions);
  if (sourceDesc) parts.push(sourceDesc);
  if (source.table) parts.push(`table: ${source.table}`);
  for (const col of source.columns ?? []) {
    const colDesc = resolveDescription(col.descriptions);
    parts.push(`${col.name} (${col.type})${colDesc ? ` ${colDesc}` : ""}`);
  }
  for (const m of source.measures ?? []) {
    parts.push(`measure: ${m.name} ${m.expr}${m.description ? ` ${m.description}` : ""}`);
  }
  for (const j of source.joins ?? []) {
    parts.push(`join: ${j.to} (${j.relationship})`);
  }
  return parts.join(". ");
}
function parseWikiPage(filePath) {
  const raw = readFileSync(filePath, "utf8");
  const key = filePath.split("/").pop().replace(/\.md$/, "");
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const fm = match ? (YAML.parse(match[1]) ?? {}) : {};
  const summary = typeof fm.summary === "string" ? fm.summary : "";
  const content = (match ? match[2] : raw).trim();
  const tags = Array.isArray(fm.tags) ? fm.tags.map(String) : [];
  const path = `wiki/global/${key}.md`;
  return { path, key, summary, content, tags, searchText: buildKnowledgeSearchText(key, summary, content, tags) };
}
function walkYaml(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walkYaml(abs));
    else if (/\.ya?ml$/.test(name)) out.push(abs);
  }
  return out;
}
function loadCorpus() {
  const wikiDir = join(fixturesDir, "wiki/global");
  const pages = readdirSync(wikiDir).filter((n) => n.endsWith(".md")).sort().map((n) => parseWikiPage(join(wikiDir, n)));
  const slDir = join(fixturesDir, "semantic-layer");
  const slSources = [];
  for (const file of walkYaml(slDir)) {
    const parsed = YAML.parse(readFileSync(file, "utf8"));
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      if (!item || typeof item !== "object" || !item.name) continue;
      slSources.push({
        name: item.name,
        searchText: buildSemanticLayerSourceSearchText(item),
        origin: relative(fixturesDir, file),
      });
    }
  }
  return { pages, slSources };
}

// ---- 内存 SQLite 建表（表结构与 KTX dist 完全一致，仅 tokenizer 可配） ----
function createTables(db, arm) {
  const tok = arm.tokenize ? `, ${arm.tokenize}` : "";
  db.exec(`
    CREATE VIRTUAL TABLE wiki_${arm.id.replace(/-/g, "_")} USING fts5(
      path UNINDEXED, key, summary, content, tags${tok}
    );
    CREATE VIRTUAL TABLE sl_${arm.id.replace(/-/g, "_")} USING fts5(
      connection_id UNINDEXED, source_name UNINDEXED, search_text${tok}
    );
  `);
}
function indexCorpus(db, corpus, arm) {
  const suffix = arm.id.replace(/-/g, "_");
  const insWiki = db.prepare(
    `INSERT INTO wiki_${suffix} (path, key, summary, content, tags) VALUES (?, ?, ?, ?, ?)`,
  );
  for (const p of corpus.pages) {
    insWiki.run(p.path, p.key, arm.indexText(p.summary), arm.indexText(p.content), arm.indexText(p.tags.join(" ")));
  }
  const insSl = db.prepare(`INSERT INTO sl_${suffix} (connection_id, source_name, search_text) VALUES (?, ?, ?)`);
  for (const s of corpus.slSources) insSl.run("fx", s.name, arm.indexText(s.searchText));
}
function searchWiki(db, arm, queryText, k) {
  const terms = arm.terms(queryText);
  if (terms.length === 0) return { terms, keys: [] };
  const expr = quoteOr(terms);
  const table = `wiki_${arm.id.replace(/-/g, "_")}`;
  try {
    const rows = db
      .prepare(`SELECT key, bm25(${table}) AS rank FROM ${table} WHERE ${table} MATCH ? ORDER BY rank ASC, key ASC LIMIT ?`)
      .all(expr, k);
    return { terms, keys: rows.map((r) => r.key) };
  } catch (error) {
    return { terms, keys: [], error: String(error?.message ?? error) };
  }
}
function searchSl(db, arm, queryText, k) {
  const terms = arm.terms(queryText);
  if (terms.length === 0) return { terms, keys: [] };
  const expr = quoteOr(terms);
  const table = `sl_${arm.id.replace(/-/g, "_")}`;
  try {
    const rows = db
      .prepare(`SELECT source_name, bm25(${table}) AS rank FROM ${table} WHERE ${table} MATCH ? ORDER BY rank ASC, source_name ASC LIMIT ?`)
      .all(expr, k);
    return { terms, keys: rows.map((r) => r.source_name) };
  } catch (error) {
    return { terms, keys: [], error: String(error?.message ?? error) };
  }
}

function score(expected, got) {
  if (!expected || expected.length === 0) return { hit: false, rank: null, rr: 0 };
  const rank = Math.min(...expected.map((e) => got.indexOf(e)).filter((i) => i >= 0).map((i) => i + 1).concat([Infinity]));
  return Number.isFinite(rank) ? { hit: true, rank, rr: 1 / rank } : { hit: false, rank: null, rr: 0 };
}
function aggregate(pairs) {
  if (pairs.length === 0) return { queries: 0, hits: 0, recallAt5: "0/0", mrr: "0.000" };
  const hits = pairs.filter((p) => p.hit).length;
  const mrr = pairs.reduce((sum, p) => sum + p.rr, 0) / pairs.length;
  return {
    queries: pairs.length,
    hits,
    recallAt5: `${hits}/${pairs.length} = ${((100 * hits) / pairs.length).toFixed(1)}%`,
    mrr: mrr.toFixed(3),
  };
}

function main() {
  const evalSet = JSON.parse(readFileSync(queryFile, "utf8"));
  const corpus = loadCorpus();
  const wikiKeys = new Set(corpus.pages.map((p) => p.key));
  const slNames = new Set(corpus.slSources.map((s) => s.name));
  for (const q of evalSet.queries) {
    for (const k of q.expect_wiki ?? []) if (!wikiKeys.has(k)) throw new Error(`${q.id}: unknown wiki oracle key ${k}`);
    for (const s of q.expect_sl ?? []) if (!slNames.has(s)) throw new Error(`${q.id}: unknown sl oracle target ${s}`);
  }

  const db = new DatabaseSync(":memory:");
  const sqliteVersion = db.prepare("SELECT sqlite_version() AS v").get().v;
  for (const arm of ARMS) {
    createTables(db, arm);
    indexCorpus(db, corpus, arm);
  }

  const rows = [];
  for (const q of evalSet.queries) {
    const wantWiki = q.surface === "wiki" || q.surface === "both";
    const wantSl = q.surface === "sl" || q.surface === "both";
    const armResults = {};
    for (const arm of ARMS) {
      const w = wantWiki ? searchWiki(db, arm, q.text, limit) : { terms: arm.terms(q.text), keys: [] };
      const s = wantSl ? searchSl(db, arm, q.text, limit) : { terms: arm.terms(q.text), keys: [] };
      armResults[arm.id] = {
        terms: w.terms,
        wiki: { keys: w.keys, ...score(q.expect_wiki ?? [], w.keys), ...(w.error ? { error: w.error } : {}) },
        sl: { keys: s.keys, ...score(q.expect_sl ?? [], s.keys), ...(s.error ? { error: s.error } : {}) },
      };
    }
    rows.push({ ...q, arms: armResults });
  }

  const summary = {};
  for (const arm of ARMS) {
    const graded = [];
    const wikiPairs = [];
    const slPairs = [];
    const negativeRows = [];
    const reportOnly = [];
    for (const row of rows) {
      if (row.tier === "N") {
        const res = row.arms[arm.id];
        negativeRows.push({ id: row.id, text: row.text, wiki: res.wiki.keys, sl: res.sl.keys });
        continue;
      }
      if (row.report_only) {
        const res = row.arms[arm.id];
        reportOnly.push({
          id: row.id,
          text: row.text,
          rank: (row.expect_wiki ?? []).map((e) => res.wiki.keys.indexOf(e)).filter((i) => i >= 0),
          wiki: res.wiki.keys,
        });
        continue;
      }
      if ((row.expect_wiki ?? []).length > 0 && (row.surface === "wiki" || row.surface === "both")) {
        const p = row.arms[arm.id].wiki;
        const pair = { hit: p.hit, rr: p.rr, tier: row.tier };
        wikiPairs.push(pair);
        graded.push(pair);
      }
      if ((row.expect_sl ?? []).length > 0 && (row.surface === "sl" || row.surface === "both")) {
        const p = row.arms[arm.id].sl;
        const pair = { hit: p.hit, rr: p.rr, tier: row.tier };
        slPairs.push(pair);
        graded.push(pair);
      }
    }
    const byTier = {};
    for (const tier of ["L1", "L3", "L4"]) byTier[tier] = aggregate(graded.filter((p) => p.tier === tier));
    const negativeNonEmpty = negativeRows.filter((r) => r.wiki.length > 0 || r.sl.length > 0);
    summary[arm.id] = {
      overall: aggregate(graded),
      wiki: aggregate(wikiPairs),
      sl: aggregate(slPairs),
      byTier,
      negativeControl: {
        queries: negativeRows.length,
        nonEmpty: negativeNonEmpty.length,
        nonEmptyIds: negativeNonEmpty.map((r) => r.id),
      },
      l2ReportOnly: reportOnly,
    };
  }

  const report = {
    generated_on: "2026-12-20",
    node: process.version,
    sqlite: sqliteVersion,
    limit,
    query_file: relative(repoRoot, queryFile),
    corpus: { wiki_pages: corpus.pages.length, sl_sources: corpus.slSources.length },
    query_count: rows.length,
    summary,
    rows,
  };

  if (outJson) {
    mkdirSync(dirname(resolve(outJson)), { recursive: true });
    writeFileSync(resolve(outJson), JSON.stringify(report, null, 2) + "\n");
  }

  // ---- stdout/markdown 输出 ----
  const pad = (v, n) => String(v).padEnd(n);
  const lines = [];
  lines.push(`# sqlite-fts5 中文召回基线（REQ-0227 / LUCY-029）`);
  lines.push("");
  lines.push(`- Node ${process.version}；SQLite ${sqliteVersion}（node:sqlite 内存库）；top-${limit}；oracle 冻结 ${evalSet.frozen_on}`);
  lines.push(`- 语料：Wiki ${corpus.pages.length} 页 / 语义源 ${corpus.slSources.length} 个；题库 ${rows.length} 条（其中正例 ${rows.filter((r) => r.tier !== "N" && !r.report_only).length}、L2 只报告 ${rows.filter((r) => r.report_only).length}、噪声 ${rows.filter((r) => r.tier === "N").length}）`);
  lines.push("");
  lines.push("## 汇总");
  lines.push("");
  lines.push("| 臂 | Recall@5（全部计分对） | MRR | Wiki | SL | L1 | L3 | L4 | 噪声非空 |");
  lines.push("|---|---|---|---|---|---|---|---|---|");
  for (const arm of ARMS) {
    const s = summary[arm.id];
    lines.push(
      `| ${arm.id} | ${s.overall.recallAt5} | ${s.overall.mrr} | ${s.wiki.recallAt5} | ${s.sl.recallAt5} | ${s.byTier.L1.recallAt5} | ${s.byTier.L3.recallAt5} | ${s.byTier.L4.recallAt5} | ${s.negativeControl.nonEmpty}/${s.negativeControl.queries} |`,
    );
  }
  lines.push("");
  lines.push("## 逐题（各臂 top-5）");
  lines.push("");
  lines.push("| id | tier | 查询 | 面 | 期望 | " + ARMS.map((a) => a.id).join(" | ") + " |");
  lines.push("|---|---|---|---|---|" + ARMS.map(() => "---").join("|") + "|");
  for (const row of rows) {
    const expect = [...(row.expect_wiki ?? []), ...(row.expect_sl ?? [])].join(", ") || "∅";
    const cells = ARMS.map((arm) => {
      const r = row.arms[arm.id];
      const bits = [];
      if (row.surface === "wiki" || row.surface === "both") bits.push(`W:${r.wiki.keys.join(",") || "∅"}`);
      if (row.surface === "sl" || row.surface === "both") bits.push(`S:${r.sl.keys.join(",") || "∅"}`);
      return bits.join(" / ");
    });
    const flag = row.tier === "N" ? "噪声" : row.report_only ? "只报告" : "";
    lines.push(`| ${row.id} | ${row.tier}${flag ? ` ${flag}` : ""} | ${row.text} | ${row.surface} | ${expect} | ${cells.join(" | ")} |`);
  }
  const md = lines.join("\n") + "\n";
  if (outMd) {
    mkdirSync(dirname(resolve(outMd)), { recursive: true });
    writeFileSync(resolve(outMd), md);
  }
  process.stdout.write(md);
}

main();
