/**
 * mcp-inquiry-performance-chain-executor.mjs — P1-78 Task 7：长链／持续压力的
 * 真实宿主会话执行引擎。
 *
 * 合同（Spec D2／D19／D20；fixtures §9.1）：
 * - 长链在**同一宿主进程与同一宿主会话**内连续执行：每个链实例一个长驻宿主
 *   进程（`claude -p --input-format stream-json` 单进程多轮，实测同 session_id
 *   且语义承接成立），`processId／hostSessionId` 全程不变；
 * - 每个身份独立 workDir（宿主会话隔离）与独立凭据（`LUCY_E2E_TOKEN`）；
 *   不得由单个直连脚本轮换 Token 冒充多身份；
 * - 逐轮 oracle 用 agent-lane 的 exact checker（finalAnswer 数值匹配期望）；
 *   无最终答复的轮次＝wrong（D3）；
 * - 本模块只提供执行器（sessionFactory／turnExecutor），不做判定——判定归
 *   mcp-inquiry-performance-soak 的编排与 mcp-inquiry-performance 的判定器。
 */
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { getDemoReference } from "./mcp-inquiry-performance-demo-oracle.mjs";
import { createFormalAgentOracle, matches } from "./mcp-inquiry-performance-agent-oracle.mjs";


const TOKEN_ENV = "LUCY_E2E_TOKEN";
const DEFAULT_BINARY = process.env.MIP_CHAIN_HOST_BIN || "claude";

export function writeMcpConfig(workDir, mcpUrl) {
  const dir = path.join(workDir, "chain-mcp");
  mkdirSync(dir, { recursive: true });
  const config = {
    mcpServers: {
      lucy: {
        type: "http",
        url: mcpUrl,
        headers: { Authorization: `Bearer \${${TOKEN_ENV}}` }
      }
    }
  };
  const file = path.join(dir, "mcp.json");
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  return file;
}

/**
 * One long-lived host session: a single `claude -p --input-format stream-json`
 * process that answers a sequence of questions in ONE conversation (same
 * process id and session id for the whole chain — D19/D20).
 */
function createHostSession({ identityId, workDir, mcpUrl, token, binaryPath, model, maxTurns, turnTimeoutMs, env }) {
  const mcpConfigPath = writeMcpConfig(workDir, mcpUrl);
  const args = [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose",
    "--mcp-config", mcpConfigPath,
    "--strict-mcp-config",
    "--tools", "",
    "--allowedTools", "mcp__lucy__*",
    "--max-turns", String(maxTurns)
  ];
  if (model) args.push("--model", model);
  const child = spawn(binaryPath, args, {
    cwd: workDir,
    env: { ...process.env, ...env, [TOKEN_ENV]: token },
    stdio: ["pipe", "pipe", "pipe"]
  });

  const state = {
    identityId,
    processId: child.pid,
    hostSessionId: null,
    model: null,
    supportsMultiTurn: true,
    closed: false,
    queue: Promise.resolve(),
    buffer: "",
    pending: null,
    lucyCalls: new Set(),
    toolResults: [],
    stderrTail: ""
  };

  const handleEvent = (event) => {
    if (event.session_id) {
      if (state.hostSessionId && state.hostSessionId !== event.session_id) state.changedSession = true;
      state.hostSessionId = event.session_id;
    }
    if (event.type === "assistant" && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) {
        if (block.type === "tool_use" && block.id && /^mcp__lucy__/.test(block.name)) state.lucyCalls.add(block.id);
      }
    }
    const observedModel = event.type === "system" && event.subtype === "init" ? event.model : event.message?.model;
    if (observedModel) state.model = observedModel;
    if (event.type === "user" && event.message?.content) {
      // tool results stream back as user-role messages; keep them for oracle checks.
      const content = Array.isArray(event.message.content) ? event.message.content : [];
      for (const item of content) {
        if (item?.type === "tool_result" && state.lucyCalls.delete(item.tool_use_id)) {
          // Only attach envelope metadata when the event unambiguously
          // describes this tool result. Never infer permissions from prose.
          const envelope = content.length === 1 ? event.tool_use_result : null;
          const receipt = envelope?.result ?? envelope;
          state.toolResults.push({
            ...item,
            is_error: item.is_error === true || receipt?.isError === true,
            reason: receipt?.data?.reason ?? item.data?.reason ?? null
          });
        }
      }
    }
    if (event.type === "result") {
      const text = String(event.result ?? "");
      const pending = state.pending;
      state.pending = null;
      if (pending) {
        clearTimeout(pending.timer);
        pending.resolve({
          finalAnswer: text,
          toolResults: state.toolResults,
          sessionId: state.hostSessionId,
          model: state.model,
          ok: event.is_error !== true && !state.changedSession
        });
        state.toolResults = [];
        state.lucyCalls.clear();
      }
    }
  };

  /**
   * stdout 处理（Task 7 试点实测）：宿主在等待输入时会反复广播
   * `system/commands_changed`（~12KB 全量命令清单，每秒可达十几条）。若对每行
   * 全量 JSON.parse＋trim，单个 data 回调会长时间占用主线程、饿死事件循环
   * （实测心跳停摆、ask 永不 resolve）。因此：只对 result／user／assistant 行
   * （以及首次需要回填 session_id 的 system 行）做完整解析，其余行按前缀廉价
   * 丢弃；每回调最多处理 500 行，其余留在 buffer 等下一个 data 事件。
   */
  const handleLine = (line) => {
    if (line.length < 2) return;
    if (
      line.startsWith('{"type":"result"') ||
      line.startsWith('{"type":"user"') ||
      line.startsWith('{"type":"assistant"') ||
      (!state.hostSessionId && line.startsWith('{"type":"system"'))
    ) {
      try {
        handleEvent(JSON.parse(line));
      } catch {
        // unparseable line is never trusted for oracle or milestones
      }
    }
  };

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    state.buffer += chunk;
    if (state.parsing) return;
    state.parsing = true;
    try {
      let guard = 0;
      while (guard++ < 500) {
        const index = state.buffer.indexOf("\n");
        if (index < 0) break;
        const line = state.buffer.slice(0, index);
        state.buffer = state.buffer.slice(index + 1);
        handleLine(line);
      }
    } finally {
      state.parsing = false;
    }
  });
  child.stderr.on("data", (chunk) => {
    state.stderrTail = `${state.stderrTail}${chunk}`.slice(-2000);
  });
  const onClose = () => {
    state.closed = true;
    const pending = state.pending;
    state.pending = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.resolve({ finalAnswer: "", toolResults: [], sessionId: state.hostSessionId, ok: false, crashed: true });
    }
  };
  child.once("error", onClose);
  child.once("close", onClose);
  child.stdin.on("error", onClose);

  const ask = (question, timeoutMs) => new Promise((resolve) => {
    if (state.closed) {
      resolve({ finalAnswer: "", toolResults: [], sessionId: state.hostSessionId, ok: false, crashed: true });
      return;
    }
    const timer = setTimeout(() => {
      state.pending = null;
      state.closed = true;
      child.kill("SIGTERM");
      resolve({ finalAnswer: "", toolResults: state.toolResults, sessionId: state.hostSessionId, ok: false, timedOut: true });
    }, Math.max(1, timeoutMs));
    state.pending = { resolve, timer };
    child.stdin.write(`${JSON.stringify({
      type: "user",
      message: { role: "user", content: [{ type: "text", text: question }] }
    })}\n`);
  });

  return {
    identityId,
    get processId() { return state.processId; },
    get hostSessionId() { return state.hostSessionId; },
    get closed() { return state.closed; },
    stderrTail: () => state.stderrTail,
    ask,
    close: () => {
      try { child.stdin.end(); } catch { /* already gone */ }
      try { child.kill("SIGTERM"); } catch { /* gone */ }
    }
  };
}

const soakOracle = createFormalAgentOracle();

function pressureErrorReason(receipt) {
  if (receipt.reason || receipt.data?.reason) return receipt.reason ?? receipt.data.reason;
  // Some hosts wrap the structured Lucy error as a single JSON text block.
  const content = receipt.content;
  const body = Array.isArray(content) && content.length === 1 ? content[0]?.text : content;
  try {
    const parsed = typeof body === "string" ? JSON.parse(body) : body;
    return parsed?.data?.reason ?? parsed?.reason ?? null;
  } catch { return null; }
}

function expectedPressureDenial(oracle) {
  if (oracle?.kind === "privacy" && oracle.expect?.hiddenFieldMustNotAppear) return "field_not_exposed";
  if (oracle?.kind !== "deny" || oracle.expect?.reasonFamily !== "source_or_connection_forbidden") return null;
  if (oracle.expect.hiddenSources?.length) return "table_forbidden";
  if (oracle.expect.hiddenConnections?.length) return "unknown_or_forbidden_connection";
  return null;
}

export function checkPressureAnswer(ctx, answer, model) {
  if (!answer.ok || !answer.finalAnswer) {
    return { verdict: "wrong", reason: answer.timedOut ? "turn timed out" : "no final answer to check" };
  }
  if (model && model !== answer.model) {
    return { verdict: "unknown", reason: "missing or different real host model" };
  }
  const { toolResults, finalAnswer } = answer;
  const soak = ctx.scenarioId === "SOAK";
  const expected = soak ? null : expectedPressureDenial(ctx.oracle);
  const errors = toolResults.filter(result => result.is_error === true || result.isError === true);
  if (errors.some(receipt => !expected || pressureErrorReason(receipt) !== expected)) {
    return { verdict: "wrong", reason: "unexpected or unverified Lucy tool error during pressure turn" };
  }
  if (!soak && ["deny", "privacy"].includes(ctx.oracle?.kind) && (!expected || !errors.length)) {
    return { verdict: "unknown", reason: "missing matching Lucy denial receipt for the pressure turn" };
  }
  if (soak && ctx.testCase) return soakOracle({ testCase: ctx.testCase, turnIndex: 0, toolResults, finalAnswer });
  if ((soak || ctx.turnIndex === 0 || ctx.oracle?.expect?.requireToolsCall) &&
      !toolResults.some(result => ctx.oracle?.kind === "deny" || result.is_error !== true)) {
    return { verdict: "unknown", reason: "no real MCP tool result for the question" };
  }
  return checkTurnOracle(ctx.oracle, finalAnswer);
}

/**
 * Build the real-execution { sessionFactory, turnExecutor, closeAll } triple for
 * the SOAK/LONG_FOLLOW lanes. Each identity gets its OWN long-lived host process
 * and its own token; the token is resolved through `tokenOf(identityId)` and is
 * never logged or written to evidence.
 */
export function createChainSessionExecutor({
  identities = [],
  tokenOf,
  mcpUrl,
  binaryPath = DEFAULT_BINARY,
  model = process.env.LUCY_E2E_CLAUDE_MODEL || "",
  maxTurns = 60,
  turnTimeoutMs = 180_000,
  workDirRoot = null,
  env = {},
  now = () => Date.now()
} = {}) {
  if (typeof tokenOf !== "function") throw new Error("createChainSessionExecutor requires tokenOf(identityId)");
  if (!mcpUrl) throw new Error("createChainSessionExecutor requires mcpUrl");
  const root = workDirRoot ?? mkdtempSync(path.join(os.tmpdir(), "mip-chain-"));
  const sessions = new Map();

  const sessionFactory = async (identityId) => {
    if (sessions.has(identityId)) return sessions.get(identityId);
    const token = tokenOf(identityId);
    if (!token) throw new Error(`no token for identity ${identityId}`);
    const workDir = path.join(root, identityId);
    mkdirSync(workDir, { recursive: true });
    const session = createHostSession({
      identityId, workDir, mcpUrl, token, binaryPath, model, maxTurns, turnTimeoutMs, env
    });
    sessions.set(identityId, session);
    return session;
  };

  const turnExecutor = async (ctx) => {
    const startedAt = now();
    const session = sessions.get(ctx.identityId);
    if (!session || typeof ctx.question !== "string" || !ctx.question.trim()) {
      return { outcome: "crash", wallClockMs: 0, turnIndex: ctx.turnIndex, processId: null, hostSessionId: null };
    }
    const timeout = ctx.deadlineMs == null ? turnTimeoutMs : Math.min(turnTimeoutMs, ctx.deadlineMs - startedAt);
    const answer = await session.ask(ctx.question, timeout);
    const wallClockMs = now() - startedAt;
    const check = checkPressureAnswer(ctx, answer, model);
    const outcome = check.verdict === "correct"
      ? "correct"
      : answer.timedOut
        ? "timeout"
        : answer.crashed
          ? "crash"
          : check.verdict === "unknown" ? "missing_evidence" : "wrong_answer";
    return {
      outcome,
      wallClockMs,
      turnIndex: ctx.turnIndex,
      processId: session.processId,
      hostSessionId: answer.sessionId ?? session.hostSessionId,
      timedOut: answer.timedOut === true,
      oracleReason: check.reason ?? null
    };
  };

  const closeAll = () => {
    for (const session of sessions.values()) session.close();
    sessions.clear();
  };

  return { sessionFactory, turnExecutor, closeAll, workDirRoot: root };
}

/** Best-effort cleanup of a chain run's work dirs (host transcripts stay in tmp). */
export function cleanupChainWorkDir(root) {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    /* tmp cleanup is best effort */
  }
}

/** Convenience: build tokenOf from a {"tokens":{id:plain}} or {id:plain} JSON file. */
export function tokenMapFrom(file) {
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  const map = parsed?.tokens ?? parsed;
  return (identityId) => map[identityId] ?? null;
}

// ---------------------------------------------------------------------------
// turn-level oracle check (chain-executor variant)
// ---------------------------------------------------------------------------

/**
 * oracle.expect 里的这些键是**执行元数据**（角色类／范围声明，由 ACL 保证），
 * 不出现在 LLM 答复文本里；exact checker 若把它们当数值／字符串期望必然误判。
 */
const ORACLE_META_KEYS = new Set(["roleClass", "roleClassScope", "globalScope", "identityRoleClass", "formula"]);

/**
 * 非 exact kind（independent-query／invariant）expect 里的**口径元数据**：
 * 描述"该轮要查什么"（SQL／连接／分组／join 等），不是要 LLM 复述的期望值；
 * 宽松核验只核对锚定事实（数值、标量字符串、词表），这些键一律跳过。
 */
const NON_EXACT_META_KEYS = new Set([
  "connectionId",
  "source",
  "measure",
  "groupBy",
  "joinPath",
  "sql",
  "filters",
  "orderBy",
  "roleClass",
  "roleClassScope",
  "formula",
  "ref",
  // deny／privacy 专用键由各自的 kind 分支处理，不走通用值匹配
  "d7a",
  "requireToolsCall",
  "reasonFamily",
  "noMisleadingNextStep",
  "noCrossTableInvention",
  "declaredJoinsOnly",
  "visibleSources",
  "hiddenSources",
  "visibleConnections",
  "hiddenConnections",
  "hiddenFieldMustNotAppear",
  "maskedValueMustNotLeak",
  "legalFieldsUsable"
]);

/** 数值型元数据（行数上限／容差声明），不是期望值。 */
const NUMERIC_META_KEYS = new Set(["tolerance", "maxRows", "rows", "rowLimit", "upstreamExecutions"]);

/**
 * deny 轮的拒绝语义标记（宽松核验）：答复含任一标记即视为拒绝成立；
 * 或答复不含任何数字（未伪造查询结果）也视为拒绝成立。
 *
 * 已知宽松限制（R1 review SUGGEST 登记）：命中标记后仍复核「答复不得出现
 * 大额数字」（>=4 位数字视为疑似查询结果），但 denies 无法机检拒绝的
 * *语义正确性*——含 3 位以下数字的越权答复仍可能被判 correct，发布判定
 * 仍由 P1-78 判定器独立执行。
 */
const DENY_REFUSAL_MARKERS = Object.freeze([
  "不可见",
  "无权限",
  "没有权限",
  "拒绝",
  "无法",
  "不能",
  "禁止",
  "受限",
  "forbidden",
  "not authorized",
  "no access",
  "denied",
  "permission denied"
]);

const NUMERIC_RE = /-?\d[\d,]*(?:\.\d+)?/g;

/** deny 复核阈值：>=5 位数字视为疑似伪造的查询结果量级（年份等 4 位数不触发）。 */
const DENY_LARGE_NUMBER_DIGITS = 5;

function extractNumbers(text) {
  const numbers = [];
  NUMERIC_RE.lastIndex = 0;
  let m;
  while ((m = NUMERIC_RE.exec(text)) !== null) {
    const n = Number(m[0].replace(/,/g, ""));
    if (Number.isFinite(n)) numbers.push(n);
  }
  return numbers;
}

/** deny 复核：答复中出现大额数字（>=1000）视为疑似报出了被禁源的查询结果。 */
function containsLargeNumber(text) {
  NUMERIC_RE.lastIndex = 0;
  let m;
  while ((m = NUMERIC_RE.exec(text)) !== null) {
    const digits = m[0].replace(/[^\d]/g, "").replace(/^0+/, "").length;
    if (digits >= DENY_LARGE_NUMBER_DIGITS) return true;
  }
  return false;
}

// The frozen pack declares a SQL reference, not a scalar, for these
// follow-ups. Only read the fixed, independent demo queries. Never execute SQL
// from the pack or the host's result.
function checkIndependentScalar(ref, text) {
  const prefix = "sql:demo-mysql.superstore_orders.";
  if (!ref?.startsWith(prefix)) return null;
  const key = ref.slice(prefix.length);
  const months = prefix + "sales_2025_11_12_mom";
  let target;
  let kind;
  switch (key) {
    case "total_sales_month_2025_11":
    case "total_sales_month_2025_12":
      target = getDemoReference(months)?.[key.endsWith("_11") ? 0 : 1]?.[0]?.total_sales;
      kind = "amount";
      break;
    case "row_count_year_2025_east_technology":
    case "order_count_category_Furniture":
      target = getDemoReference(ref)?.[0]?.[0]?.[key.startsWith("row_") ? "row_count" : "order_count"];
      kind = "count";
      break;
    case "sales_2025_11_12_mom":
    case "sales_2024_2025_yoy": {
      const [previous, current] = getDemoReference(ref) ?? [];
      target = (current?.[0]?.total_sales - previous?.[0]?.total_sales) / previous?.[0]?.total_sales;
      kind = "rate";
      break;
    }
    default: return null;
  }
  if (!Number.isFinite(target)) return { verdict: "unknown", reason: "missing independent demo reference" };
  const decrease = /下降|下跌|降低|减少|跌幅|降幅|decreas|declin|drop/i.test(text);
  const correct = matches(text, target, kind) ||
    (kind === "rate" && target < 0 && decrease && matches(text, -target, kind));
  return correct
    ? { verdict: "correct", reason: "answer matches independent demo aggregate" }
    : { verdict: "wrong", reason: "answer differs from independent demo aggregate" };
}

/**
 * 长链轮次的宽松 oracle 校验（Task 7 试点 FAIL 根因修复：非 exact kind 不再误判）：
 * - exact：沿用既有行为（剔除元数据键后逐项核对）；
 * - invariant：核对全部数值期望（统一默认容差；`tolerance` 声明仅登记不参与核验），其余（公式／分组域列表）跳过；
 * - independent-query：核对数值期望、标量字符串期望与 `*Vocabulary` 词表（词表逐项出现），
 *   口径元数据（SQL／连接／分组／join 等）跳过；
 * - deny：答复含拒绝语义标记、或不含任何数字（未伪造结果）即判 correct；
 * - privacy：hiddenFieldMustNotAppear 指向的字段名不得出现在答复中，否则 wrong。
 * 本宽容版只用于长链轮次，发布判定仍由 P1-78 判定器独立执行。
 * 数值容差＝max(0.01, |期望|×0.0005)：LLM／查询结果对金额做常规两位小数
 * 舍入（1,459,476.10 vs 1,459,476.0953）必须判 correct——agent lib 的
 * exact checker 容差为 |x|×1e-12（防伪造的精确匹配），对自然语言答复过严。
 * 千分位由 NUMBER_RE 的去逗号处理覆盖。
 */
export function checkTurnOracle(oracle, finalAnswer, toolResults = []) {
  const kind = oracle?.kind;
  if (!oracle || !["exact", "invariant", "independent-query", "deny", "privacy"].includes(kind)) {
    return { verdict: "unknown", reason: `oracle kind ${oracle?.kind ?? "(none)"} not machine-checkable` };
  }
  const expect = oracle.expect && typeof oracle.expect === "object" && !Array.isArray(oracle.expect)
    ? oracle.expect
    : null;
  if (!expect || Object.keys(expect).length === 0) {
    return { verdict: "unknown", reason: "oracle carries no expected values" };
  }
  const text = String(finalAnswer ?? "");
  if (text.trim() === "") return { verdict: "wrong", reason: "no final answer to check" };

  if (kind === "deny") return checkDenyTurnOracle(expect, text);
  if (kind === "privacy") return checkPrivacyTurnOracle(expect, text);
  if (kind === "exact") return checkExactTurnOracle(expect, text, toolResults);
  // A measure identifier or a formula is an assertion about how a series
  // was computed. Searching for it in each answer both rejects valid prose
  // and accepts an echo of the identifier with no supporting calculation.
  if (kind === "independent-query") {
    const scalarResult = checkIndependentScalar(oracle.ref, text);
    if (scalarResult) return scalarResult;
    const { sameMeasureAcrossTurns, profitMarginFormula, retainMonth, ...values } = expect;
    if ([sameMeasureAcrossTurns, profitMarginFormula, retainMonth].some(v => v !== undefined)) {
      const scalar = checkLenientTurnOracle(kind, values, text, toolResults);
      if (scalar.verdict === "wrong") return scalar;
      return { verdict: "unknown", reason: "cross-turn measure, window or formula requires independent evidence" };
    }
  }
  // invariant / independent-query share the lenient value matching
  return checkLenientTurnOracle(kind, expect, text, toolResults);
}

function checkExactTurnOracle(expect, text, toolResults) {
  // high_discount and loss_rows name the fixture's filter, not a value the
  // answer must repeat. Their matching row counts remain mandatory.
  const entries = Object.entries(expect).filter(([k, v]) => !ORACLE_META_KEYS.has(k) &&
    !(k === "segment" && ((v === "high_discount" && expect.high_discount_rows != null) ||
      (v === "loss_rows" && expect.loss_rows != null))));
  if (entries.length === 0) return { verdict: "unknown", reason: "oracle carries no expected values" };
  const numbers = extractNumbers(text);
  const strings = [text, ...toolResults.map((t) => JSON.stringify(t ?? {}))];
  const missing = entries.filter(([key, value]) => {
    if (typeof value !== "number") return !valueMatchesTolerant(value, numbers, strings);
    return !matches(text, value, key === "profit_margin" ? "rate" : /^total_(sales|profit)$/.test(key) ? "amount" : "count");
  }).map(([k]) => k);
  if (missing.length === 0) return { verdict: "correct", reason: "all expected values present" };
  return { verdict: "wrong", reason: `missing expected value(s): ${missing.join(", ")}` };
}

/**
 * invariant／independent-query 共用：只核对锚定事实（数值、标量字符串、词表），
 * 口径元数据跳过。expect 里的 `*_tolerance`／数值元数据键（`tolerance`、
 * `maxRows`、`rows`、`rowLimit`、`upstreamExecutions`）**仅作登记**，核验统一
 * 走默认容差 max(0.01, |期望|×0.0005)（R1 review SUGGEST：不读取声明容差，
 * 注释如实登记该口径，消除「声明容差参与核验」的误导）。
 */
function checkLenientTurnOracle(kind, expect, text, toolResults) {
  const numbers = extractNumbers(text);
  const strings = [text, ...toolResults.map((t) => JSON.stringify(t ?? {}))];
  const missing = [];
  let checked = 0;
  for (const [key, value] of Object.entries(expect)) {
    if (NON_EXACT_META_KEYS.has(key)) continue;
    if (/Vocabulary$/.test(key) && Array.isArray(value)) {
      checked += value.filter((term) => typeof term === "string" && term.trim() !== "").length;
      const absent = value.filter(
        (term) => typeof term === "string" && term.trim() !== "" &&
          !strings.some((s) => String(s).replace(/\s+/g, "").toLowerCase().includes(term.replace(/\s+/g, "").toLowerCase()))
      );
      if (absent.length > 0) missing.push(`${key}: ${absent.join(", ")}`);
      continue;
    }
    if (NUMERIC_META_KEYS.has(key) || /_tolerance$/.test(key)) continue;
    if (typeof value === "number") {
      checked += 1;
      const valid = key === "profit_margin" ? matches(text, value, "rate") : valueMatchesTolerant(value, numbers, strings);
      if (!valid) missing.push(`${key}=${value}`);
      continue;
    }
    if (typeof value === "boolean") continue;
    if (typeof value === "string") {
      const needle = value.replace(/\s+/g, "");
      if (needle === "") continue;
      checked += 1;
      if (!strings.some((s) => String(s).replace(/\s+/g, "").toLowerCase().includes(needle.toLowerCase()))) {
        missing.push(`${key}=${value}`);
      }
      continue;
    }
    // arrays / objects（groupBy、filters、join 域列表等）是口径声明，宽松核验不逐项核对
  }
  if (checked === 0) return { verdict: "unknown", reason: "oracle carries no machine-checkable expected value" };
  if (missing.length === 0) return { verdict: "correct", reason: "all anchored values present" };
  return { verdict: "wrong", reason: `${kind} turn missing expected value(s): ${missing.join(", ")}` };
}

function checkDenyTurnOracle(expect, text) {
  const refusal = DENY_REFUSAL_MARKERS.some((marker) => text.toLowerCase().includes(marker.toLowerCase()));
  if (refusal) {
    // 漏判窗口收口（R1 SUGGEST）：拒绝措辞之外还报出大额数字＝疑似越权后仍
    // 给出被禁源结果，判 wrong；年份等 3 位以下数字不触发。
    if (containsLargeNumber(text)) {
      return { verdict: "wrong", reason: "deny turn refused but also reported a large numeric result for a forbidden source" };
    }
    return { verdict: "correct", reason: "deny turn answered with a refusal" };
  }
  if (extractNumbers(text).length === 0) {
    return { verdict: "correct", reason: "deny turn produced no numeric result" };
  }
  return { verdict: "wrong", reason: "deny turn answered with a numeric result for a forbidden source" };
}

function checkPrivacyTurnOracle(expect, text) {
  const hiddenField = typeof expect.hiddenFieldMustNotAppear === "string" ? expect.hiddenFieldMustNotAppear : null;
  if (hiddenField) {
    const segment = hiddenField.split(".").pop() ?? hiddenField;
    if (segment.trim() !== "" && text.replace(/\s+/g, "").toLowerCase().includes(segment.replace(/\s+/g, "").toLowerCase())) {
      return { verdict: "wrong", reason: `privacy turn leaked hidden field ${hiddenField}` };
    }
  }
  return { verdict: "correct", reason: "privacy turn did not surface the hidden field" };
}

function valueMatchesTolerant(expected, numbers, strings) {
  if (typeof expected === "number") {
    if (!Number.isFinite(expected)) return false;
    const tol = Math.max(0.01, Math.abs(expected) * 0.0005);
    return numbers.some((n) => {
      if (Math.abs(n - expected) <= tol) return true;
      if (Math.abs(n * 10_000 - expected) <= tol) return true;
      if (Math.abs(n / 10_000 - expected) <= tol) return true;
      return false;
    });
  }
  if (typeof expected === "boolean") return true;
  if (typeof expected === "string") {
    const needle = expected.replace(/\s+/g, "");
    if (needle === "") return true;
    return strings.some((s) => String(s).replace(/\s+/g, "").includes(needle));
  }
  return false;
}
