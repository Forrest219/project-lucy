/**
 * REQ-0136 Day-0 AP-00/AP-01 — 容器内脚本构造器（纯字符串，便于静态校验/单测）。
 *
 * 只生成通过 `docker exec -i <container> node -` 执行的 CommonJS 脚本：
 *   - 探活：容器回环每 200 ms 并行探测 livez 与 liveness-progress，3 s 超时；
 *   - 持锁：独立进程对目标库 BEGIN IMMEDIATE，持满 1,550 ms 后 ROLLBACK，
 *     并在持锁期间用第二连接做一次写锁竞争自证（期望 SQLITE_BUSY）；
 *   - 只读快照：WAL / synchronous / 计数 / 预算行 / 投影游标；
 *   - 归属：心跳 PID、/proc 线程列表、双库 FD 持有者、故障开关布尔值。
 *
 * 不读取任何凭据文件或环境文件；不输出业务行内容、SQL 文本、原始标识。
 */

export const KTX_UI_DIR = "/data/lucy/.ktx-ui";
export const DB_PATHS = Object.freeze({
  security: `${KTX_UI_DIR}/security.sqlite`,
  audit: `${KTX_UI_DIR}/audit.sqlite`,
});
export const HEARTBEAT_PATH = `${KTX_UI_DIR}/runtime-heartbeat.json`;
export const SQLITE_MODULE_CANDIDATES = Object.freeze([
  "/app/node_modules/better-sqlite3",
  "/app/webui/node_modules/better-sqlite3",
]);

const LOAD_SQLITE_FN = `
function loadSqlite() {
  const candidates = ${JSON.stringify(SQLITE_MODULE_CANDIDATES)};
  if (process.env.REQ0136_SQLITE_MODULE) candidates.unshift(process.env.REQ0136_SQLITE_MODULE);
  let lastError = null;
  for (const candidate of candidates) {
    try { return require(candidate); } catch (error) { lastError = error; }
  }
  throw lastError || new Error("sqlite_module_missing");
}
`;

const EMIT_FN = `
function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}
`;

/** 容器内时钟采样（用于与宿主校时）。 */
export function buildClockScript() {
  return `'use strict';
process.stdout.write(JSON.stringify({ nowMs: Date.now() }) + "\\n");
`;
}

/**
 * 容器回环并行探活。
 * 输出 NDJSON：probe_start / sample* / probe_end。
 */
export function buildProbeScript({ port, observeMs, intervalMs = 200, timeoutMs = 3000 }) {
  return `'use strict';
const PORT = ${JSON.stringify(port)};
const OBSERVE_MS = ${JSON.stringify(observeMs)};
const INTERVAL_MS = ${JSON.stringify(intervalMs)};
const TIMEOUT_MS = ${JSON.stringify(timeoutMs)};
const BASE = "http://127.0.0.1:" + PORT;
${EMIT_FN}
const startedAtMs = Date.now();
const plannedEndAtMs = startedAtMs + OBSERVE_MS;
emit({ event: "probe_start", startedAtMs, observeMs: OBSERVE_MS, intervalMs: INTERVAL_MS, timeoutMs: TIMEOUT_MS });

let pending = 0;
let tickId = 0;
let stopping = false;

function probeOnce(endpoint, path, tick) {
  pending += 1;
  const startMs = Date.now();
  const startHr = performance.now();
  const finish = (fields) => {
    pending -= 1;
    emit(Object.assign({
      event: "sample",
      tickId: tick,
      endpoint,
      startMs,
      endMs: Date.now(),
      durationMs: Math.round((performance.now() - startHr) * 1000) / 1000,
    }, fields));
  };
  fetch(BASE + path, {
    method: "GET",
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).then(async (res) => {
    let status = res.status;
    let ok = false;
    try {
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { json = null; }
      if (endpoint === "livez") ok = status === 200 && Boolean(json) && json.ok === true;
      else ok = status === 200 && Boolean(json) && typeof json.processGeneration === "number";
    } catch {
      ok = false;
    }
    finish({ status, ok, error: null });
  }).catch((error) => {
    const name = error && error.name ? String(error.name) : "fetch_error";
    finish({ status: 0, ok: false, error: name === "TimeoutError" || /abort/i.test(name) ? "timeout" : "fetch_error" });
  });
}

function launchTick() {
  const tick = tickId;
  tickId += 1;
  probeOnce("livez", "/api/livez", tick);
  probeOnce("liveness-progress", "/api/internal/liveness-progress", tick);
}

launchTick();
const timer = setInterval(() => {
  if (Date.now() >= plannedEndAtMs) {
    clearInterval(timer);
    stopping = true;
    drain();
    return;
  }
  launchTick();
}, INTERVAL_MS);

function drain() {
  const waitStartMs = Date.now();
  const check = setInterval(() => {
    if (pending <= 0 || Date.now() - waitStartMs >= TIMEOUT_MS + 500) {
      clearInterval(check);
      emit({
        event: "probe_end",
        startedAtMs,
        plannedEndAtMs,
        endedAtMs: Date.now(),
        ticks: tickId,
        pending,
        stopping,
      });
      process.exit(0);
    }
  }, 25);
}
`;
}

/**
 * 持锁进程：BEGIN IMMEDIATE → 第二连接竞争自证 → 持满 holdMs → ROLLBACK。
 * 输出 NDJSON：lock_acquired / lock_released 或 lock_failed / lock_rollback_failed。
 */
export function buildLockHolderScript({ dbPath, dbKey, holdMs, contentionBusyMs = 120 }) {
  return `'use strict';
const fs = require("fs");
${LOAD_SQLITE_FN}
${EMIT_FN}
const DB_PATH = ${JSON.stringify(dbPath)};
const DB_KEY = ${JSON.stringify(dbKey)};
const HOLD_MS = ${JSON.stringify(holdMs)};
const CONTENTION_BUSY_MS = ${JSON.stringify(contentionBusyMs)};

function closeQuietly(db) {
  try { if (db) db.close(); } catch {}
}

(async () => {
  if (!fs.existsSync(DB_PATH)) {
    emit({ event: "lock_failed", dbKey: DB_KEY, reason: "db_missing" });
    process.exit(3);
    return;
  }
  let Database;
  try {
    Database = loadSqlite();
  } catch {
    emit({ event: "lock_failed", dbKey: DB_KEY, reason: "sqlite_module_missing" });
    process.exit(3);
    return;
  }
  let db = null;
  try {
    db = new Database(DB_PATH, { timeout: 5000 });
    db.pragma("busy_timeout = 5000");
    db.exec("BEGIN IMMEDIATE");
    const acquiredAtMs = Date.now();

    let contention = { busy: false, elapsedMs: null, code: null };
    let probe = null;
    try {
      probe = new Database(DB_PATH, { timeout: CONTENTION_BUSY_MS });
      probe.pragma("busy_timeout = " + CONTENTION_BUSY_MS);
      const probeStart = Date.now();
      try {
        probe.exec("BEGIN IMMEDIATE");
        probe.exec("ROLLBACK");
        contention = { busy: false, elapsedMs: Date.now() - probeStart, code: null };
      } catch (error) {
        const rawCode = String((error && error.code) || "");
        const rawMessage = String((error && error.message) || "");
        const busy = rawCode === "SQLITE_BUSY" || rawCode === "SQLITE_LOCKED" || /database is locked/i.test(rawMessage);
        contention = {
          busy,
          elapsedMs: Date.now() - probeStart,
          code: busy ? "SQLITE_BUSY" : (rawCode || "contention_probe_failed"),
        };
      }
    } catch {
      contention = { busy: false, elapsedMs: null, code: "contention_probe_open_failed" };
    } finally {
      closeQuietly(probe);
    }

    emit({ event: "lock_acquired", dbKey: DB_KEY, acquiredAtMs, contention });

    const elapsedSoFar = Date.now() - acquiredAtMs;
    const remaining = Math.max(0, HOLD_MS - elapsedSoFar);
    await new Promise((resolve) => setTimeout(resolve, remaining));

    const releasedAtMs = Date.now();
    let rolledBack = false;
    try {
      db.exec("ROLLBACK");
      rolledBack = true;
    } catch (error) {
      emit({ event: "lock_rollback_failed", dbKey: DB_KEY, code: String((error && error.code) || "rollback_failed") });
    }
    emit({
      event: "lock_released",
      dbKey: DB_KEY,
      acquiredAtMs,
      releasedAtMs,
      heldMs: releasedAtMs - acquiredAtMs,
      requestedHoldMs: HOLD_MS,
      rolledBack,
    });
    closeQuietly(db);
    process.exit(rolledBack ? 0 : 4);
  } catch (error) {
    try { if (db) db.exec("ROLLBACK"); } catch {}
    closeQuietly(db);
    emit({ event: "lock_failed", dbKey: DB_KEY, reason: String((error && error.code) || "begin_failed") });
    process.exit(3);
  }
})().catch(() => {
  emit({ event: "lock_failed", dbKey: DB_KEY, reason: "unexpected_holder_error" });
  process.exit(3);
});
`;
}

/** 解除注入后验证写锁确已释放：短等待后 BEGIN IMMEDIATE + ROLLBACK。 */
export function buildLockClearScript({ dbPath, busyMs = 1500 }) {
  return `'use strict';
const fs = require("fs");
${LOAD_SQLITE_FN}
${EMIT_FN}
const DB_PATH = ${JSON.stringify(dbPath)};
const BUSY_MS = ${JSON.stringify(busyMs)};
if (!fs.existsSync(DB_PATH)) {
  emit({ acquired: false, elapsedMs: null, code: "db_missing" });
  process.exit(0);
}
let db = null;
try {
  const Database = loadSqlite();
  db = new Database(DB_PATH, { timeout: BUSY_MS });
  db.pragma("busy_timeout = " + BUSY_MS);
  const startedAtMs = Date.now();
  try {
    db.exec("BEGIN IMMEDIATE");
    const elapsedMs = Date.now() - startedAtMs;
    db.exec("ROLLBACK");
    emit({ acquired: true, elapsedMs, code: null });
  } catch (error) {
    emit({
      acquired: false,
      elapsedMs: Date.now() - startedAtMs,
      code: String((error && error.code) || "begin_failed"),
    });
  }
} catch (error) {
  emit({ acquired: false, elapsedMs: null, code: String((error && error.code) || "open_failed") });
} finally {
  try { if (db) db.close(); } catch {}
}
`;
}

/**
 * 只读双库快照：文件属性、WAL/synchronous、关键表计数/水位、投影游标。
 * 不包含业务行内容或 SQL 文本。
 */
export function buildSnapshotScript({ securityPath, auditPath }) {
  return `'use strict';
const fs = require("fs");
${LOAD_SQLITE_FN}
const SECURITY_PATH = ${JSON.stringify(securityPath)};
const AUDIT_PATH = ${JSON.stringify(auditPath)};

function fileInfo(filePath) {
  const info = { exists: false, writable: false, mode: null, uid: null, gid: null, sizeBytes: null };
  try {
    const stat = fs.statSync(filePath);
    info.exists = stat.isFile();
    info.mode = (stat.mode & 511).toString(8);
    info.uid = stat.uid;
    info.gid = stat.gid;
    info.sizeBytes = stat.size;
    try { fs.accessSync(filePath, fs.constants.W_OK); info.writable = true; } catch { info.writable = false; }
  } catch {
    info.exists = false;
  }
  return info;
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function openReadonly(Database, filePath) {
  const db = new Database(filePath, { readonly: true, fileMustExist: true, timeout: 1500 });
  db.pragma("busy_timeout = 1500");
  return db;
}

function readSecurity(Database) {
  const info = fileInfo(SECURITY_PATH);
  const out = {
    exists: info.exists, writable: info.writable, mode: info.mode, uid: info.uid, gid: info.gid, sizeBytes: info.sizeBytes,
    journalMode: null, synchronous: null,
    tables: { security_events: false, projection_cursors: false, pending_operations: false, schema_meta: false },
    counts: { securityEvents: null, projectionCursors: null, pendingOperations: null },
    error: null,
  };
  if (!info.exists) return out;
  let db = null;
  try {
    db = openReadonly(Database, SECURITY_PATH);
    out.journalMode = String(db.pragma("journal_mode", { simple: true }) || "").toLowerCase();
    out.synchronous = num(db.pragma("synchronous", { simple: true }));
    for (const name of Object.keys(out.tables)) out.tables[name] = tableExists(db, name);
    if (out.tables.security_events) {
      const row = db.prepare("SELECT COUNT(*) AS count, COALESCE(MAX(seq), 0) AS maxSeq FROM security_events").get();
      out.counts.securityEvents = { count: num(row.count), maxSeq: num(row.maxSeq) };
    }
    if (out.tables.projection_cursors) {
      out.counts.projectionCursors = db.prepare("SELECT projector, last_seq AS lastSeq FROM projection_cursors ORDER BY projector").all()
        .map((row) => ({ projector: String(row.projector), lastSeq: num(row.lastSeq) }));
    }
    if (out.tables.pending_operations) {
      const row = db.prepare("SELECT COUNT(*) AS count FROM pending_operations").get();
      out.counts.pendingOperations = { count: num(row.count) };
    }
  } catch (error) {
    out.error = String((error && error.code) || "security_snapshot_failed");
  } finally {
    try { if (db) db.close(); } catch {}
  }
  return out;
}

function readAudit(Database) {
  const info = fileInfo(AUDIT_PATH);
  const out = {
    exists: info.exists, writable: info.writable, mode: info.mode, uid: info.uid, gid: info.gid, sizeBytes: info.sizeBytes,
    journalMode: null, synchronous: null,
    tables: { access_log: false, question_budget_state: false, question_budget_idempotency: false, trace_events: false },
    counts: { accessLog: null, questionBudgetState: null, questionBudgetIdempotency: null, traceEvents: null },
    error: null,
  };
  if (!info.exists) return out;
  let db = null;
  try {
    db = openReadonly(Database, AUDIT_PATH);
    out.journalMode = String(db.pragma("journal_mode", { simple: true }) || "").toLowerCase();
    out.synchronous = num(db.pragma("synchronous", { simple: true }));
    for (const name of Object.keys(out.tables)) out.tables[name] = tableExists(db, name);
    if (out.tables.access_log) {
      const row = db.prepare("SELECT COUNT(*) AS count, COALESCE(MAX(id), 0) AS maxId FROM access_log").get();
      out.counts.accessLog = { count: num(row.count), maxId: num(row.maxId) };
    }
    if (out.tables.question_budget_state) {
      const row = db.prepare("SELECT COUNT(*) AS rows, COALESCE(MAX(updated_at), 0) AS maxUpdatedAt, COALESCE(SUM(calls), 0) AS callsSum, COALESCE(SUM(attempts), 0) AS attemptsSum FROM question_budget_state").get();
      out.counts.questionBudgetState = {
        rows: num(row.rows),
        maxUpdatedAt: num(row.maxUpdatedAt),
        callsSum: num(row.callsSum),
        attemptsSum: num(row.attemptsSum),
      };
    }
    if (out.tables.question_budget_idempotency) {
      const row = db.prepare("SELECT COUNT(*) AS count FROM question_budget_idempotency").get();
      out.counts.questionBudgetIdempotency = { count: num(row.count) };
    }
    if (out.tables.trace_events) {
      const row = db.prepare("SELECT COUNT(*) AS count FROM trace_events").get();
      out.counts.traceEvents = { count: num(row.count) };
    }
  } catch (error) {
    out.error = String((error && error.code) || "audit_snapshot_failed");
  } finally {
    try { if (db) db.close(); } catch {}
  }
  return out;
}

let Database = null;
const result = {
  ok: false,
  security: null,
  audit: null,
  recon: {
    readable: false,
    requiredTablesPresent: false,
    securityMaxSeq: null,
    projectionCursorMax: null,
    projectionLag: null,
    cursorAheadOfSource: null,
    budgetRowsReadable: false,
    errors: [],
  },
  error: null,
};
try {
  Database = loadSqlite();
} catch (error) {
  result.error = "sqlite_module_missing";
  result.security = { exists: fileInfo(SECURITY_PATH).exists, error: "sqlite_module_missing" };
  result.audit = { exists: fileInfo(AUDIT_PATH).exists, error: "sqlite_module_missing" };
  process.stdout.write(JSON.stringify(result) + "\\n");
  process.exit(0);
}

result.security = readSecurity(Database);
result.audit = readAudit(Database);

const secTables = result.security.tables || {};
const audTables = result.audit.tables || {};
const requiredSecurityTables = ["security_events", "projection_cursors", "pending_operations"];
const requiredAuditTables = ["access_log", "question_budget_state", "question_budget_idempotency"];
result.recon.requiredTablesPresent = requiredSecurityTables.every((name) => secTables[name] === true)
  && requiredAuditTables.every((name) => audTables[name] === true);
if (result.security.error) result.recon.errors.push("security:" + result.security.error);
if (result.audit.error) result.recon.errors.push("audit:" + result.audit.error);
const securityEvents = result.security.counts && result.security.counts.securityEvents;
const cursors = result.security.counts && result.security.counts.projectionCursors;
result.recon.securityMaxSeq = securityEvents ? securityEvents.maxSeq : null;
if (Array.isArray(cursors)) {
  const values = cursors.map((row) => row.lastSeq).filter((value) => Number.isFinite(value));
  result.recon.projectionCursorMax = values.length ? Math.max(...values) : 0;
  if (Number.isFinite(result.recon.securityMaxSeq)) {
    result.recon.projectionLag = result.recon.securityMaxSeq - result.recon.projectionCursorMax;
    result.recon.cursorAheadOfSource = result.recon.projectionCursorMax > result.recon.securityMaxSeq;
  }
} else {
  result.recon.projectionCursorMax = null;
  result.recon.projectionLag = null;
  result.recon.cursorAheadOfSource = null;
}
result.recon.budgetRowsReadable = audTables.question_budget_state === true
  && Boolean(result.audit.counts && result.audit.counts.questionBudgetState)
  && !result.audit.error;
result.recon.readable = result.security.exists === true && result.audit.exists === true
  && !result.security.error && !result.audit.error
  && result.recon.requiredTablesPresent === true;
result.ok = result.recon.readable;

process.stdout.write(JSON.stringify(result) + "\\n");
`;
}

/**
 * 实际进程/线程/句柄/故障开关归属（只读 /proc 与心跳文件）。
 * 仅输出布尔值、计数、线程名、PID；绝不输出环境变量值。
 */
export function buildOwnershipScript({ securityPath, auditPath, heartbeatPath }) {
  return `'use strict';
const fs = require("fs");
${EMIT_FN}
const SECURITY_PATH = ${JSON.stringify(securityPath)};
const AUDIT_PATH = ${JSON.stringify(auditPath)};
const HEARTBEAT_PATH = ${JSON.stringify(heartbeatPath)};
const FORBIDDEN_KEYS = ["LUCY_AUDIT_TEST_FAULTS", "LUCY_IOR_UAT_FIXTURES", "LUCY_OPS_STEP_UAT"];

let heartbeat = null;
try {
  const parsed = JSON.parse(fs.readFileSync(HEARTBEAT_PATH, "utf8"));
  if (parsed && typeof parsed === "object") {
    heartbeat = {
      pid: Number.isInteger(parsed.pid) ? parsed.pid : null,
      processRunId: typeof parsed.processRunId === "string" && parsed.processRunId.trim() ? parsed.processRunId.trim() : null,
      generation: Number.isInteger(parsed.generation) ? parsed.generation : null,
      startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      cleanExit: parsed.cleanExit === true,
    };
  }
} catch {
  heartbeat = null;
}

const pid = heartbeat && Number.isInteger(heartbeat.pid) ? heartbeat.pid : null;
const threadNames = {};
let threadCount = 0;
if (pid && pid > 0) {
  try {
    for (const tid of fs.readdirSync("/proc/" + pid + "/task")) {
      threadCount += 1;
      try {
        const comm = fs.readFileSync("/proc/" + pid + "/task/" + tid + "/comm", "utf8").trim();
        if (comm) threadNames[comm] = (threadNames[comm] || 0) + 1;
      } catch {}
    }
  } catch {}
}

function holdersFor(targetPath) {
  const seen = new Set();
  const list = [];
  let procNames = [];
  try { procNames = fs.readdirSync("/proc"); } catch { return list; }
  for (const procName of procNames) {
    if (!/^\\d+$/.test(procName)) continue;
    const holderPid = Number(procName);
    let comm = "";
    try { comm = fs.readFileSync("/proc/" + procName + "/comm", "utf8").trim(); } catch {}
    let fds = [];
    try { fds = fs.readdirSync("/proc/" + procName + "/fd"); } catch { continue; }
    for (const fd of fds) {
      let link = "";
      try { link = fs.readlinkSync("/proc/" + procName + "/fd/" + fd); } catch { continue; }
      const normalized = link.endsWith(" (deleted)") ? link.slice(0, -10) : link;
      if (normalized === targetPath || normalized === targetPath + "-wal" || normalized === targetPath + "-shm") {
        if (!seen.has(holderPid)) {
          seen.add(holderPid);
          list.push({ pid: holderPid, comm: comm || "unknown", isApp: pid !== null && holderPid === pid });
        }
        break;
      }
    }
  }
  return list;
}

const securityHolders = holdersFor(SECURITY_PATH);
const auditHolders = holdersFor(AUDIT_PATH);

let envChecked = false;
const faultEnv = {};
if (pid && pid > 0) {
  try {
    const raw = fs.readFileSync("/proc/" + pid + "/environ", "utf8");
    envChecked = true;
    for (const item of raw.split("\\0")) {
      const idx = item.indexOf("=");
      if (idx <= 0) continue;
      const key = item.slice(0, idx);
      const value = item.slice(idx + 1);
      if (FORBIDDEN_KEYS.includes(key) || /FAULT|INJECT/i.test(key)) {
        faultEnv[key] = value === "1" || /^(true|on|yes)$/i.test(value);
      }
    }
  } catch {
    envChecked = false;
  }
}
const forbiddenEnabled = Object.entries(faultEnv).filter(([, enabled]) => enabled === true).map(([key]) => key);

const otherHolderPids = Array.from(new Set([
  ...securityHolders.filter((row) => !row.isApp).map((row) => row.pid),
  ...auditHolders.filter((row) => !row.isApp).map((row) => row.pid),
]))

emit({
  heartbeat,
  threads: { count: threadCount, names: threadNames },
  holders: { security: securityHolders, audit: auditHolders },
  appHoldsSecurity: securityHolders.some((row) => row.isApp),
  appHoldsAudit: auditHolders.some((row) => row.isApp),
  otherHolderPids,
  faultSwitches: { checked: envChecked, enabled: forbiddenEnabled, observedKeys: Object.keys(faultEnv).sort() },
});
`;
}

/** 从 stdout 取最后一个可解析 JSON 行。 */
export function lastJsonLine(stdout) {
  const lines = String(stdout || "").trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(lines[i]); } catch { /* 继续 */ }
  }
  return null;
}
