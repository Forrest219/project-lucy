import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

// REQ-0227 SC-01 / SC-02: build-time query-normalizer patch for @kaelio/ktx 0.16.0.
const SCRIPT = fileURLToPath(new URL("./patch-ktx-cjk-search-normalizer.cjs", import.meta.url));
const MARKER = "lucy-cjk-search-normalizer";

const CHAIN = `
        .toLowerCase()
        .split(/[^a-z0-9_]+/u)
        .map((term) => term.trim())
        .filter(Boolean);`;

// Verbatim excerpts of the five 0.16.0 dist sites (see Spec D2).
const ORIGINAL = {
  "context/search/query.js": `export function normalizeSearchQuery(queryText) {
    const terms = queryText${CHAIN}
    return {
        raw: queryText,
        normalized: terms.join(' '),
        terms,
    };
}
export function defaultLaneCandidatePoolLimit(finalLimit) {
    return Math.max(25, Math.max(1, finalLimit) * 3);
}
`,
  "context/search/discover.js": `function normalize(value) {
    return (value ?? '').toLowerCase();
}
function queryTerms(query) {
    return query${CHAIN}
}
function hasKind(kinds, kind) {
    return kinds.has(kind);
}
`,
  "context/wiki/sqlite-knowledge-index.js": `function normalizeFtsQuery(query) {
    const terms = query${CHAIN}
    return [...new Set(terms)].map((term) => \`"\${term.replaceAll('"', '""')}"\`).join(' OR ');
}
export class SqliteKnowledgeIndex {}
`,
  "context/sl/sqlite-sl-sources-index.js": `function normalizeFtsQuery(query) {
    const terms = query${CHAIN}
    return [...new Set(terms)].map((term) => \`"\${term.replaceAll('"', '""')}"\`).join(' OR ');
}
export class SqliteSlSourcesIndex {}
`,
  "context/sl/pglite-sl-search-prototype.js": `function postgresqlOrTsQuery(query) {
    const terms = query${CHAIN}
    return [...new Set(terms)].join(' | ');
}
export { postgresqlOrTsQuery };
`,
};

async function makeKtx(version = "0.16.0", overrides = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-cjk-patch-"));
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "@kaelio/ktx", version, type: "module" }), "utf8");
  const dist = path.join(root, "dist");
  for (const [rel, text] of Object.entries({ ...ORIGINAL, ...overrides })) {
    await mkdir(path.dirname(path.join(dist, rel)), { recursive: true });
    await writeFile(path.join(dist, rel), text, "utf8");
  }
  return { root, dist };
}

function runPatch(dist) {
  return spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, KTX_DIST_ROOT: dist },
    encoding: "utf8",
  });
}

async function load(dist, rel, tag) {
  return import(`${pathToFileURL(path.join(dist, rel)).href}?t=${tag}-${Date.now()}-${Math.random()}`);
}

test("patches all five sites with the marker and is idempotent", async () => {
  const { root, dist } = await makeKtx();
  try {
    const first = runPatch(dist);
    assert.equal(first.status, 0, first.stderr);
    const snapshot = {};
    for (const rel of Object.keys(ORIGINAL)) {
      snapshot[rel] = await readFile(path.join(dist, rel), "utf8");
      assert.ok(snapshot[rel].includes(MARKER), `${rel} missing marker`);
    }
    const second = runPatch(dist);
    assert.equal(second.status, 0, second.stderr);
    for (const rel of Object.keys(ORIGINAL)) {
      assert.equal(await readFile(path.join(dist, rel), "utf8"), snapshot[rel], `${rel} changed on second run`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("all five sites inline the same helper block", async () => {
  const { root, dist } = await makeKtx();
  try {
    assert.equal(runPatch(dist).status, 0);
    const blocks = new Set();
    for (const rel of Object.keys(ORIGINAL)) {
      const text = await readFile(path.join(dist, rel), "utf8");
      const start = text.indexOf(`/* ${MARKER} */`);
      const end = text.indexOf(`/* /${MARKER} */`);
      assert.ok(start >= 0 && end > start, `${rel} helper block not delimited`);
      blocks.add(text.slice(start, end));
    }
    assert.equal(blocks.size, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Chinese queries yield non-empty, de-noised terms; ASCII path stays untouched", async () => {
  const { root, dist } = await makeKtx();
  try {
    assert.equal(runPatch(dist).status, 0);
    const { normalizeSearchQuery } = await load(dist, "context/search/query.js", "patched");
    const terms = (q) => normalizeSearchQuery(q).terms;

    assert.deepEqual(terms("营收"), ["营收"]);
    assert.deepEqual(terms("销售总额"), ["销售", "售总", "总额"]);
    assert.deepEqual(terms("毛利"), ["毛利"]);
    assert.deepEqual(terms("利"), ["利"], "single Han char is kept");
    // mixed: ASCII first (current order), then Han bigrams
    assert.deepEqual(terms("ROE 分解"), ["roe", "分解"]);
    assert.deepEqual(terms("free cash flow 自由现金流"), ["free", "cash", "flow", "自由", "由现", "现金", "金流"]);
    // Han next to digits / underscores
    assert.deepEqual(terms("2024年毛利率"), ["2024", "年毛", "毛利", "利率"]);
    // function words never carry a hit alone
    assert.deepEqual(terms("这个是多少"), []);
    assert.deepEqual(terms("你好"), []);
    const sentence = terms("毛利率口径是什么");
    assert.ok(sentence.includes("毛利") && sentence.includes("口径"));
    assert.ok(!sentence.some((t) => t.includes("是") || t.includes("什") || t.includes("么")));
    // 对比/对照 are content words, not stop chars
    assert.ok(terms("帮我对比本期和对照期的利润表").includes("对比"));
    assert.ok(terms("帮我对比本期和对照期的利润表").includes("对照"));
    // deterministic
    assert.deepEqual(terms("季度数据能和年度数据相加吗"), terms("季度数据能和年度数据相加吗"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("ASCII / identifier queries produce byte-identical terms before and after (SC-01, 240 cases)", async () => {
  const before = await makeKtx();
  const after = await makeKtx();
  try {
    assert.equal(runPatch(after.dist).status, 0);
    const orig = await load(before.dist, "context/search/query.js", "orig");
    const patched = await load(after.dist, "context/search/query.js", "patched");
    const words = ["Total", "sales", "order_count", "gross-margin", "SUM(profit)", "a.b.c", "x1_y2", "free", "Cash", "FLOW", "2024FY", "net profit", "  ", "", "!!", "café", "ÀÉ", "ｆｕｌｌ", "かな", "한글", "привет"];
    const seps = [" ", "  ", "_", "-", ", ", "?", "/", "\t"];
    const cases = new Set(words);
    for (let i = 0; cases.size < 240; i++) {
      const n = 1 + (i % 4);
      let q = "";
      for (let k = 0; k < n; k++) q += words[(i * 7 + k * 5) % words.length] + seps[(i + k * 3) % seps.length];
      cases.add(q + i);
    }
    assert.ok(cases.size >= 200);
    for (const q of cases) {
      assert.deepEqual(patched.normalizeSearchQuery(q), orig.normalizeSearchQuery(q), JSON.stringify(q));
    }
    // other non-ASCII scripts remain separators
    assert.deepEqual(patched.normalizeSearchQuery("かな한글привет").terms, []);
  } finally {
    await rm(before.root, { recursive: true, force: true });
    await rm(after.root, { recursive: true, force: true });
  }
});

test("Han term cap, empty and punctuation inputs never throw", async () => {
  const { root, dist } = await makeKtx();
  try {
    assert.equal(runPatch(dist).status, 0);
    const { normalizeSearchQuery } = await load(dist, "context/search/query.js", "cap");
    const long = Array.from({ length: 400 }, (_, i) => String.fromCodePoint(0x4e00 + i * 7)).join("");
    const han = normalizeSearchQuery(long).terms;
    assert.equal(han.length, 64);
    assert.deepEqual(normalizeSearchQuery("").terms, []);
    assert.deepEqual(normalizeSearchQuery("，。！？、（）").terms, []);
    assert.doesNotThrow(() => normalizeSearchQuery("𠀀𠀁 丂"), "astral Han");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the other four sites accept Han text and keep their output shape", async () => {
  const { root, dist } = await makeKtx();
  try {
    assert.equal(runPatch(dist).status, 0);
    const pg = await load(dist, "context/sl/pglite-sl-search-prototype.js", "pg");
    assert.equal(pg.postgresqlOrTsQuery("revenue 营业收入"), "revenue | 营业 | 业收 | 收入");
    assert.equal(pg.postgresqlOrTsQuery("total sales"), "total | sales");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("fails loudly and writes nothing when an anchor is missing", async () => {
  const { root, dist } = await makeKtx("0.16.0", { "context/sl/sqlite-sl-sources-index.js": "export class X {}\n" });
  try {
    const result = runPatch(dist);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /sqlite-sl-sources-index\.js/);
    assert.match(result.stderr, /anchor/i);
    for (const rel of ["context/search/query.js", "context/wiki/sqlite-knowledge-index.js"]) {
      assert.ok(!(await readFile(path.join(dist, rel), "utf8")).includes(MARKER), `${rel} must stay unpatched`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("fails when the anchor occurs more than once", async () => {
  const dup = ORIGINAL["context/search/query.js"] + ORIGINAL["context/search/query.js"];
  const { root, dist } = await makeKtx("0.16.0", { "context/search/query.js": dup });
  try {
    const result = runPatch(dist);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /query\.js/);
    assert.match(result.stderr, /2/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("fails for a KTX version that has not been re-verified", async () => {
  const { root, dist } = await makeKtx("0.17.1");
  try {
    const result = runPatch(dist);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /0\.17\.1/);
    assert.match(result.stderr, /重新验证检索补丁/);
    assert.ok(!(await readFile(path.join(dist, "context/search/query.js"), "utf8")).includes(MARKER));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
