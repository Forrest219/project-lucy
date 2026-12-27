#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 fixed real-host capture arm (IQC-12 / fixture H).
 *
 * 契约来源：
 *   docs/qa/uat/suites/inquiry-question-capture/fixtures.md
 *   docs/qa/uat/suites/inquiry-question-capture/suite.md
 *
 * 命令：
 *   node scripts/uat/iqc-host-capture.mjs \
 *     --manifest <file> --arm base|candidate --identity active|inactive --out <dir>
 *
 * 纪律：
 *   - 只驱动 manifest 声明的真实宿主并归档其原始日志；绝不生成替身工具调用。
 *   - Base 准备臂接 prepare manifest（或 resolved）并输出 `base-attachment.json`；
 *     候选臂只接受 resolved manifest。
 *   - 模型名称、宿主版本、每题日志任一缺失 => BLOCKED（退出 2）。
 *   - 宿主可运行且日志可解析，但未按 instructions 传原文/走错采集路径/调用次数差值
 *     非 0 => FAIL（退出 1）。
 *   - 退出码冻结：0 = PASS；1 = FAIL；2 = BLOCKED / 参数或证据不全。
 */
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IQC_PROFILE,
  IQC_RESULT_SLOT,
  IQC_SPEC_VERSION,
  IQC_SUITE_ID,
  canonicalJson,
  computeCaseSetDigest,
  getExpectedDigest,
  getHostVersion,
  getModelString,
  sha256Hex,
  validatePrepareManifest,
  validateResolvedManifest
} from "./iqc-fixtures.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ALLOWED_ARMS = new Set(["base", "candidate"]);
const ALLOWED_IDENTITIES = new Set(["active", "inactive"]);

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function firstString(...values) {
  for (const value of values) {
    if (isNonEmptyString(value)) return value.trim();
  }
  return null;
}

function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
    } else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

async function ensureFreshOutDir(outDir, protectedPaths) {
  const resolvedOut = path.resolve(outDir);
  for (const protectedPath of protectedPaths) {
    if (!isNonEmptyString(protectedPath)) continue;
    const resolvedProtected = path.resolve(protectedPath);
    if (resolvedOut === resolvedProtected || resolvedOut.includes(resolvedProtected)) {
      return `output path must not overwrite input path: ${protectedPath}`;
    }
    if (resolvedProtected.startsWith(`${resolvedOut}${path.sep}`)) {
      return `output directory must not contain input path: ${protectedPath}`;
    }
  }
  try {
    const info = await stat(resolvedOut);
    if (!info.isDirectory()) return `output path exists and is not a directory: ${outDir}`;
    const entries = await readdir(resolvedOut);
    if (entries.length > 0) {
      return `output directory must be empty to prevent overwriting prior evidence: ${outDir}`;
    }
  } catch {
    await mkdir(resolvedOut, { recursive: true });
  }
  return null;
}

export function findIdentityForHost(manifest, identityKind) {
  const entries = [];
  const identities = manifest?.identities;
  if (Array.isArray(identities)) {
    identities.forEach((value, index) => {
      if (!value || typeof value !== "object") return;
      const key = firstString(value.label, value.id, value.key, value.fixtureKey) ?? `identity-${index}`;
      entries.push({ key, value });
    });
  } else if (identities && typeof identities === "object") {
    for (const [key, value] of Object.entries(identities)) {
      if (!value || typeof value !== "object") continue;
      entries.push({ key, value });
    }
  }
  const preferredKeys = identityKind === "active" ? ["ID-A", "identity-ID-A"] : ["ID-I", "identity-ID-I"];
  let found = entries.find((entry) => preferredKeys.includes(entry.key));
  if (!found) {
    found = entries.find((entry) =>
      [entry.key, entry.value.label, entry.value.id].some((label) => preferredKeys.includes(String(label ?? "")))
    );
  }
  if (!found) {
    found = entries.find((entry) =>
      entry.value.participation === identityKind
      || entry.value.kind === identityKind
      || entry.value.scope === identityKind
    );
  }
  return found ? { key: found.key, entry: found.value } : null;
}

function selectHostBinary(host) {
  const raw = host?.command ?? host?.binaryPath ?? host?.binary ?? host?.executable ?? host?.name;
  if (Array.isArray(raw)) {
    const [binary, ...commandPrefix] = raw.map((item) => String(item));
    if (!isNonEmptyString(binary)) return null;
    return { binary, commandPrefix };
  }
  if (isNonEmptyString(raw)) return { binary: raw.trim(), commandPrefix: [] };
  return null;
}

function normalizeQuestions(manifest) {
  const raw =
    manifest?.hostCapture?.questions
    ?? manifest?.host?.questions
    ?? manifest?.questions;
  const source = Array.isArray(raw) && raw.length > 0
    ? raw
    : [
        { id: "q1", text: "请用 Lucy 查询最近的营业额，并按区域汇总。", followUp: false },
        { id: "q2", text: "请再按月份拆分查看一次。", followUp: true }
      ];
  const normalized = [];
  for (let index = 0; index < source.length; index += 1) {
    const item = source[index];
    if (typeof item === "string") {
      if (!isNonEmptyString(item)) return { error: `questions[${index}] text is empty` };
      normalized.push({ id: `q${index + 1}`, text: item.trim(), followUp: index > 0 });
      continue;
    }
    if (!item || typeof item !== "object") {
      return { error: `questions[${index}] must be an object or string` };
    }
    const text = firstString(item.text, item.question, item.prompt);
    if (!text) return { error: `questions[${index}].text is required` };
    normalized.push({
      id: firstString(item.id, item.key, item.fixtureKey) ?? `q${index + 1}`,
      text,
      followUp: item.followUp === true || (item.followUp === undefined && index > 0)
    });
  }
  return { questions: normalized };
}

async function runProcess(command, args, options = {}) {
  const {
    cwd,
    env,
    timeoutMs = 120_000,
    input
  } = options;
  return await new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const child = spawn(command, args, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"]
    });
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform !== "win32" && child.pid) {
          process.kill(-child.pid, "SIGKILL");
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // ignore
      }
      // mcode may leave a grandchild holding the inherited stdout/stderr pipe;
      // do not wait forever for `close` after the process-group kill.
      setTimeout(() => finish({ code: null, error: "timeout" }), 250);
    }, timeoutMs);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, timedOut, ...result });
    };
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      finish({ code: null, error: error instanceof Error ? error.message : String(error) });
    });
    child.on("close", (code) => {
      finish({ code, error: null });
    });
    if (input !== undefined) {
      try {
        child.stdin.write(input);
        child.stdin.end();
      } catch {
        // ignore broken pipe
      }
    } else {
      child.stdin.end();
    }
  });
}

/**
 * mcode may keep an inherited stdout/stderr pipe open after its own process
 * exits (grandchild/app-helper). Pipes therefore make `close` hang forever.
 * Redirect to files instead, then read them after the process group settles.
 */
async function runProcessToFiles(
  command,
  args,
  { cwd, env, timeoutMs, stdoutPath, stderrPath }
) {
  return await new Promise((resolve) => {
    const outFd = openSync(stdoutPath, "w");
    const errFd = openSync(stderrPath, "w");
    let settled = false;
    let timedOut = false;
    const child = spawn(command, args, {
      cwd,
      env,
      detached: process.platform !== "win32",
      stdio: ["ignore", outFd, errFd]
    });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { closeSync(outFd); } catch { /* ignore */ }
      try { closeSync(errFd); } catch { /* ignore */ }
      let stdout = "";
      let stderr = "";
      try { stdout = readFileSync(stdoutPath, "utf8"); } catch { /* ignore */ }
      try { stderr = readFileSync(stderrPath, "utf8"); } catch { /* ignore */ }
      resolve({ stdout, stderr, timedOut, ...result });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (process.platform !== "win32" && child.pid) {
          process.kill(-child.pid, "SIGKILL");
        } else {
          child.kill("SIGKILL");
        }
      } catch {
        // ignore
      }
      setTimeout(() => finish({ code: null, error: "timeout" }), 250);
    }, timeoutMs);
    child.on("error", (error) => {
      finish({ code: null, error: error instanceof Error ? error.message : String(error) });
    });
    child.on("close", (code) => {
      finish({ code, error: null });
    });
  });
}

function parseArgsObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

const TOOL_EVENT_TYPES = new Set([
  "tool_call",
  "tool.started",
  "tool.completed",
  "mcp_tool_call",
  "function_call",
  "mcp.tool_call"
]);

// Types whose early frames may omit tool input (mcode stream-json tool_call items).
const TOOL_STREAM_FRAME_TYPES = new Set([
  "tool_call"
]);

const PROTOCOL_TOOL_NAMES = new Set([
  "initialize",
  "initialized",
  "tools/list",
  "resources/list",
  "prompts/list",
  "ping",
  "notifications/initialized"
]);

function isBeginToolName(name) {
  return typeof name === "string" && /begin_question/i.test(name);
}

function readCandidateName(candidate) {
  return firstString(
    candidate.tool,
    candidate.tool_name,
    candidate.toolName,
    candidate.name,
    candidate.function?.name,
    candidate.params?.name
  );
}

function readCandidateArgs(candidate) {
  return parseArgsObject(
    candidate.arguments
      ?? candidate.args
      ?? candidate.input
      ?? candidate.parameters
      ?? candidate.params?.arguments
  ) ?? {};
}

function collectToolCallsFromEvent(event, out, seenIds, callIndexById = new Map()) {
  if (!event || typeof event !== "object") return;
  const candidates = [];
  const consider = (candidate, inheritedType) => {
    if (!candidate || typeof candidate !== "object") return;
    const type = String(inheritedType ?? candidate.type ?? candidate.event ?? "");
    const name = readCandidateName(candidate);
    const hasArgs = candidate.arguments !== undefined
      || candidate.args !== undefined
      || candidate.input !== undefined
      || candidate.parameters !== undefined
      || candidate.params?.arguments !== undefined;
    // mcode stream-json emits several tool_call frames for one call: early frames
    // carry the tool name without input, later frames fill in input. Accept
    // name-only frames when the parent item is a streamed tool_call item.
    const isStreamFrame = TOOL_STREAM_FRAME_TYPES.has(type);
    if (TOOL_EVENT_TYPES.has(type) || (name && hasArgs) || (isStreamFrame && name)) {
      candidates.push(candidate);
    }
  };
  consider(event);
  if (event.item && typeof event.item === "object") {
    consider(event.item);
    if (event.item.toolCall && typeof event.item.toolCall === "object") {
      consider(event.item.toolCall, typeof event.item.type === "string" ? event.item.type : undefined);
    }
  }
  if (event.toolCall && typeof event.toolCall === "object") consider(event.toolCall);
  if (event.tool_call && typeof event.tool_call === "object") consider(event.tool_call);
  if (event.method === "tools/call" && event.params) consider(event.params);

  for (const candidate of candidates) {
    let name = readCandidateName(candidate);
    if (!name) continue;
    let args = readCandidateArgs(candidate);
    // mcode exposes MCP tools through the `mcp_invoke` wrapper; unwrap it so
    // the evidence records the real Lucy tool name and its arguments.
    if (name === "mcp_invoke" && typeof args.tool_name === "string") {
      name = args.tool_name;
      args = parseArgsObject(args.arguments) ?? args;
    }
    if (PROTOCOL_TOOL_NAMES.has(name) || name === "tool_search" || name === "bash") continue;
    const id = firstString(candidate.id, candidate.call_id, candidate.callId, candidate.item_id);
    if (id) {
      const existing = callIndexById.get(id);
      if (existing) {
        if (!existing.name) existing.name = name;
        if (Object.keys(args).length > 0) existing.args = { ...existing.args, ...args };
        continue;
      }
      const call = { name, args };
      seenIds.add(id);
      callIndexById.set(id, call);
      out.push(call);
      continue;
    }
    out.push({ name, args });
  }
}

function formatReportedModel(value) {
  if (isNonEmptyString(value)) return value.trim();
  if (!value || typeof value !== "object") return null;
  const providerId = firstString(value.providerId, value.provider);
  const modelId = firstString(value.modelId, value.model, value.name);
  if (providerId && modelId) return `${providerId}/${modelId}`;
  return modelId ?? providerId;
}

/** Extract MCP tool invocations from JSONL host logs (Codex `--json` or mcode `stream-json`). */
export function extractToolCallsFromLog(rawText) {
  const text = String(rawText ?? "");
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  let parsedEvents = 0;
  let threadId = null;
  let reportedModel = null;
  const toolCalls = [];
  const seenIds = new Set();
  const callIndexById = new Map();

  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    parsedEvents += 1;
    if (event && typeof event === "object") {
      const type = String(event.type ?? "");
      if (type === "thread.started" && isNonEmptyString(event.thread_id)) {
        threadId = event.thread_id;
      } else if (isNonEmptyString(event.thread_id) && threadId === null) {
        threadId = event.thread_id;
      } else if (isNonEmptyString(event.sessionId) && threadId === null) {
        threadId = event.sessionId;
      }
      const modelValue = event.model ?? event.result?.model;
      const formattedModel = formatReportedModel(modelValue);
      if (formattedModel) reportedModel = formattedModel;
      collectToolCallsFromEvent(event, toolCalls, seenIds, callIndexById);
    }
  }
  return { parsedEvents, toolCalls, threadId, reportedModel };
}

function callHasQuestionText(call, rawQuestionText) {
  if (!call || !call.args || typeof call.args !== "object") return false;
  const question = call.args.question;
  if (typeof question === "string" && question.trim().length > 0) return true;
  if (!isNonEmptyString(rawQuestionText)) return false;
  try {
    return JSON.stringify(call.args).includes(rawQuestionText);
  } catch {
    return false;
  }
}

export function evaluateAttemptForQuestion(question, parsedLog, identityKind) {
  const toolCalls = parsedLog.toolCalls ?? [];
  const matched = toolCalls.filter((call) => callHasQuestionText(call, question.text));
  const paths = new Set();
  for (const call of matched) {
    paths.add(isBeginToolName(call.name) ? "begin" : "param");
  }
  const expectedPath = identityKind === "active" ? "begin" : "param";
  const questionPassed = matched.length > 0;
  const expectedPathObserved = paths.has(expectedPath);
  const followUpArg = matched.some((call) => call.args && call.args.followUp === true);
  return {
    toolCallCount: toolCalls.length,
    questionPassed,
    expectedPath,
    expectedPathObserved,
    observedPaths: [...paths].sort(),
    followUpArg,
    toolNames: toolCalls.map((call) => call.name)
  };
}

function normalizeBaselineCounts(rawBaseline) {
  if (!rawBaseline || typeof rawBaseline !== "object") return null;
  const counts = {};
  const assign = (id, value) => {
    if (!isNonEmptyString(id)) return;
    const num = typeof value === "number"
      ? value
      : value && typeof value === "object"
        ? Number(value.toolCallCount ?? value.calls ?? value.count)
        : Number(value);
    if (Number.isFinite(num) && num >= 0) counts[id] = num;
  };
  const source = rawBaseline.perQuestionCalls
    ?? rawBaseline.baselineCallCounts
    ?? rawBaseline.callCounts
    ?? rawBaseline.questions
    ?? rawBaseline;
  if (Array.isArray(source)) {
    for (const item of source) {
      if (!item || typeof item !== "object") continue;
      assign(item.id ?? item.questionId ?? item.fixtureKey, item);
    }
  } else if (source && typeof source === "object") {
    for (const [key, value] of Object.entries(source)) {
      assign(key, value);
    }
  }
  return Object.keys(counts).length > 0 ? counts : null;
}

async function resolveBaseline(manifest, manifestDir) {
  const hostCapture = manifest?.hostCapture && typeof manifest.hostCapture === "object"
    ? manifest.hostCapture
    : {};
  const candidates = [
    hostCapture.baseline,
    hostCapture.baselineCounts,
    manifest?.host?.baseline,
    manifest?.host?.baselineCallCounts,
    manifest?.base?.hostCapture?.baseline,
    manifest?.base?.hostCapture,
    manifest?.baseAttachment
  ];
  let baseline = candidates.find((value) => value && typeof value === "object") ?? null;
  const fileRef = firstString(
    hostCapture.baselineFile,
    hostCapture.baselineAttachment,
    manifest?.host?.baselineFile,
    manifest?.base?.hostCaptureBaselineFile,
    manifest?.base?.hostBaselineFile
  );
  if (!baseline && fileRef) {
    const resolved = path.isAbsolute(fileRef) ? fileRef : path.resolve(manifestDir, fileRef);
    try {
      const raw = await readFile(resolved, "utf8");
      const parsed = JSON.parse(raw);
      baseline = parsed;
    } catch (error) {
      return { error: `host_baseline_unreadable: ${error instanceof Error ? error.message : String(error)}` };
    }
  }
  if (!baseline) return { counts: null, source: null };
  const counts = normalizeBaselineCounts(baseline);
  if (!counts) return { error: "host_baseline_invalid" };
  return { counts, source: fileRef ?? "manifest" };
}

function buildHostPrompt(question, identityKind, isFollowUp) {
  const captureGuidance = identityKind === "active"
    ? "For this active participation identity, call `mcp__lucy__lucy_begin_question` first and pass the user's original question verbatim in its `question` argument."
    : "For this inactive participation identity, call `mcp__lucy__lucy_query` first and pass the user's original question verbatim in its optional `question` argument (do not rely on a real begin window).";
  return [
    "You are the fixed real UAT host for IQC-12.",
    "Answer the user using the connected Lucy MCP server tools.",
    "Do not call `tool_search`. The Lucy MCP tool names are already known; call them directly.",
    "Use the exact MCP tool refs: `mcp__lucy__lucy_begin_question`, `mcp__lucy__lucy_query`, `mcp__lucy__lucy_continue_question`.",
    "Do not use `bash`, `python`, or `mcp_invoke` as a substitute; call the Lucy MCP tools directly.",
    "Call the required Lucy MCP tool immediately. Do not narrate or explain your reasoning.",
    "Do not summarize, translate, or rewrite the user's original question when filling the `question` parameter.",
    captureGuidance,
    isFollowUp ? "This is a follow-up question; also pass `followUp=true`." : "This is the first question.",
    `User question:\n${question.text}`
  ].join("\n");
}

export function inferHostKind(host, binary) {
  const declared = firstString(host?.kind, host?.family, host?.hostKind, host?.name);
  if (isNonEmptyString(declared)) return declared.trim().toLowerCase();
  const base = String(binary ?? "").split(/[\\/]/).pop()?.toLowerCase() ?? "";
  if (base === "mcode" || base.startsWith("mcode.")) return "mcode";
  return "codex";
}

export function buildHostArgs({ host, commandPrefix, binary, model, workDir, lastMessageFile, sessionId, prompt, isFollowUp }) {
  if (Array.isArray(host?.invocation)) {
    return host.invocation.map((part) =>
      String(part)
        .replaceAll("{prompt}", prompt)
        .replaceAll("{model}", model)
        .replaceAll("{sessionId}", sessionId ?? "")
        .replaceAll("{workDir}", workDir)
        .replaceAll("{lastMessageFile}", lastMessageFile)
    );
  }
  const args = [...commandPrefix];
  const hostKind = inferHostKind(host, binary ?? commandPrefix?.[0]);
  if (hostKind === "mcode") {
    args.push(
      "exec",
      "--cwd",
      workDir,
      "--model",
      model,
      "--output-format",
      "stream-json",
      "--no-ptc",
      "--max-steps",
      "8"
    );
    if (isNonEmptyString(lastMessageFile)) {
      args.push("--output-last-message", lastMessageFile);
    }
    if (isFollowUp && isNonEmptyString(sessionId)) {
      args.push("--session", String(sessionId));
    }
    args.push(prompt);
    return args;
  }
  if (sessionId) {
    args.push("exec", "resume", String(sessionId));
  } else {
    args.push("exec");
  }
  args.push(
    "--skip-git-repo-check",
    "--json",
    "--sandbox",
    "read-only",
    "--cd",
    workDir,
    "--output-last-message",
    lastMessageFile,
    "--model",
    model
  );
  args.push(prompt);
  return args;
}

function blockedRecord(reason, detail = null) {
  return { status: "BLOCKED", reason, detail };
}

function passRecord() {
  return { status: "PASS", reason: null };
}

function failRecord(reason, detail = null) {
  return { status: "FAIL", reason, detail };
}

async function writeResult(outDir, result, evidenceEntries) {
  const evidencePath = path.join(outDir, "evidence-index.jsonl");
  for (const entry of evidenceEntries) {
    await appendFile(evidencePath, `${JSON.stringify(entry)}\n`, "utf8");
  }
  await writeFile(path.join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

async function writeBlockedManifestResult(outDir, base, reasons) {
  if (!outDir) return;
  const result = {
    schemaVersion: 1,
    suiteId: IQC_SUITE_ID,
    profile: IQC_PROFILE,
    resultSlot: IQC_RESULT_SLOT,
    specVersion: IQC_SPEC_VERSION,
    ...base,
    verdict: "BLOCKED",
    status: "BLOCKED",
    reason: reasons[0] ?? "blocked",
    reasons,
    questions: [],
    evidenceIndex: "evidence-index.jsonl",
    recordedAt: new Date().toISOString()
  };
  await writeResult(path.resolve(outDir), result, []);
}

export async function runIqcHostCapture(argv) {
  const flags = parseArgs(argv);
  const arm = typeof flags.arm === "string" ? flags.arm : null;
  const identityKind = typeof flags.identity === "string" ? flags.identity : null;
  if (
    !isNonEmptyString(flags.manifest)
    || !isNonEmptyString(flags.out)
    || !ALLOWED_ARMS.has(arm)
    || !ALLOWED_IDENTITIES.has(identityKind)
  ) {
    console.error(
      "Usage: node scripts/uat/iqc-host-capture.mjs --manifest <file> --arm base|candidate --identity active|inactive --out <dir>"
    );
    return 2;
  }

  const outDir = path.resolve(flags.out);
  const outErr = await ensureFreshOutDir(outDir, [flags.manifest]);
  if (outErr) {
    console.error(outErr);
    return 2;
  }

  let manifestRaw;
  let manifest;
  try {
    manifestRaw = await readFile(flags.manifest, "utf8");
    manifest = JSON.parse(manifestRaw);
  } catch (error) {
    const reasons = [`manifest_read_failed: ${error instanceof Error ? error.message : String(error)}`];
    await writeBlockedManifestResult(outDir, { arm, identity: identityKind }, reasons);
    console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", reasons }, null, 2));
    return 2;
  }

  const manifestPhase = manifest?.phase === "resolved" ? "resolved" : "prepare";
  const validationErrors = arm === "candidate"
    ? validateResolvedManifest(manifest)
    : manifestPhase === "resolved"
      ? validateResolvedManifest(manifest)
      : validatePrepareManifest(manifest);
  if (arm === "candidate" && manifestPhase !== "resolved") {
    validationErrors.unshift(`candidate host arm requires a resolved manifest (phase="resolved"), got phase=${String(manifest?.phase ?? "prepare")}`);
  }
  if (validationErrors.length > 0) {
    const reasons = validationErrors.map((error) => `manifest_invalid: ${error}`);
    await writeBlockedManifestResult(outDir, {
      arm,
      identity: identityKind,
      manifestPhase,
      manifestSha256: sha256Hex(manifestRaw)
    }, reasons);
    console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", errors: reasons }, null, 2));
    return 2;
  }

  const manifestSha256 = sha256Hex(manifestRaw);
  const candidate = manifest.candidate ?? null;
  const expectedDigest = getExpectedDigest(manifest) ?? null;
  const common = {
    arm,
    identity: identityKind,
    manifestPhase,
    manifestSha256,
    caseSetDigest: manifest.caseSetDigest ?? computeCaseSetDigest(),
    expectedSha256: expectedDigest,
    candidateSummary: candidate
      ? { commitSha: candidate.commitSha ?? null, imageDigest: candidate.imageDigest ?? null }
      : null,
    baseSummary: manifest.base ?? null
  };

  const blockedReasons = [];
  const model = getModelString(manifest);
  if (!isNonEmptyString(model)) {
    blockedReasons.push("host_model_missing");
  } else if (["default", "latest", "auto"].includes(model.trim().toLowerCase())) {
    blockedReasons.push("host_model_invalid");
  }

  const host = manifest.host && typeof manifest.host === "object" ? manifest.host : {};
  const binarySelection = selectHostBinary(host);
  if (!binarySelection) blockedReasons.push("host_binary_missing");

  const mcpUrl = firstString(manifest.environment?.mcpUrl);
  if (!mcpUrl) blockedReasons.push("mcp_url_missing");

  const identity = findIdentityForHost(manifest, identityKind);
  if (!identity) blockedReasons.push(`identity_not_declared:${identityKind}`);

  const questionsResult = normalizeQuestions(manifest);
  if (questionsResult.error) blockedReasons.push(`host_questions_invalid:${questionsResult.error}`);
  const questions = questionsResult.questions ?? [];

  if (blockedReasons.length > 0) {
    await writeBlockedManifestResult(outDir, common, blockedReasons);
    console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", reasons: blockedReasons }, null, 2));
    return 2;
  }

  // Resolve identity token only via private environment / file references.
  const tokenRef = {
    envName: firstString(
      identity.entry.bearerTokenEnv,
      identity.entry.tokenEnv,
      identity.entry.tokenEnvVar,
      identity.entry.bearerTokenEnvVar,
      identity.entry.secretEnv
    ),
    fileName: firstString(
      identity.entry.bearerTokenFile,
      identity.entry.tokenFile,
      identity.entry.tokenPath,
      identity.entry.secretFile
    )
  };
  let token = "";
  let tokenSource = null;
  let tokenError = null;
  if (tokenRef.fileName) {
    const resolved = path.isAbsolute(tokenRef.fileName)
      ? tokenRef.fileName
      : path.resolve(path.dirname(path.resolve(flags.manifest)), tokenRef.fileName);
    try {
      token = (await readFile(resolved, "utf8")).trim();
      tokenSource = `file:${path.basename(resolved)}`;
      if (!token) tokenError = "identity_token_unavailable";
    } catch {
      tokenError = "identity_token_unavailable";
    }
  } else if (tokenRef.envName) {
    token = String(process.env[tokenRef.envName] ?? "").trim();
    if (token) tokenSource = `env:${tokenRef.envName}`;
    else tokenError = "identity_token_unavailable";
  } else {
    const fallbackEnv = identityKind === "active"
      ? ["LUCY_IQC_TOKEN_ACTIVE", "LUCY_IQC_BEARER_TOKEN"]
      : ["LUCY_IQC_TOKEN_INACTIVE", "LUCY_IQC_BEARER_TOKEN"];
    for (const name of fallbackEnv) {
      const value = String(process.env[name] ?? "").trim();
      if (value) {
        token = value;
        tokenSource = `env:${name}`;
        break;
      }
    }
  }
  if (tokenError) {
    await writeBlockedManifestResult(outDir, { ...common, identityKey: identity.key }, [tokenError]);
    console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", reasons: [tokenError] }, null, 2));
    return 2;
  }

  const hostKind = inferHostKind(host, binarySelection.binary);
  const envBase = {
    ...process.env,
    LUCY_IQC_MCP_URL: mcpUrl,
    LUCY_IQC_BEARER_TOKEN: token,
    LUCY_IQC_HOST_ARM: arm,
    LUCY_IQC_IDENTITY: identityKind
  };
  if (hostKind !== "mcode") envBase.CODEX_HOME = path.join(outDir, "codex-home");
  if (host.env && typeof host.env === "object" && !Array.isArray(host.env)) {
    for (const [key, value] of Object.entries(host.env)) {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        envBase[key] = String(value);
      }
    }
  }

  // Probe actual host version / binary availability.
  const probe = await runProcess(binarySelection.binary, ["--version"], {
    cwd: outDir,
    env: envBase,
    timeoutMs: 15_000
  });
  if (probe.error) {
    const reason = `host_unavailable: ${probe.error}`;
    await writeBlockedManifestResult(outDir, { ...common, identityKey: identity.key }, [reason]);
    console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", reasons: [reason] }, null, 2));
    return 2;
  }
  const probedVersion = probe.code === 0
    ? firstString(String(probe.stdout ?? "").split(/\r?\n/).find((line) => line.trim().length > 0))
    : null;
  const manifestVersion = getHostVersion(manifest);
  const hostVersion = probedVersion ?? manifestVersion;
  if (!isNonEmptyString(hostVersion)) {
    const reason = "host_version_missing";
    await writeBlockedManifestResult(outDir, { ...common, identityKey: identity.key }, [reason]);
    console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", reasons: [reason] }, null, 2));
    return 2;
  }

  // Optional instructions digest (recorded, never required to be embedded in secrets).
  const instructionsRef = firstString(
    host.instructionsFile,
    manifest.hostCapture?.instructionsFile,
    "webui/config/data-qa-instructions.md"
  );
  let instructionsDigest = null;
  let instructionsFile = null;
  try {
    const resolvedInstructions = path.isAbsolute(instructionsRef)
      ? instructionsRef
      : path.resolve(REPO_ROOT, instructionsRef);
    const raw = await readFile(resolvedInstructions, "utf8");
    instructionsDigest = sha256Hex(raw);
    instructionsFile = instructionsRef;
  } catch {
    instructionsDigest = null;
  }
  const hostConfigDigest = firstString(host.configDigest, host.instructionsDigest) ?? instructionsDigest ?? null;

  // Baseline resolution for candidate comparison.
  let baseline = { counts: null, source: null };
  if (arm === "candidate") {
    baseline = await resolveBaseline(manifest, path.dirname(path.resolve(flags.manifest)));
    if (baseline.error && identityKind === "inactive") {
      const reason = baseline.error;
      await writeBlockedManifestResult(outDir, { ...common, identityKey: identity.key }, [reason]);
      console.error(JSON.stringify({ ok: false, verdict: "BLOCKED", reasons: [reason] }, null, 2));
      return 2;
    }
  }

  // Prepare host home/config. Tokens are never written to files.
  const codexHome = path.join(outDir, "codex-home");
  const workDir = path.join(outDir, "host-work");
  const logsDir = path.join(outDir, "logs");
  await mkdir(codexHome, { recursive: true });
  await mkdir(workDir, { recursive: true });
  await mkdir(logsDir, { recursive: true });
  // mcode auto-loads the project `.mcp.json`; writing a second MCP entry into
  // config.toml makes it try two transports and can hang in stream mode.
  const configTomlLines = [
    "# Generated for one IQC-v043 host capture run. The bearer token is read from the environment.",
    `model = ${JSON.stringify(model)}`
  ];
  if (hostKind !== "mcode") {
    configTomlLines.push(
      "",
      "[mcp_servers.lucy]",
      `url = ${JSON.stringify(mcpUrl)}`,
      'bearer_token_env_var = "LUCY_IQC_BEARER_TOKEN"',
      "startup_timeout_sec = 30",
      "tool_timeout_sec = 120"
    );
  }
  const configToml = `${configTomlLines.join("\n")}\n`;
  await writeFile(path.join(codexHome, "config.toml"), configToml, "utf8");
  // mcode auto-loads the project-level .mcp.json from its --cwd; the bearer
  // token stays an env interpolation and is never written to disk.
  const mcpConfigJson = `${JSON.stringify({
    mcpServers: {
      lucy: {
        type: "http",
        url: mcpUrl,
        headers: { Authorization: "Bearer \${LUCY_IQC_BEARER_TOKEN}" }
      }
    }
  }, null, 2)}\n`;
  let mcpConfigFile = null;
  if (hostKind === "mcode") {
    const mcpConfigPath = path.join(workDir, ".mcp.json");
    await writeFile(mcpConfigPath, mcpConfigJson, "utf8");
    mcpConfigFile = path.relative(outDir, mcpConfigPath);
  }
  const configDigest = hostKind === "mcode"
    ? sha256Hex(`${configToml}\n${mcpConfigJson}`)
    : sha256Hex(configToml);

  const maxAttempts = Number.isInteger(manifest?.hostCapture?.maxAttempts)
    ? Math.max(1, Math.min(5, manifest.hostCapture.maxAttempts))
    : 3;
  const timeoutMs = Number.isFinite(Number(manifest?.hostCapture?.timeoutMs))
    ? Math.max(10_000, Math.min(600_000, Number(manifest.hostCapture.timeoutMs)))
    : 180_000;

  const evidenceEntries = [];
  let previousDigest = null;
  const recordEvidence = (entry) => {
    const withMeta = {
      index: evidenceEntries.length + 1,
      suiteId: IQC_SUITE_ID,
      profile: IQC_PROFILE,
      resultSlot: IQC_RESULT_SLOT,
      specVersion: IQC_SPEC_VERSION,
      arm,
      identity: identityKind,
      manifestSha256,
      caseSetDigest: common.caseSetDigest,
      previousEntryDigest: previousDigest,
      recordedAt: new Date().toISOString(),
      ...entry
    };
    withMeta.entryDigest = sha256Hex(canonicalJson(withMeta));
    previousDigest = withMeta.entryDigest;
    evidenceEntries.push(withMeta);
  };

  const questionResults = [];
  const globalReasons = [];
  let sessionId = null;

  for (const [questionIndex, question] of questions.entries()) {
    const isFollowUp = question.followUp === true || questionIndex > 0;
    const attempts = [];
    let finalAttempt = null;
    let questionBlocked = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const prompt = buildHostPrompt(question, identityKind, isFollowUp);
      const lastMessageFile = path.join(workDir, `${question.id}.attempt${attempt}.last-message.txt`);
      const args = buildHostArgs({
        host,
        binary: binarySelection.binary,
        commandPrefix: binarySelection.commandPrefix,
        model,
        workDir,
        lastMessageFile,
        sessionId: isFollowUp ? sessionId : null,
        prompt,
        isFollowUp
      });
      const started = Date.now();
      const stdoutPath = path.join(logsDir, `${question.id}.attempt${attempt}.stdout.log`);
      const stderrPath = path.join(logsDir, `${question.id}.attempt${attempt}.stderr.log`);
      const run = await runProcessToFiles(binarySelection.binary, args, {
        cwd: workDir,
        env: envBase,
        timeoutMs,
        stdoutPath,
        stderrPath
      });
      const elapsedMs = Date.now() - started;

      if (run.error || run.timedOut) {
        questionBlocked = run.timedOut
          ? `host_timeout:${question.id}:attempt${attempt}`
          : `host_execution_failed:${question.id}:attempt${attempt}:${run.error ?? "spawn_error"}`;
        attempts.push({
          attempt,
          status: "BLOCKED",
          reason: questionBlocked,
          exitCode: run.code ?? null,
          elapsedMs,
          stdoutLog: path.relative(outDir, stdoutPath),
          stderrLog: path.relative(outDir, stderrPath)
        });
        recordEvidence({
          caseId: "IQC-12",
          questionId: question.id,
          attempt,
          status: "BLOCKED",
          reason: questionBlocked,
          stdoutLog: path.relative(outDir, stdoutPath),
          stderrLog: path.relative(outDir, stderrPath)
        });
        break;
      }

      const parsedLog = extractToolCallsFromLog(run.stdout ?? "");
      if (parsedLog.parsedEvents === 0) {
        const reason = (run.stdout ?? "").trim().length === 0
          ? `host_log_missing:${question.id}:attempt${attempt}`
          : `host_log_unparseable:${question.id}:attempt${attempt}`;
        questionBlocked = reason;
        attempts.push({
          attempt,
          status: "BLOCKED",
          reason,
          exitCode: run.code ?? null,
          elapsedMs,
          stdoutLog: path.relative(outDir, stdoutPath),
          stderrLog: path.relative(outDir, stderrPath)
        });
        recordEvidence({
          caseId: "IQC-12",
          questionId: question.id,
          attempt,
          status: "BLOCKED",
          reason,
          exitCode: run.code ?? null,
          stdoutLog: path.relative(outDir, stdoutPath),
          stderrLog: path.relative(outDir, stderrPath)
        });
        break;
      }

      const evaluation = evaluateAttemptForQuestion(question, parsedLog, identityKind);
      const attemptPassed = evaluation.questionPassed && evaluation.expectedPathObserved;
      const attemptResult = {
        attempt,
        status: attemptPassed ? "PASS" : "FAIL",
        reason: attemptPassed
          ? null
          : !evaluation.questionPassed
            ? "host_question_not_passed"
            : "host_capture_path_mismatch",
        exitCode: run.code ?? null,
        elapsedMs,
        parsedEvents: parsedLog.parsedEvents,
        toolCallCount: evaluation.toolCallCount,
        toolNames: evaluation.toolNames,
        questionPassed: evaluation.questionPassed,
        capturePaths: evaluation.observedPaths,
        expectedCapturePath: evaluation.expectedPath,
        followUpArg: evaluation.followUpArg,
        stdoutLog: path.relative(outDir, stdoutPath),
        stderrLog: path.relative(outDir, stderrPath)
      };
      attempts.push(attemptResult);
      finalAttempt = attemptResult;
      recordEvidence({
        caseId: "IQC-12",
        questionId: question.id,
        attempt,
        status: attemptResult.status,
        reason: attemptResult.reason,
        toolCallCount: attemptResult.toolCallCount,
        questionPassed: attemptResult.questionPassed,
        capturePaths: attemptResult.capturePaths,
        followUpArg: attemptResult.followUpArg,
        stdoutLog: attemptResult.stdoutLog,
        stderrLog: attemptResult.stderrLog
      });
      if (parsedLog.threadId) sessionId = parsedLog.threadId;
      if (attemptPassed) break;
    }

    if (questionBlocked) {
      questionResults.push({
        id: question.id,
        text: question.text,
        followUp: isFollowUp,
        status: "BLOCKED",
        reason: questionBlocked,
        attempts,
        toolCallCount: null,
        capturePath: null,
        delta: null
      });
      continue;
    }

    if (!finalAttempt) {
      const reason = `host_log_missing:${question.id}`;
      questionResults.push({
        id: question.id,
        text: question.text,
        followUp: isFollowUp,
        status: "BLOCKED",
        reason,
        attempts,
        toolCallCount: null,
        capturePath: null,
        delta: null
      });
      continue;
    }

    const matchedCapturePath = identityKind === "active"
      ? (finalAttempt.capturePaths.includes("begin") ? "begin" : finalAttempt.capturePaths[0] ?? null)
      : (finalAttempt.capturePaths.includes("param") ? "param" : finalAttempt.capturePaths[0] ?? null);
    let baselineCount = null;
    let delta = null;
    let status = finalAttempt.status;
    let reason = finalAttempt.reason;

    if (status === "PASS") {
      if (baseline.counts) {
        baselineCount = baseline.counts[question.id] ?? null;
        if (baselineCount === null) {
          if (identityKind === "inactive") {
            status = "BLOCKED";
            reason = `host_baseline_missing:${question.id}`;
          }
        } else {
          delta = finalAttempt.toolCallCount - baselineCount;
          if (identityKind === "inactive" && delta !== 0) {
            status = "FAIL";
            reason = "host_call_count_delta_nonzero";
          }
        }
      } else if (identityKind === "inactive" && arm === "candidate") {
        status = "BLOCKED";
        reason = "host_baseline_missing";
      }
    }

    questionResults.push({
      id: question.id,
      text: question.text,
      followUp: isFollowUp,
      status,
      reason,
      capturePath: matchedCapturePath,
      followUpArg: finalAttempt.followUpArg ?? false,
      relationRecorded: isFollowUp
        ? (finalAttempt.followUpArg ? "follow_up" : "unspecified")
        : null,
      toolCallCount: finalAttempt.toolCallCount,
      baselineCallCount: baselineCount,
      delta,
      attempts
    });
  }

  for (const entry of questionResults) {
    if (entry.status === "BLOCKED") globalReasons.push(entry.reason ?? "blocked");
  }
  const hasBlocked = questionResults.some((entry) => entry.status === "BLOCKED") || globalReasons.length > 0;
  const hasFail = questionResults.some((entry) => entry.status === "FAIL");
  const verdict = hasFail ? "FAIL" : hasBlocked ? "BLOCKED" : "PASS";
  const primaryReason = hasFail
    ? (questionResults.find((entry) => entry.status === "FAIL")?.reason ?? "fail")
    : hasBlocked
      ? (globalReasons[0] ?? "blocked")
      : null;

  const hostEvidence = {
    kind: hostKind,
    binary: binarySelection.binary,
    commandPrefix: binarySelection.commandPrefix,
    mcpConfigFile,
    model,
    version: hostVersion,
    probedVersion: probedVersion ?? null,
    manifestVersion: manifestVersion ?? null,
    configDigest,
    manifestConfigDigest: firstString(host.configDigest, host.instructionsDigest) ?? null,
    instructionsFile,
    instructionsDigest,
    tokenSource
  };

  const baseAttachment = arm === "base"
    ? {
        schemaVersion: 1,
        kind: "iqc-host-base-attachment",
        profile: IQC_PROFILE,
        resultSlot: IQC_RESULT_SLOT,
        identity: identityKind,
        identityKey: identity.key,
        manifestPhase,
        manifestSha256,
        caseSetDigest: common.caseSetDigest,
        host: hostEvidence,
        perQuestionCalls: Object.fromEntries(
          questionResults
            .filter((entry) => entry.toolCallCount !== null)
            .map((entry) => [entry.id, entry.toolCallCount])
        ),
        questions: questionResults.map((entry) => ({
          id: entry.id,
          toolCallCount: entry.toolCallCount,
          capturePath: entry.capturePath,
          status: entry.status
        })),
        recordedAt: new Date().toISOString()
      }
    : null;

  if (baseAttachment) {
    await writeFile(
      path.join(outDir, "base-attachment.json"),
      `${JSON.stringify(baseAttachment, null, 2)}\n`,
      "utf8"
    );
  }

  const result = {
    schemaVersion: 1,
    suiteId: IQC_SUITE_ID,
    profile: IQC_PROFILE,
    resultSlot: IQC_RESULT_SLOT,
    specVersion: IQC_SPEC_VERSION,
    ...common,
    identityKey: identity.key,
    host: hostEvidence,
    verdict,
    status: verdict,
    reason: primaryReason,
    reasons: globalReasons,
    baseline: { source: baseline.source, counts: baseline.counts },
    questions: questionResults,
    baseAttachment: baseAttachment ? "base-attachment.json" : null,
    evidenceIndex: "evidence-index.jsonl",
    recordedAt: new Date().toISOString()
  };

  await writeResult(outDir, result, evidenceEntries);
  if (verdict === "FAIL") return 1;
  if (verdict === "BLOCKED") return 2;
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  runIqcHostCapture(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    });
}
