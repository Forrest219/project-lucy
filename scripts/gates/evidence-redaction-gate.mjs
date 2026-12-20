#!/usr/bin/env node
// REQ-0277 evidence redaction gate.
//
// Blocks newly introduced private files, fixed credentials, UAT issuance
// receipts and process-argument captures from entering Git. It scans Git
// objects (staged blobs / commit history) rather than the working tree,
// checks every outgoing commit in a range (including intermediate commits),
// and inspects gzip / tar / zip evidence without printing any matched content.
//
// Diagnostics contain only the path and the category.

import { spawnSync } from "node:child_process";
import { realpathSync, readFileSync, readdirSync, lstatSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

export const CATEGORY = Object.freeze({
  PRIVATE_FILE: "private-file",
  CREDENTIAL_LITERAL: "fixed-credential",
  UAT_RECEIPT: "uat-receipt",
  PROCESS_ARGUMENTS: "process-arguments",
  ARCHIVE_UNREADABLE: "archive-unreadable",
});

const MAX_ARCHIVE_DEPTH = 4;
const MAX_ARCHIVE_ENTRIES = 8192;
const MAX_SCAN_BYTES = 64 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 256 * 1024 * 1024; // MIP attempts can exceed 128 MiB
const ZERO_OBJECT = /^0+$/;

function normalizePath(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function isDemoSamplePath(value) {
  const filePath = normalizePath(value);
  return (
    filePath.startsWith("customer-config.example/") ||
    /^examples\/[^/]+\/project-template(?:\/|$)/.test(filePath) ||
    /^scripts\/uat\/[^/]+\/project-template(?:\/|$)/.test(filePath) ||
    /(?:^|\/)[^/]+\.(?:example|sample|template)$/.test(filePath)
  );
}

function addFinding(findings, filePath, category) {
  if (!filePath || !category) return;
  findings.push({ path: normalizePath(filePath), category });
}

export function classifyPath(value) {
  const filePath = normalizePath(value);
  const basename = filePath.split("/").pop() || "";
  const findings = [];
  const demo = isDemoSamplePath(filePath);

  if (/(^|\/)\.ktx\/secrets(?:\/|$)/.test(filePath)) {
    addFinding(findings, filePath, CATEGORY.PRIVATE_FILE);
  }
  if (!demo) {
    if (basename === "ktx.yaml") addFinding(findings, filePath, CATEGORY.PRIVATE_FILE);
    if (/(^|\/)webui\/config\/access\.yaml$/.test(filePath)) {
      addFinding(findings, filePath, CATEGORY.PRIVATE_FILE);
    }
  }
  if (/^(?:webui-)?bootstrap-token(?:\.json)?$/.test(basename)) {
    addFinding(findings, filePath, CATEGORY.PRIVATE_FILE);
  }
  if (
    /^\.env(?:\.[^/]+)?$/.test(basename) &&
    !/\.(?:example|sample|template)$/.test(basename)
  ) {
    addFinding(findings, filePath, CATEGORY.PRIVATE_FILE);
  }
  if (
    /\.(?:pem|key|p12|pfx|jks|keystore)$/i.test(basename) ||
    /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)$/.test(basename)
  ) {
    addFinding(findings, filePath, CATEGORY.PRIVATE_FILE);
  }

  const chineseReceipt = /签发回执|凭证签发/.test(filePath);
  if (
    chineseReceipt ||
    /(?:^|[\/_.-])(?:issuance|signed|signing)[-_]?(?:receipt|ack)(?:[\/_.-]|$)/i.test(basename)
  ) {
    addFinding(findings, filePath, CATEGORY.UAT_RECEIPT);
  }

  if (
    /(^|\/)proc\/[^/]+\/cmdline$/.test(filePath) ||
    /^(?:proc[-_])?cmdline(?:[-_.].*)?$/i.test(basename) ||
    /^(?:process[-_]?args?|argv)(?:[-_.].*)?$/i.test(basename)
  ) {
    addFinding(findings, filePath, CATEGORY.PROCESS_ARGUMENTS);
  }
  return findings;
}

function isPlaceholderValue(raw) {
  const value = String(raw || "").trim();
  return !value || /^(?:\$\{?|\{\{|<|\[|env:|process\.env|os\.environ|system\.getenv)/i.test(value) ||
    /^(?:change[-_]?me(?:[_-].*)?|placeholder|example|redacted|none|null|undefined|true|false|todo|tbd|x{3,}|\.+|-+|\*+)$/i.test(value);
}

const FIXED_PATTERNS = [
  /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /\bBasic\s+[A-Za-z0-9+/=]{16,}\b/,
];

const BEARER_PATTERN = /\bBearer\s+([A-Za-z0-9._~+\/-]{20,})\b/g;
const FLAG_PATTERN =
  /(?:^|\s)--?(?:password|passwd|pwd|token|secret|api[-_]?key|client[-_]?secret|db[-_]?password|access[-_]?token|auth[-_]?token)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/gi;
// Only literals in source code. Variables are not credentials. In config files
// and logs unquoted values are common, including plain YAML and shell exports.
const ASSIGNMENT = /(?:^|[^\w-])["']?([\w.-]{0,64}?(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential))["']?\s*[:=]\s*(?:"([^"\n]+)"|'([^'\n]+)'|([^\s#,;)}\]"']+))/gi;
const CONNECTION = /\b(?:postgres(?:ql)?|mysql|mariadb|mssql|redis|rediss|mongodb(?:\+srv)?|amqps?|clickhouse):\/\/[^:\s/@]+:([^@\s/]+)@/gi;

export function detectContentCategories(text, name = "") {
  const categories = new Set();
  const unitTest = /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(name);
  const source = /\.(?:[cm]?[jt]sx?|py|go|java|rs)$/i.test(name);
  const receipt = /receipt|token[-_]issue|签发回执|凭证签发/i.test(name) ||
    /签发回执|凭证签发|issuance[- ]receipt/i.test(text);
  const mark = () => {
    categories.add(CATEGORY.CREDENTIAL_LITERAL);
    if (receipt) categories.add(CATEGORY.UAT_RECEIPT);
  };
  // A template exception affects the path only, never a concrete key.
  if (FIXED_PATTERNS.some(pattern => pattern.test(text))) mark();
  const normalizedArgs = text.replace(/\0/g, " ").replace(/"(--?[\w-]+)"\s*,\s*"/g, ' $1 "');
  for (const line of normalizedArgs.split(/[\r\n]/)) {
    for (const pattern of [BEARER_PATTERN, CONNECTION]) {
      for (const [, value] of line.matchAll(pattern)) {
        if (!isPlaceholderValue(value)) mark();
      }
    }
    for (const [, quoted, single, bare] of line.matchAll(FLAG_PATTERN)) {
      if (!isPlaceholderValue(quoted || single || bare)) categories.add(CATEGORY.PROCESS_ARGUMENTS);
    }
    for (const [, key, quoted, single, bare] of line.matchAll(ASSIGNMENT)) {
      if (bare && (source || bare.startsWith("{") || bare.startsWith("["))) continue;
      const value = quoted || single || bare;
      if (isPlaceholderValue(value)) continue;
      // A bare numeric value is a count or capacity limit (e.g. "token": 8),
      // never a credential literal. Quoted numeric strings are still checked.
      if (bare !== undefined && /^\d+(?:\.\d+)?$/.test(bare)) continue;
      if (isDemoSamplePath(name) && value === "demo") continue;
      if (source && /^(?:invalid|missing|expired)_token$/i.test(key)) continue;
      // Keep short mocks in unit tests. Provider patterns, CLI arguments,
      // connection URLs and evidence artifacts are still checked.
      if (unitTest && value.length < 32) continue;
      mark();
    }
  }
  return [...categories];
}

function isArchive(name, data) {
  return /\.(?:gz|tgz|tar|zip)$/i.test(name) ||
    (data.subarray(0, 2).equals(Buffer.from([31, 139])) ||
      data.subarray(0, 4).equals(Buffer.from("PK\x03\x04")) || data.toString("ascii", 257, 262) === "ustar");
}

export function scanBuffer(content, filePath) {
  const findings = [];
  let remaining = MAX_EXPANDED_BYTES;
  let entries = 0;
  function visit(data, display, name, depth) {
    if (++entries > MAX_ARCHIVE_ENTRIES || depth > MAX_ARCHIVE_DEPTH ||
        (remaining -= data.length) < 0) throw new Error("size");
    const pathCats = classifyPath(name);
    if (pathCats.some(x => x.category === CATEGORY.PROCESS_ARGUMENTS)) {
      addFinding(findings, display, CATEGORY.PROCESS_ARGUMENTS);
    }
    if (pathCats.some(x => x.category === CATEGORY.PRIVATE_FILE)) {
      addFinding(findings, display, CATEGORY.PRIVATE_FILE);
      return;
    }
    if (isArchive(name, data)) {
      const gzip = data.subarray(0, 2).equals(Buffer.from([31, 139]));
      if (gzip) {
        const inner = name.replace(/\.tgz$/i, ".tar").replace(/\.gz$/i, "");
        visit(gunzipSync(data, { maxOutputLength: remaining }), display, inner, depth + 1);
        return;
      }
      const result = spawnSync("python3", ["-I", fileURLToPath(new URL("./evidence-archive.py", import.meta.url))], {
        input: data, maxBuffer: MAX_SCAN_BYTES * 2, timeout: 15000,
      });
      if (result.status !== 0 || result.error) throw new Error("archive");
      const bytes = result.stdout;
      for (let index = 0; index < bytes.length;) {
        const pathLen = bytes.readUInt32BE(index);
        const size = bytes.readUInt32BE(index + 4);
        index += 8;
        const member = normalizePath(bytes.toString("utf8", index, index + pathLen));
        index += pathLen;
        visit(bytes.subarray(index, index + size), display + "!" + member, member, depth + 1);
        index += size;
      }
      return;
    }
    // Avoid keeping the full inflated NDJSON plus its split lines in memory.
    for (let start = 0; start < data.length;) {
      const newline = data.indexOf(10, start + 1024 * 1024);
      const end = newline < 0 ? data.length : newline + 1;
      if (end - start > MAX_SCAN_BYTES) throw new Error("line-too-long");
      for (const category of detectContentCategories(data.toString("utf8", start, end), name)) {
        addFinding(findings, display, category);
      }
      start = end;
    }
  }
  try {
    visit(Buffer.from(content), filePath, filePath, 0);
  } catch {
    addFinding(findings, filePath, CATEGORY.ARCHIVE_UNREADABLE);
  }
  return findings;
}

// For each commit inspect the actual blobs, including additions later reverted.
// Limit edits of legacy text to added lines. Archive changes always need a full scan.
function git(repo, ...args) {
  const result = spawnSync("git", ["-C", repo, ...args], {
    maxBuffer: MAX_SCAN_BYTES * 2,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_LITERAL_PATHSPECS: "1", LC_ALL: "C" },
  });
  if (result.status !== 0 || result.error) throw new Error("git-read");
  return result.stdout;
}

function resolve(repo, rev) {
  return git(repo, "rev-parse", "--verify", "--end-of-options", rev + "^{commit}").toString().trim();
}

function scanChanges(repo, commit) {
  const findings = [];
  const args = ["--raw", "-z", "--no-abbrev", "--no-renames", "--diff-filter=ACMT"];
  let records;
  if (commit) {
    const [, parent] = git(repo, "rev-list", "-1", "--parents", commit).toString().trim().split(" ");
    records = git(repo, "diff-tree", "--root", "--no-commit-id", "-r", ...args,
      ...(parent ? [parent] : []), commit);
  } else {
    records = git(repo, "diff", "--cached", ...args);
  }
  const fields = records.toString().split("\0");
  for (let i = 0; i < fields.length - 1; i += 2) {
    const [, mode, before, after, status] = fields[i].split(" ");
    const name = fields[i + 1];
    if (mode === "160000") continue; // submodule pointer
    const data = git(repo, "cat-file", "blob", after);
    if (status === "M" && !isArchive(name, data) && !data.includes(0)) {
      const patch = git(repo, "diff", "--text", "--no-color", "--no-ext-diff", "--no-textconv",
        "--unified=0", before, after).toString().split("\n");
      const hunk = patch.findIndex((line) => line.startsWith("@@ "));
      const added = hunk < 0 ? [] : patch.slice(hunk).filter(line => line.startsWith("+"));
      findings.push(...scanBuffer(added.map(line => line.slice(1)).join("\n"), name));
    } else {
      findings.push(...scanBuffer(data, name));
    }
  }
  return findings;
}

export function scanStaged(repo) {
  return scanChanges(repo, null);
}

function scanRange(repo, head, exclusions) {
  const list = git(repo, "rev-list", "--reverse", resolve(repo, head), ...exclusions);
  return list.toString().split("\n").filter(Boolean).flatMap(commit => scanChanges(repo, commit));
}

export function scanPrePush(repo, local, remote) {
  const exclude = [];
  if (remote && !ZERO_OBJECT.test(remote)) {
    try { exclude.push("^" + resolve(repo, remote)); }
    catch { throw new Error("fetch-remote-before-pushing"); }
  } else {
    // Initial push: other task refs are not a trusted baseline.
    for (const ref of ["origin/main", "origin/release/0.42"]) {
      try { exclude.push("^" + resolve(repo, "refs/remotes/" + ref)); } catch { /* absent */ }
    }
  }
  return scanRange(repo, local, exclude);
}

export function scanCi(repo, env = process.env) {
  const head = env.LUCY_REDACTION_HEAD_SHA || env.GITHUB_SHA || "HEAD";
  const base = env.LUCY_REDACTION_BASE_SHA;
  if (!base || ZERO_OBJECT.test(base)) {
    if (["push", "pull_request"].includes(env.LUCY_REDACTION_EVENT)) throw new Error("missing-base");
    return scanChanges(repo, resolve(repo, head)); // scheduled or manually dispatched
  }
  return scanRange(repo, head, ["^" + resolve(repo, base)]);
}

function dedupeAndSort(findings) {
  const seen = new Set();
  const output = [];
  for (const item of findings) {
    const key = `${item.path}\u0000${item.category}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push({ path: item.path, category: item.category });
  }
  output.sort((a, b) => {
    if (a.path !== b.path) return a.path < b.path ? -1 : 1;
    return a.category < b.category ? -1 : a.category > b.category ? 1 : 0;
  });
  return output;
}

function sanitizeOutputPath(value) {
  return String(value).replace(/[\x00-\x1f\x7f]/g, "?").replace(/^::/, "??");
}

export function formatFindings(findings) {
  return dedupeAndSort(findings)
    .map((item) => `${sanitizeOutputPath(item.path)}: ${item.category}`)
    .join("\n");
}

function reportAndExit(findings) {
  const clean = dedupeAndSort(findings);
  if (clean.length === 0) return 0;
  for (const item of clean) {
    process.stderr.write(`${sanitizeOutputPath(item.path)}: ${item.category}\n`);
  }
  return 1;
}

// Missing optional outputs are handled by upload-artifact. Never follow links
// or read a device while inspecting workflow output.
function scanArtifacts(names) {
  const findings = [];
  function walk(name) {
    const stat = lstatSync(name, {throwIfNoEntry: false});
    if (!stat) return;
    if (stat.isDirectory()) {
      for (const child of readdirSync(name)) walk(path.join(name, child));
    } else if (stat.isFile() && stat.size <= MAX_SCAN_BYTES) {
      findings.push(...scanBuffer(readFileSync(name), name));
    } else {
      addFinding(findings, name, CATEGORY.ARCHIVE_UNREADABLE);
    }
  }
  for (const name of names) walk(name);
  return findings;
}

function main(args) {
  let repo = process.cwd();
  if (args[0] === "--repo") {
    args.shift();
    repo = path.resolve(args.shift());
  }
  const [mode, a, b] = args;
  switch (mode) {
    case "--artifacts": return scanArtifacts(args.slice(1));
    case "--staged": return scanStaged(repo);
    case "--pre-push": return scanPrePush(repo, a, b);
    case "--commit": return scanChanges(repo, resolve(repo, a));
    case "--range": {
      let base;
      try { base = resolve(repo, a); }
      catch {
        if (git(repo, "rev-parse", "--is-shallow-repository").toString().trim() !== "true") throw new Error("base");
        const visible = scanRange(repo, b, []);
        if (visible.length) return visible;
        throw new Error("incomplete-range");
      }
      return scanRange(repo, b, ["^" + base]);
    }
    case "--ci": return scanCi(repo);
    default: throw new Error("mode");
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = reportAndExit(main(process.argv.slice(2)));
  } catch {
    process.stderr.write("evidence-redaction: scan-incomplete\n");
    process.exitCode = 2;
  }
}
