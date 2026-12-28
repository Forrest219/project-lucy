// REQ-0343. Keep the existing tool freeze independent of the cross-repo protocol.
import { execFileSync, spawnSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const ref = process.env.IDENTIFIER_BASE || git("merge-base", "origin/main", "HEAD");
const bases = [...new Set([ref, process.env.IDENTIFIER_FREEZE].filter(Boolean)
  .map(r => git("rev-parse", "--verify", "--end-of-options", r + "^{commit}")))];
const scope = [
  "webui/server", "webui/config", "webui/src", "webui/shared", "webui/scripts",
  "client-skills", "skills", "schemas", "scripts", "agent-chat", "config", "deploy",
  ".github/workflows", ".env.example", "Dockerfile*", "docker-compose*.yml", "docker-compose*.yaml",
  "compose*.yml", "compose*.yaml", "mcp.json", ".mcp.json", "customer-config.example", ".ktx/prompts",
  ":(exclude)scripts/gates/neutral-modeling.mjs", ":(exclude)**/__tests__/**",
  ...["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"].flatMap(ext =>
    [":(exclude)**/*.test." + ext, ":(exclude)**/*.spec." + ext]),
];

function forbidden(path, line = "") {
  const value = line.replace(/mozilla\/[0-9]|https?:\/\/developer\.mozilla\.org\//gi, "");
  const text = path.endsWith(".css") ? value.replace(/-moz-[a-z-]+\s*:/gi, "") : value;
  const candidate = line ? text : path;
  const modeling = /modeling|handoff|stag(?:ing|e)|preview|capabilit|publish|sync_state/i;
  return /moz/i.test(candidate) ||
    (/lucy/i.test(candidate) && (modeling.test(path + " " + text) ||
      /lucy:[\w-]+:[\w-]+:prod/i.test(candidate)));
}

function* matches(commit) {
  const tree = commit ? [commit] : ["--untracked"];
  const { status, stdout, error } = spawnSync("git", [
    "grep", "-anziE", "-e", "moz|lucy", ...tree, "--", ...scope,
  ], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (error) throw error;
  if (status !== 0 && status !== 1) throw new Error("Cannot inspect modeling contracts");
  for (const record of stdout.split("\n")) {
    if (!record) continue;
    const [name, number, ...parts] = record.split("\0");
    if (!number || !parts.length) throw new Error("Malformed grep result");
    const line = parts.join("\0");
    const path = commit ? name.slice(commit.length + 1) : name;
    if (/\.[cm]?[jt]sx?$/.test(path) && /^\s*\/\//.test(line)) continue;
    if (forbidden(path, line)) yield { key: path + "\0" + line.trim(), location: path + ":" + number };
  }
}

function paths(...args) {
  return new Set(execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0").filter(Boolean));
}

// A line or path must exist in every baseline. Never refresh the ceiling from a PR.
const inventories = bases.map(base => {
  const counts = new Map();
  for (const { key } of matches(base)) counts.set(key, (counts.get(key) || 0) + 1);
  // Only pre-rollout history gets a one-time allowance, even if the schema is later deleted.
  const adopted = git("log", "-1", "--format=%H", base, "--",
    "webui/server/modules/data-modeling/schemas/modeling.publish.v1.schema.json");
  for (const key of [
    "webui/server/modules/data-modeling/config.ts\u0000export const PREVIEW_SCHEMA_VERSION = \"moz.preview.v1\";",
    "webui/server/modules/data-modeling/config.ts\u0000export const ORIGINAL_NAMESPACE = \"moz\";",
    "webui/server/modules/data-modeling/config.ts\u0000export const ORIGINAL_CAPABILITIES = \"moz.capabilities.v1\";",
    "webui/server/modules/data-modeling/config.ts\u0000export const ORIGINAL_SYNC = \"lucy_sync_state\";",
    "webui/server/modules/data-modeling/handoff.ts\u0000return { lucySessionId: sessionId, lucyTurnId: turnId };",
    "webui/server/modules/data-modeling/handoff.ts\u0000requester: { user_id: payload.requester.lucy_user_id, roles: payload.requester.roles } };",
    "webui/server/modules/data-modeling/schemas/preview.v1.schema.json\u0000\"const\": \"moz.preview.v1\"",
    "webui/server/modules/data-modeling/schemas/handoff-intake.v1.schema.json\u0000\"schema_version\": { \"enum\": [\"lucy-to-moz.handoff.v1\", \"modeling.handoff.v1\"] },",
    "deploy/compose/docker-compose.modeling.yml\u0000lucy:",
  ]) counts.set(key, adopted ? Math.min(counts.get(key) ?? 0, 1) : 1);
  return { counts, paths: paths("ls-tree", "-rz", "--name-only", base) };
});
let errors = 0;
for (const path of paths("ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ...scope)) {
  if (forbidden(path) && inventories.some(snapshot => !snapshot.paths.has(path))) {
    errors++;
    console.error(JSON.stringify(path) + ": use a neutral modeling path (REQ-0343)");
  }
}
for (const { key, location } of matches()) {
  if (inventories.every(({ counts }) => counts.get(key))) {
    for (const { counts } of inventories) counts.set(key, counts.get(key) - 1);
  } else {
    errors++;
    console.error(location + ": use a neutral modeling identifier (REQ-0343)");
  }
}
console.log("neutral-modeling: bases=" + bases.join(",") + " new=" + errors);
if (errors) process.exitCode = 1;
