#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 fixture control primitives.
 *
 * These helpers only touch the isolated UAT stack named by the run manifest.
 * They never read or write production data, and tokens are never written into
 * evidence. The module deliberately keeps the on-disk shapes small and
 * explicit so the fixture is reviewable independently of the product code.
 */
import { createHash } from "node:crypto";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import {
  dockerExec,
  readAccessYaml,
  restartLucy,
  writeAccessYaml
} from "./iqc-driver-lib.mjs";

export const IQC_PROJECT_ROOT = "/data/lucy";
export const IQC_CALIBER_SESSION_DIR = `${IQC_PROJECT_ROOT}/.ktx-ui/caliber-binding/sessions`;
export const IQC_JOURNEY_DIR = `${IQC_PROJECT_ROOT}/.ktx-ui/source-ambiguity/journeys`;

export function sha256Short(value) {
  return createHash("sha256").update(String(value), "utf8").digest("hex").slice(0, 32);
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
    `const D=require("/app/node_modules/better-sqlite3");const db=new D("/data/lucy/.ktx-ui/audit.sqlite");db.prepare("INSERT INTO conversation_turns (turn_id, session_id, user_id, capture_path, question_source, question_text, question_truncated, question_original_length, question_scrub_hits, relation, inquiry_no, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(process.argv[1],process.argv[2],process.argv[3],"param","reported",process.argv[4],0,process.argv[4].length,0,"new",0,process.argv[5]);db.close();`,
    turnId,
    sessionId,
    userId,
    questionText,
    createdAt
  ]);
}
