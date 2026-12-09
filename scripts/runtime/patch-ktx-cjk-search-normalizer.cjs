#!/usr/bin/env node
/**
 * REQ-0227: make @kaelio/ktx query-side term extraction understand Chinese.
 *
 * KTX 0.16.0 splits queries with `split(/[^a-z0-9_]+/u)`, so every non-ASCII
 * character is a separator and a pure Chinese query yields zero terms (the
 * Wiki / semantic-source token lanes then return nothing). This build-time
 * patch replaces that splitting at the five query-normalizer sites with one
 * shared helper:
 *   - ASCII part: identical to the original (same order, same duplicates);
 *   - Han runs: adjacent-character bigrams (single Han char kept), minus
 *     function-word noise (stop chars / stop bigrams), capped at 64 terms;
 *   - every other non-ASCII script stays a separator.
 * No index, table or FTS5 tokenizer is changed; literal recall only (no
 * synonym recall).
 *
 * Fail-loud contract (never skip silently): unsupported KTX version, missing
 * file, or anchor count != 1 exits non-zero naming the file and anchor, and
 * nothing is written (all sites are validated before the first write).
 * Idempotent: files that already carry the marker are skipped.
 */
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");

const MARKER = "lucy-cjk-search-normalizer";
const SUPPORTED_VERSIONS = ["0.16.0"];

const CHAIN = `
        .toLowerCase()
        .split(/[^a-z0-9_]+/u)
        .map((term) => term.trim())
        .filter(Boolean);`;

const HELPER = `/* ${MARKER} */
const LUCY_HAN_RUN = /\\p{Script=Han}+/gu;
const LUCY_HAN_STOP_CHARS = new Set(Array.from('的了是吗么呢吧啊嘛我你他她它这那哪个什怎有和与及或在把被请'));
const LUCY_HAN_STOP_BIGRAMS = new Set(['多少', '如何', '为何', '一下', '可以', '能否', '需要', '应该', '请问', '帮忙']);
const LUCY_MAX_HAN_TERMS = 64;
function lucySearchTerms(text) {
    const lower = text.toLowerCase();
    const terms = lower
        .split(/[^a-z0-9_]+/u)
        .map((term) => term.trim())
        .filter(Boolean);
    const han = new Set();
    for (const run of lower.match(LUCY_HAN_RUN) ?? []) {
        const chars = Array.from(run);
        if (chars.length === 1) {
            if (!LUCY_HAN_STOP_CHARS.has(chars[0])) han.add(chars[0]);
            continue;
        }
        for (let i = 0; i < chars.length - 1; i++) {
            const bigram = chars[i] + chars[i + 1];
            if (LUCY_HAN_STOP_CHARS.has(chars[i]) || LUCY_HAN_STOP_CHARS.has(chars[i + 1]) || LUCY_HAN_STOP_BIGRAMS.has(bigram)) continue;
            han.add(bigram);
        }
    }
    let added = 0;
    for (const term of han) {
        if (added >= LUCY_MAX_HAN_TERMS) break;
        terms.push(term);
        added += 1;
    }
    return terms;
}
/* /${MARKER} */
`;

// One entry per site (Spec D2). `anchor` must occur exactly once; `replacement`
// keeps the enclosing function shape and only swaps the term extraction.
const SITES = [
  {
    file: "context/search/query.js",
    anchor: `export function normalizeSearchQuery(queryText) {\n    const terms = queryText${CHAIN}`,
    replacement: `${HELPER}export function normalizeSearchQuery(queryText) {\n    const terms = lucySearchTerms(queryText);`,
  },
  {
    file: "context/search/discover.js",
    anchor: `function queryTerms(query) {\n    return query${CHAIN}\n}`,
    replacement: `${HELPER}function queryTerms(query) {\n    return lucySearchTerms(query);\n}`,
  },
  {
    file: "context/wiki/sqlite-knowledge-index.js",
    anchor: `function normalizeFtsQuery(query) {\n    const terms = query${CHAIN}`,
    replacement: `${HELPER}function normalizeFtsQuery(query) {\n    const terms = lucySearchTerms(query);`,
  },
  {
    file: "context/sl/sqlite-sl-sources-index.js",
    anchor: `function normalizeFtsQuery(query) {\n    const terms = query${CHAIN}`,
    replacement: `${HELPER}function normalizeFtsQuery(query) {\n    const terms = lucySearchTerms(query);`,
  },
  {
    file: "context/sl/pglite-sl-search-prototype.js",
    anchor: `function postgresqlOrTsQuery(query) {\n    const terms = query${CHAIN}`,
    replacement: `${HELPER}function postgresqlOrTsQuery(query) {\n    const terms = lucySearchTerms(query);`,
  },
];

function fail(message) {
  console.error(`patch-ktx-cjk-search-normalizer: ${message}`);
  process.exit(1);
}

function resolveDistRoot() {
  const envPath = process.env.KTX_DIST_ROOT;
  if (envPath) {
    if (!fs.existsSync(envPath)) fail(`KTX_DIST_ROOT does not exist: ${envPath}`);
    return envPath;
  }
  const candidates = [
    "/usr/local/lib/node_modules/@kaelio/ktx/dist",
    path.join(process.env.HOME || "", ".npm-global/lib/node_modules/@kaelio/ktx/dist"),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  try {
    return path.join(path.dirname(require.resolve("@kaelio/ktx/package.json")), "dist");
  } catch {
    return fail("@kaelio/ktx dist not found");
  }
}

function readVersion(distRoot) {
  const pkgPath = path.join(path.dirname(distRoot), "package.json");
  if (!fs.existsSync(pkgPath)) fail(`KTX package.json not found next to dist: ${pkgPath}`);
  return JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
}

function countOccurrences(text, needle) {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count += 1;
  return count;
}

function plan(distRoot) {
  const writes = [];
  const errors = [];
  for (const site of SITES) {
    const file = path.join(distRoot, site.file);
    if (!fs.existsSync(file)) {
      errors.push(`${site.file}: file not found (anchor: ${JSON.stringify(site.anchor.split("\n")[0])})`);
      continue;
    }
    const text = fs.readFileSync(file, "utf8");
    if (text.includes(MARKER)) continue;
    const hits = countOccurrences(text, site.anchor);
    if (hits !== 1) {
      errors.push(`${site.file}: anchor matched ${hits} times, expected exactly 1 (anchor: ${JSON.stringify(site.anchor.split("\n")[0])})`);
      continue;
    }
    writes.push({ file, text: text.replace(site.anchor, () => site.replacement) });
  }
  return { writes, errors };
}

async function selfCheck(distRoot) {
  const mod = await import(pathToFileURL(path.join(distRoot, "context/search/query.js")).href + `?check=${Date.now()}`);
  const han = mod.normalizeSearchQuery("营收").terms;
  const ascii = mod.normalizeSearchQuery("total sales").terms;
  if (han.length === 0 || ascii.join(",") !== "total,sales") {
    fail(`post-patch self-check failed (han=${JSON.stringify(han)}, ascii=${JSON.stringify(ascii)})`);
  }
}

async function main() {
  const distRoot = resolveDistRoot();
  const version = readVersion(distRoot);
  if (!SUPPORTED_VERSIONS.includes(version)) {
    fail(`KTX ${version} is not in the supported list [${SUPPORTED_VERSIONS.join(", ")}]; 需重新验证检索补丁 (REQ-0227 SC-01–SC-04) before extending the list`);
  }
  const { writes, errors } = plan(distRoot);
  if (errors.length > 0) fail(`refusing to patch KTX ${version}:\n  - ${errors.join("\n  - ")}`);
  for (const { file, text } of writes) fs.writeFileSync(file, text, "utf8");
  await selfCheck(distRoot);
  console.log(
    writes.length === 0
      ? `patch-ktx-cjk-search-normalizer: already patched (${distRoot})`
      : `patch-ktx-cjk-search-normalizer: patched ${writes.length}/${SITES.length} sites (${distRoot})`,
  );
}

main().catch((error) => fail(error && error.stack ? error.stack : String(error)));
