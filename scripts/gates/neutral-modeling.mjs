// REQ-0343. Keep the existing tool freeze independent of the cross-repo protocol.
import { execFileSync, spawnSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const ref = process.env.IDENTIFIER_BASE || git("merge-base", "origin/main", "HEAD");
const base = git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");

function* matches(commit) {
  const tree = commit ? [commit] : ["--untracked"];
  const { status, stdout, error } = spawnSync("git", [
    "grep", "-InziE", "-e", "moz|lucy", ...tree, "--",
    "webui/server", "webui/config", "webui/src", "client-skills", "schemas", "scripts",
    ":(exclude)scripts/gates/neutral-modeling.mjs",
    ":(exclude)**/__tests__/**", ":(exclude)**/*.test.*", ":(exclude)**/*.spec.*",
  ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (error) throw error;
  if (status !== 0 && status !== 1) throw new Error("Cannot inspect modeling contracts");
  for (const record of stdout.split("\n")) {
    if (!record) continue;
    const [name, number, line] = record.split("\0");
    const path = commit ? name.slice(commit.length + 1) : name;
    // Existing REQ-0260 covers platform names outside the modeling boundary.
    if (/\.[cm]?[jt]sx?$/.test(path) && /^\s*\/\//.test(line)) continue;
    const value = line.replace(/mozilla\//gi, "");
    const modeling = /modeling|handoff|gov_staging/i.test(path + " " + value);
    if (!/moz/i.test(value) && !(modeling && /lucy/i.test(value))) continue;
    yield { key: path + "\0" + line.trim(), location: path + ":" + number };
  }
}

const remaining = new Map();
for (const { key } of matches(base)) remaining.set(key, (remaining.get(key) || 0) + 1);
let errors = 0;
for (const { key, location } of matches()) {
  const count = remaining.get(key);
  if (count) remaining.set(key, count - 1);
  else {
    errors++;
    console.error(location + ": use a neutral modeling identifier (REQ-0343)");
  }
}
console.log(`neutral-modeling: base=${base} new=${errors}`);
if (errors) process.exitCode = 1;
