#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 fixture control primitives.
 *
 * These helpers only touch the isolated UAT stack named by the run manifest.
 * They never read or write production data, and tokens are never written into
 * evidence. The module deliberately keeps the on-disk shapes small and
 * explicit so the fixture is reviewable independently of the product code.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmod, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  dockerExec,
  readAccessYaml,
  resolveSecretsDir,
  restartLucy,
  writeAccessYaml
} from "./iqc-driver-lib.mjs";

export const IQC_PROJECT_ROOT = "/data/lucy";
export const IQC_CALIBER_SESSION_DIR = `${IQC_PROJECT_ROOT}/.ktx-ui/caliber-binding/sessions`;
export const IQC_JOURNEY_DIR = `${IQC_PROJECT_ROOT}/.ktx-ui/source-ambiguity/journeys`;

export function sha256Short(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex").slice(0, 32);
}

export function sha256Hex(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex");
}

export function caliberScopeKey(userId, sessionId) {
  return `cb:${userId}:${sessionId && String(sessionId).length > 0 ? sessionId : "-"}`;
}

export function journeyScopeKey(userId, sessionId) {
  return `sag:${userId}:${sessionId && String(sessionId).length > 0 ? sessionId : "-"}`;
}

export function caliberSessionPath(scopeKey) {
  return `${IQC_CALIBER_SESSION_DIR}/session-${sha256Short(scopeKey)}.json`;
}

export function journeyPath(scopeKey) {
  return `${IQC_JOURNEY_DIR}/journey-${sha256Short(scopeKey)}.json`;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function containerReadText(container, file) {
  return dockerExec(container, ["cat", file]);
}

export function containerWriteText(container, file, text) {
  const dir = file.slice(0, file.lastIndexOf("/")) || ".";
  const payload = Buffer.from(String(text), "utf8").toString("base64");
  dockerExec(
    container,
    ["sh", "-c", `mkdir -p ${shellQuote(dir)} && base64 -d > ${shellQuote(file)}`],
    { input: payload }
  );
}

export function containerRemove(container, file) {
  dockerExec(container, ["rm", "-f", file]);
}

export function containerChown(container, target, owner = "10001:10001") {
  try {
    execFileSync("docker", ["exec", "-u", "0", container, "chown", "-R", owner, target], {
      stdio: "ignore"
    });
    return true;
  } catch {
    return false;
  }
}

export function containerList(container, dir) {
  return dockerExec(container, ["sh", "-c", `ls -1 ${shellQuote(dir)} 2>/dev/null || true`])
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function readAccessConfig(container) {
  return parseYaml(readAccessYaml(container)) ?? {};
}

export function writeAccessConfig(container, config) {
  writeAccessYaml(container, stringifyYaml(config));
}

export function upsertRole(config, roleId, role) {
  if (!config.roles || typeof config.roles !== "object") config.roles = {};
  config.roles[roleId] = role;
  return config;
}

export function upsertUser(config, user) {
  if (!Array.isArray(config.users)) config.users = [];
  const index = config.users.findIndex((entry) => entry?.id === user.id);
  if (index >= 0) config.users[index] = user;
  else config.users.push(user);
  return config;
}

export function removeUser(config, userId) {
  if (Array.isArray(config.users)) {
    config.users = config.users.filter((entry) => entry?.id !== userId);
  }
  return config;
}

export function setGlobalDenyTools(config, tools) {
  if (!config.defaults || typeof config.defaults !== "object") config.defaults = {};
  config.defaults.deny_tools = [...new Set((tools ?? []).map((tool) => String(tool).trim()).filter(Boolean))];
  return config;
}

export function setUserEnabled(config, userId, enabled) {
  const user = (config.users ?? []).find((entry) => entry?.id === userId);
  if (!user) return null;
  user.enabled = Boolean(enabled);
  return user;
}

export function setUserRole(config, userId, role) {
  const user = (config.users ?? []).find((entry) => entry?.id === userId);
  if (!user) return null;
  if (role === null || role === undefined) delete user.role;
  else user.role = role;
  return user;
}

export function setUserWorkloadClass(config, userId, workloadClass) {
  const user = (config.users ?? []).find((entry) => entry?.id === userId);
  if (!user) return null;
  if (workloadClass === "integration") user.workloadClass = "integration";
  else delete user.workloadClass;
  return user;
}

export function setUserEvalMark(config, userId, evalMark) {
  const user = (config.users ?? []).find((entry) => entry?.id === userId);
  if (!user || !Array.isArray(user.tokens)) return null;
  for (const token of user.tokens) {
    if (evalMark) token.eval_mark = true;
    else delete token.eval_mark;
  }
  return user;
}

export function committedCaliberSession({
  scopeKey,
  turnId = "fixture-turn",
  generation = 1,
  bindingId = "iqc_v043_binding",
  caliberSnapshot = {
    measures: ["superstore_orders.total_sales"],
    dimensions: ["superstore_orders.order_year"],
    segments: [],
    filterFields: [],
    requireMeasures: []
  },
  boundKey = {
    connectionId: "demo-mysql",
    schema: "dataforai",
    sourceName: "superstore_orders",
    physicalTable: "superstore_orders"
  }
} = {}) {
  const now = new Date().toISOString();
  return {
    scopeKey,
    current: {
      turnId,
      generation,
      commitPhase: "committed",
      bindingId,
      boundKey,
      caliberSnapshot,
      registryGeneration: generation,
      updatedAt: now
    },
    previousCommitted: null,
    historyComplete: true
  };
}

export function inactiveCaliberSession({ scopeKey, turnId = "fixture-turn", generation = 1 } = {}) {
  const now = new Date().toISOString();
  return {
    scopeKey,
    current: {
      turnId,
      generation,
      commitPhase: "committed",
      bindingId: null,
      boundKey: null,
      caliberSnapshot: null,
      registryGeneration: generation,
      updatedAt: now
    },
    previousCommitted: null,
    historyComplete: true
  };
}

export function writeCaliberSession(container, session) {
  const file = caliberSessionPath(session.scopeKey);
  containerWriteText(container, file, `${JSON.stringify(session)}\n`);
  return file;
}

export function readCaliberSession(container, scopeKey) {
  try {
    return JSON.parse(containerReadText(container, caliberSessionPath(scopeKey)));
  } catch {
    return null;
  }
}

export function removeCaliberSession(container, scopeKey) {
  containerRemove(container, caliberSessionPath(scopeKey));
}

export function writeJourney(container, journey) {
  const file = journeyPath(journey.scopeKey);
  containerWriteText(container, file, `${JSON.stringify(journey)}\n`);
  return file;
}

export function readJourney(container, scopeKey) {
  try {
    return JSON.parse(containerReadText(container, journeyPath(scopeKey)));
  } catch {
    return null;
  }
}

export function removeJourney(container, scopeKey) {
  containerRemove(container, journeyPath(scopeKey));
}

export async function ensureAdminSession(webuiUrl, {
  adminId = "iqc_admin",
  displayName = "IQC Admin"
} = {}) {
  const secretsDir = resolveSecretsDir();
  let password = process.env.IQC_ADMIN_PASSWORD?.trim() || "";
  if (!password && secretsDir) {
    try {
      password = (await readFile(path.join(secretsDir, "iqc-admin-password"), "utf8")).trim();
    } catch {
      // Generate a private admin password on first use.
    }
    if (!password) {
      password = randomBytes(24).toString("hex");
      await writeFile(path.join(secretsDir, "iqc-admin-password"), `${password}\n`, { encoding: "utf8", mode: 0o600 });
      await chmod(path.join(secretsDir, "iqc-admin-password"), 0o600);
    }
  }
  if (!password) return { ok: false, error: "admin_password_unavailable" };
  const base = String(webuiUrl).replace(/\/$/, "");
  const login = async () => {
    const res = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ adminId, password }),
      signal: AbortSignal.timeout(10_000)
    });
    const cookie = res.headers.get("set-cookie");
    return res.ok && cookie ? { ok: true, cookie: cookie.split(";")[0] } : { ok: false, status: res.status };
  };
  const first = await login().catch((error) => ({ ok: false, error: String(error) }));
  if (first.ok) return first;
  if (!secretsDir) return { ok: false, error: "secrets_dir_missing" };
  let bootstrapToken;
  try {
    bootstrapToken = (await readFile(path.join(secretsDir, "webui-bootstrap-token"), "utf8")).trim();
  } catch {
    return { ok: false, error: "bootstrap_token_unreadable" };
  }
  const boot = await fetch(`${base}/api/auth/bootstrap`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-lucy-bootstrap-token": bootstrapToken
    },
    body: JSON.stringify({ adminId, displayName, password }),
    signal: AbortSignal.timeout(10_000)
  }).catch((error) => ({ ok: false, status: 0, headers: new Headers(), error: String(error) }));
  const bootCookie = typeof boot.headers?.get === "function" ? boot.headers.get("set-cookie") : null;
  if (boot.ok && bootCookie) return { ok: true, cookie: bootCookie.split(";")[0], bootstrapped: true };
  const retry = await login().catch((error) => ({ ok: false, error: String(error) }));
  return retry.ok ? { ...retry, bootstrapped: true } : retry;
}

export async function getPolicyRuntime(webuiUrl, cookie) {
  const res = await fetch(`${String(webuiUrl).replace(/\/$/, "")}/api/admin/policy-runtime`, {
    headers: cookie ? { cookie } : {},
    signal: AbortSignal.timeout(10_000)
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export function writePublishedCaliberBinding(container, {
  sourceMapVersion,
  bindingId = "iqc_v043_binding",
  triggers = ["IQC-v043-fixture", "IQC01", "IQC02"],
  connectionId = "demo-mysql",
  source = "superstore_orders",
  measures = [`${source}.total_sales`],
  dimensions = [`${source}.order_year`]
} = {}) {
  if (!sourceMapVersion) throw new Error("sourceMapVersion_required");
  const dir = `${IQC_PROJECT_ROOT}/config/caliber-bindings`;
  const filename = `${bindingId}.yaml`;
  containerChown(container, dir);
  const yaml = [
    `bindingId: ${bindingId}`,
    "title: IQC v043 fixture",
    "status: published",
    "triggers:",
    ...triggers.map((trigger) => `  - ${trigger}`),
    `connectionId: ${connectionId}`,
    `source: ${source}`,
    "caliber:",
    "  measures:",
    ...measures.map((value) => `    - ${value}`),
    "  dimensions:",
    ...dimensions.map((value) => `    - ${value}`),
    "  segments: []",
    "  filterFields: []",
    "  requireMeasures:",
    ...measures.map((value) => `    - ${value}`),
    ""
  ].join("\n");
  containerWriteText(container, `${dir}/${filename}`, yaml);
  const files = containerList(container, dir).filter((name) => /\.ya?ml$/i.test(name)).sort();
  const digest = sha256Hex(
    files.map((name) => `${name}:${sha256Hex(containerReadText(container, `${dir}/${name}`))}`).join("\n")
  );
  const now = new Date().toISOString();
  const credential = {
    phase: "committed",
    generation: 1,
    releaseId: "iqc-v043-fixture",
    attemptId: "iqc-v043-fixture-attempt",
    digest,
    sourceMapVersion,
    fileCount: files.length,
    receipts: [{ consumer: "iqc-v043-fixture", digest, fileCount: files.length }],
    preparedAt: now,
    committedAt: now
  };
  containerWriteText(container, `${dir}/.caliber-binding/active-generation.json`, `${JSON.stringify(credential, null, 2)}\n`);
  return { bindingId, filename, digest, sourceMapVersion, fileCount: files.length, credential };
}

export async function publishCaliberBindingAndRestart(container, webuiUrl) {
  const admin = await ensureAdminSession(webuiUrl);
  if (!admin.ok) throw new Error(admin.error ?? `admin_login_${admin.status}`);
  const policy = await getPolicyRuntime(webuiUrl, admin.cookie);
  const sourceMapVersion = policy.json?.data?.sourceMapVersion;
  if (!sourceMapVersion) throw new Error(`source_map_version_missing:${policy.status}`);
  const binding = writePublishedCaliberBinding(container, { sourceMapVersion });
  const restart = await restartLucy(container, webuiUrl, { timeoutMs: 240_000 });
  if (!restart.ok) throw new Error("caliber_binding_restart_not_ready");
  return binding;
}

export function removePublishedCaliberBinding(container, bindingId = "iqc_v043_binding") {
  const dir = `${IQC_PROJECT_ROOT}/config/caliber-bindings`;
  const existed = containerList(container, dir).includes(`${bindingId}.yaml`);
  containerRemove(container, `${dir}/${bindingId}.yaml`);
  containerRemove(container, `${dir}/.caliber-binding/active-generation.json`);
  return existed;
}

export async function removeCaliberBindingAndRestart(container, webuiUrl, bindingId = "iqc_v043_binding") {
  removePublishedCaliberBinding(container, bindingId);
  const restart = await restartLucy(container, webuiUrl, { timeoutMs: 240_000 });
  if (!restart.ok) throw new Error("caliber_binding_removal_restart_not_ready");
}

export async function setGlobalDenyToolsAndRestart(container, webuiUrl, tools) {
  const config = readAccessConfig(container);
  setGlobalDenyTools(config, tools);
  writeAccessConfig(container, config);
  return restartLucy(container, webuiUrl, { timeoutMs: 240_000 });
}

export function backfillTurnCreatedAt(container, turnId, isoTimestamp) {
  dockerExec(container, [
    "node",
    "-e",
    `const D=require("/app/node_modules/better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite");db.prepare("UPDATE conversation_turns SET created_at=? WHERE turn_id=?").run(process.argv[1],process.argv[2]);db.close();`,
    isoTimestamp,
    turnId
  ]);
}

export function insertLegacyTurnWithoutBaseClass(container, {
  turnId,
  sessionId,
  userId,
  questionText = "legacy fixture question",
  createdAt = new Date().toISOString()
}) {
  dockerExec(container, [
    "node",
    "-e",
    `const D=require("/app/node_modules/better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite");db.prepare("INSERT OR REPLACE INTO conversation_turns (turn_id, session_id, user_id, capture_path, question_source, question_text, question_truncated, question_original_length, question_scrub_hits, relation, inquiry_no, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(process.argv[1],process.argv[2],process.argv[3],"param","reported",process.argv[4],0,process.argv[4].length,0,"new",0,process.argv[5]);db.close();`,
    turnId,
    sessionId,
    userId,
    questionText,
    createdAt
  ]);
}
