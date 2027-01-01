// REQ-0401 设计系统临时决策：Git 差分（历史前缀、重放、引用直接有效）与总入口。
// 静态结构 / 字段 / 引用 / 当日期限由 design-decision-records.mjs 的 parseRecords 负责，本文件不重复实现。
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { parseRecords } from "./design-decision-records.mjs";

const GOVERNANCE_PATH = "webui/docs/design-system/99-governance.md";
const RULE = "ds-td-expiry";
const TERMINAL_ACTIONS = new Set(["升格", "修订后升格", "被替代", "废止"]);
const DELAY_ACTION = "延期";
const DASH = /^[—\-–]+$/;

// 旧格式（新表出现前）99-governance.md 全文的冻结 sha256 摘要，仅用于历史快照。
const LEGACY_GOVERNANCE_SHA256 = "37a6f290544aaa43c725ae46f10bef8b777f4191e2e2d7e222c1087168a967c2";

function isLegacyGovernanceText(text) {
  if (typeof text !== "string") return false;
  return createHash("sha256").update(text, "utf8").digest("hex") === LEGACY_GOVERNANCE_SHA256;
}

// ---------- git 基础 ----------

const GIT_ENV_TO_STRIP = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_NAMESPACE",
  "GIT_PREFIX",
  "GIT_CEILING_DIRECTORIES",
  "GIT_DISCOVERY_ACROSS_FILESYSTEM"
];

function git(root, args) {
  try {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" };
    for (const key of GIT_ENV_TO_STRIP) delete env[key];
    const stdout = execFileSync("git", ["-C", root, ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 32 * 1024 * 1024,
      env
    });
    return { ok: true, stdout };
  } catch (error) {
    return { ok: false, stdout: "", stderr: error?.stderr ? String(error.stderr) : String(error?.message ?? error) };
  }
}

function isGitRepo(root) {
  return git(root, ["rev-parse", "--git-dir"]).ok;
}

function verifyCommit(root, ref) {
  if (typeof ref !== "string") return null;
  const value = ref.trim();
  if (!value || value.startsWith("-")) return null;
  const res = git(root, ["rev-parse", "--verify", "--quiet", `${value}^{commit}`]);
  if (!res.ok) return null;
  const sha = res.stdout.trim();
  return /^[0-9a-f]{7,64}$/i.test(sha) ? sha : null;
}

function gitShow(root, sha, relPath) {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\0")) return null;
  const clean = relPath.replace(/^\.\//, "");
  if (clean.startsWith("/") || clean.split("/").includes("..")) return null;
  const res = git(root, ["show", `${sha}:${clean}`]);
  return res.ok ? res.stdout : null;
}

function commitParents(root, sha) {
  const res = git(root, ["rev-list", "--parents", "-n", "1", sha]);
  if (!res.ok) return null;
  const parts = res.stdout.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return null;
  return parts.slice(1);
}

function firstParent(root, sha) {
  const parents = commitParents(root, sha);
  return parents && parents.length >= 1 ? parents[0] : null;
}

function mergeBase(root, a, b) {
  const res = git(root, ["merge-base", a, b]);
  if (!res.ok) return null;
  const out = res.stdout.trim().split(/\s+/)[0];
  return out && /^[0-9a-f]{7,64}$/i.test(out) ? out : null;
}

const SHA_RE = /^[0-9a-f]{7,64}$/i;

// base..head 的第一父链（含两端）；base 不在第一父链上返回 null。
function firstParentChain(root, base, head) {
  if (base === head) return [base];
  if (!git(root, ["merge-base", "--is-ancestor", base, head]).ok) return null;
  const res = git(root, ["rev-list", "--first-parent", "--parents", head, `^${base}`]);
  if (!res.ok) return null;
  const lines = res.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const shas = [];
  let prevFirstParent = null;
  for (const line of lines) {
    const parts = line.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return null;
    const sha = parts[0];
    const first = parts[1];
    if (!SHA_RE.test(sha) || !SHA_RE.test(first)) return null;
    if (prevFirstParent !== null && sha !== prevFirstParent) return null;
    shas.push(sha);
    prevFirstParent = first;
  }
  if (prevFirstParent !== base) return null;
  shas.reverse();
  return [base, ...shas];
}

// 候选第一父链上最靠近候选（HEAD）且已包含 ancestor 的合并提交；找不到返回 null。
function findSyncedMerge(root, ancestor, candidate) {
  if (!git(root, ["merge-base", "--is-ancestor", ancestor, candidate]).ok) return null;
  if (ancestor === candidate) {
    const parents = commitParents(root, candidate);
    return parents && parents.length >= 2 ? candidate : null;
  }
  const res = git(root, ["rev-list", "--first-parent", "--merges", "--max-count=1", candidate, `^${ancestor}`]);
  if (!res.ok) return null;
  const sha = res.stdout.trim().split(/\s+/)[0];
  if (!sha || !SHA_RE.test(sha)) return null;
  if (!git(root, ["merge-base", "--is-ancestor", ancestor, sha]).ok) return null;
  return sha;
}

// ---------- 文件读取 ----------

function readWorktreeFile(root, relPath) {
  if (typeof relPath !== "string" || !relPath || relPath.includes("\0")) return null;
  const rootAbs = path.resolve(root);
  const abs = path.resolve(rootAbs, relPath.replace(/^\.\//, ""));
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) return null;
  try {
    const rootReal = realpathSync(rootAbs);
    const absReal = realpathSync(abs);
    if (absReal !== rootReal && !absReal.startsWith(rootReal + path.sep)) return null;
    if (!statSync(absReal).isFile()) return null;
    return readFileSync(absReal, "utf8");
  } catch {
    return null;
  }
}

// ---------- parseRecords 包装 ----------

function parseTextSnapshot({ text, read, today, final, legacy, issue }) {
  let records = null;
  try {
    records = parseRecords({ text, read, today, legacy, final, issue: (message) => issue(String(message ?? "")) });
  } catch (error) {
    issue(`解析临时决策记录失败：${error?.message ?? error}`);
    return null;
  }
  if (
    !records ||
    !(records.active instanceof Map) ||
    !(records.activeRefs instanceof Map) ||
    !(records.events instanceof Map) ||
    !Array.isArray(records.migrations) ||
    typeof records.direct !== "function"
  ) {
    issue("临时决策解析结果结构不合法。");
    return null;
  }
  return records;
}

function shortSha(sha) {
  return String(sha ?? "").slice(0, 10);
}

// ---------- 单步差分重放 ----------

function normRaw(value) {
  return String(value ?? "").trim();
}

function sameEventRow(a, b) {
  if (!a || !b) return false;
  if (a.raw !== undefined && b.raw !== undefined) return normRaw(a.raw) === normRaw(b.raw);
  return (
    normRaw(a.from) === normRaw(b.from) &&
    normRaw(a.to) === normRaw(b.to) &&
    normRaw(a.action) === normRaw(b.action) &&
    JSON.stringify(a.refs ?? []) === JSON.stringify(b.refs ?? [])
  );
}

function rowRaw(row) {
  if (row && row.raw !== undefined) return normRaw(row.raw);
  return JSON.stringify(row?.refs ?? row ?? "");
}

function isTerminal(action) {
  return TERMINAL_ACTIONS.has(String(action ?? "").trim());
}

function cleanRef(ref) {
  const s = String(ref ?? "").trim();
  if (!s || DASH.test(s)) return null;
  return s;
}

function parseFullSha(value) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(v) ? v.toLowerCase() : null;
}

function checkDirectRef({ headRec, ref, label, add }) {
  const r = cleanRef(ref);
  if (!r) return;
  let ok = false;
  try {
    ok = Boolean(headRec.direct(r));
  } catch {
    ok = false;
  }
  if (!ok) add(`${label}：引用不可直接解析（${r}）`);
}

function validateStep({
  baseRec,
  headRec,
  label,
  add,
  baseLegacy = false,
  headLegacy = false,
  skipEventDirect,
  skipMigrationDirect
}) {
  if (!baseRec || !headRec) return;
  if (headLegacy && !baseLegacy) {
    add("治理文件不得从中途回退为旧格式（旧版快照仅允许出现在新表出现之前的历史提交）");
  }
  const ids = new Set([
    ...baseRec.active.keys(),
    ...baseRec.events.keys(),
    ...headRec.active.keys(),
    ...headRec.events.keys()
  ]);

  for (const id of [...ids].sort()) {
    const baseEvents = baseRec.events.get(id) ?? [];
    const headEvents = headRec.events.get(id) ?? [];
    const baseActive = baseRec.active.has(id);
    const baseDeadline = baseRec.active.get(id);
    const headActive = headRec.active.has(id);
    const headDeadline = headRec.active.get(id);

    // 1) 历史事件前缀不可删改
    let prefixOk = true;
    if (headEvents.length < baseEvents.length) {
      add(`临时决策 ${id} 事件历史被删除（基线 ${baseEvents.length} 条，当前 ${headEvents.length} 条）`);
      prefixOk = false;
    } else {
      for (let i = 0; i < baseEvents.length; i++) {
        if (!sameEventRow(baseEvents[i], headEvents[i])) {
          add(`临时决策 ${id} 的第 ${i + 1} 条历史事件被改写（历史只允许追加）`);
          prefixOk = false;
          break;
        }
      }
    }

    const newEvents = prefixOk ? headEvents.slice(baseEvents.length) : [];

    // 新增活动行（相对 base.active）：其字段引用必须在该树直接有效
    if (headActive && !baseActive) {
      for (const ref of headRec.activeRefs?.get(id) ?? []) {
        checkDirectRef({ headRec, ref, label: `临时决策 ${id} 新增活动行`, add });
      }
    }

    // 2) 基线已终止项：不得追加事件或复活 / 复用编号
    const baseTerminal =
      !baseActive && baseEvents.length > 0 && isTerminal(baseEvents[baseEvents.length - 1]?.action);
    if (baseTerminal) {
      if (newEvents.length > 0) add(`临时决策 ${id} 已终止，不得追加事件（第 ${baseEvents.length + 1} 条）`);
      if (headActive) add(`临时决策 ${id} 已终止，不得复活或复用编号重新登记`);
      continue;
    }

    // 3) 基线完全未登记：禁止同批凭空登记并处置（先登记须在基线/更早提交）
    const baseKnown = baseActive || baseEvents.length > 0;
    if (!baseKnown) {
      if (headEvents.length > 0) {
        add(`临时决策 ${id} 未在基线登记即出现处置事件（禁止同批凭空登记并处置）`);
      }
      continue;
    }

    // 4) 基线活动行：重放新增事件链
    if (!baseActive) {
      // 基线有事件但既非活动又非终止动作：静态校验已报，此处不猜测
      continue;
    }
    let expectedFrom = baseDeadline;
    for (let k = 0; k < newEvents.length; k++) {
      const ev = newEvents[k];
      const seq = baseEvents.length + k + 1;
      const from = normRaw(ev.from);
      if (from !== normRaw(expectedFrom)) {
        add(`临时决策 ${id} 第 ${seq} 条事件原期限 ${from || "（空）"} 与上一期限 ${expectedFrom} 不衔接`);
      }
      const action = String(ev.action ?? "").trim();
      const to = normRaw(ev.to);
      if (isTerminal(action)) {
        if (k < newEvents.length - 1) add(`临时决策 ${id} 第 ${seq} 条事件已终止，其后不得再追加事件`);
        if (headActive) add(`临时决策 ${id} 第 ${seq} 条事件已终止，但活动表仍保留该编号`);
      } else if (action === DELAY_ACTION) {
        if (!(to > from)) add(`临时决策 ${id} 第 ${seq} 条延期事件新期限 ${to || "（空）"} 必须晚于原期限 ${from || "（空）"}`);
      }
      expectedFrom = to;
    }

    if (newEvents.length === 0) {
      if (!headActive) {
        add(`临时决策 ${id} 无处置事件即从活动表删除`);
      } else if (normRaw(headDeadline) !== normRaw(baseDeadline)) {
        add(`临时决策 ${id} 无延期事件即修改期限（${baseDeadline} → ${headDeadline}）`);
      }
    } else {
      const last = newEvents[newEvents.length - 1];
      const lastAction = String(last.action ?? "").trim();
      if (isTerminal(lastAction)) {
        if (headActive) add(`临时决策 ${id} 已终止，但活动表仍保留该编号`);
      } else if (lastAction === DELAY_ACTION) {
        if (!headActive) add(`临时决策 ${id} 延期事件缺少对应活动行`);
        else if (normRaw(headDeadline) !== normRaw(last.to)) {
          add(`临时决策 ${id} 活动表期限 ${headDeadline} 与最新延期事件新期限 ${last.to} 不一致`);
        }
      }
    }

    // 5) 当次新增事件中的引用必须在该树直接有效（不得借迁移掩盖断链）
    for (let k = 0; k < newEvents.length; k++) {
      const ev = newEvents[k];
      const seq = baseEvents.length + k + 1;
      const key = `${id}\u0000${rowRaw(ev)}`;
      if (skipEventDirect && skipEventDirect.has(key)) continue;
      for (const ref of ev.refs ?? []) {
        checkDirectRef({ headRec, ref, label: `临时决策 ${id} 第 ${seq} 条新增事件`, add });
      }
    }
  }

  // 6) 迁移表历史前缀不可删改
  const baseM = baseRec.migrations;
  const headM = headRec.migrations;
  let migrationPrefixOk = true;
  if (headM.length < baseM.length) {
    add(`历史引用迁移表被删行（基线 ${baseM.length} 行，当前 ${headM.length} 行）`);
    migrationPrefixOk = false;
  } else {
    for (let i = 0; i < baseM.length; i++) {
      if (rowRaw(baseM[i]) !== rowRaw(headM[i])) {
        add(`历史引用迁移表第 ${i + 1} 行历史旧行被改写（历史只允许追加）`);
        migrationPrefixOk = false;
        break;
      }
    }
  }
  if (migrationPrefixOk) {
    for (let i = baseM.length; i < headM.length; i++) {
      const row = headM[i];
      if (skipMigrationDirect && skipMigrationDirect.has(rowRaw(row))) continue;
      const refs = row.refs ?? [];
      // refs[0] 为旧源引用，允许已失效；后继引用 [1] 与裁决 [2] 必须直接有效
      for (let idx = 1; idx < Math.min(refs.length, 3); idx++) {
        checkDirectRef({ headRec, ref: refs[idx], label: `历史引用迁移表第 ${i + 1} 行新增`, add });
      }
    }
  }
}

// 源快照（合并父提交 / PR 候选分支）已登记的事件历史与迁移须按原样前缀保留在目标快照中。
function validatePreservedHistory({ sourceRec, targetRec, label, add }) {
  if (!sourceRec || !targetRec) return;
  for (const [id, sourceEvents] of sourceRec.events) {
    if (!sourceEvents || sourceEvents.length === 0) continue;
    const targetEvents = targetRec.events.get(id) ?? [];
    if (targetEvents.length < sourceEvents.length) {
      add(`${label} 遗漏已登记的临时决策 ${id} 事件历史（源 ${sourceEvents.length} 条，目标 ${targetEvents.length} 条）`);
      continue;
    }
    for (let i = 0; i < sourceEvents.length; i++) {
      if (!sameEventRow(sourceEvents[i], targetEvents[i])) {
        add(`${label} 改写或漏掉临时决策 ${id} 的第 ${i + 1} 条历史事件`);
        break;
      }
    }
  }
  const sourceMigrations = sourceRec.migrations ?? [];
  const targetMigrations = targetRec.migrations ?? [];
  if (targetMigrations.length < sourceMigrations.length) {
    add(`${label} 遗漏已登记的历史引用迁移（源 ${sourceMigrations.length} 行，目标 ${targetMigrations.length} 行）`);
    return;
  }
  for (let i = 0; i < sourceMigrations.length; i++) {
    if (rowRaw(sourceMigrations[i]) !== rowRaw(targetMigrations[i])) {
      add(`${label} 改写或漏掉历史引用迁移第 ${i + 1} 行`);
      break;
    }
  }
}

// ---------- 快照 / 差分执行 ----------

function makeIssueCollector(violations, prefix = "") {
  return (message) => {
    const msg = String(message ?? "").trim();
    if (!msg) return;
    violations.push({ file: GOVERNANCE_PATH, rule: RULE, message: prefix ? `${prefix}：${msg}` : msg });
  };
}

function eventKeySet(rec) {
  const keys = new Set();
  if (!rec) return keys;
  for (const [id, list] of rec.events) {
    for (const ev of list ?? []) keys.add(`${id}\u0000${rowRaw(ev)}`);
  }
  return keys;
}

function migrationKeySet(rec) {
  const keys = new Set();
  if (!rec) return keys;
  for (const row of rec.migrations ?? []) keys.add(rowRaw(row));
  return keys;
}

function runReplay({ root, today, env, currentText, currentRecords }) {
  const violations = [];
  const notes = [];
  const add = makeIssueCollector(violations);
  const result = { violations, notes };

  const formal = env?.LUCY_TD_MODE === "formal";
  if (!isGitRepo(root)) {
    if (formal) add("正式模式需要 Git 仓库以核对不可变基线，但当前目录不是 Git 仓库");
    else notes.push("差分未评：未检测到 Git 仓库，仅执行静态检查。");
    return result;
  }

  const commitRecs = new Map();
  const commitTexts = new Map();
  const commitLegacy = new Map();
  const getCommit = (sha) => {
    if (commitRecs.has(sha)) return commitRecs.get(sha);
    const text = gitShow(root, sha, GOVERNANCE_PATH);
    if (text === null) {
      add(`无法读取提交 ${shortSha(sha)} 的设计系统治理文件 ${GOVERNANCE_PATH}`);
      commitRecs.set(sha, null);
      return null;
    }
    commitTexts.set(sha, text);
    const legacy = isLegacyGovernanceText(text);
    commitLegacy.set(sha, legacy);
    const rec = parseTextSnapshot({
      text,
      read: (rel) => gitShow(root, sha, rel),
      today,
      final: false,
      legacy,
      issue: makeIssueCollector(violations, `提交 ${shortSha(sha)}`)
    });
    commitRecs.set(sha, rec);
    return rec;
  };
  const validateCommitPair = (baseSha, headSha, labelPrefix) => {
    const baseRec = getCommit(baseSha);
    const headRec = getCommit(headSha);
    validateStep({
      baseRec,
      headRec,
      label: `${labelPrefix} ${shortSha(baseSha)}..${shortSha(headSha)}`,
      add,
      baseLegacy: commitLegacy.get(baseSha) === true,
      headLegacy: commitLegacy.get(headSha) === true
    });
    // 合并提交：所有父（含第一父）已登记的事件历史与迁移须按原样前缀保留（只读该父快照，不追溯其旧历史）
    const parents = commitParents(root, headSha);
    if (!headRec) return;
    if (!parents || parents.length === 0) {
      add(`无法读取提交 ${shortSha(headSha)} 的父提交（非根提交的父链为空）`);
      return;
    }
    if (parents.length < 2) return;
    for (const parentSha of parents) {
      const parentRec = getCommit(parentSha);
      if (!parentRec) continue;
      // 按编号核对事件：源父每条已登记事件须按原样位于目标同编号历史前缀，不要求源父包含目标全部新增事件
      validatePreservedHistory({
        sourceRec: parentRec,
        targetRec: headRec,
        label: `合并提交 ${shortSha(headSha)} 对父提交 ${shortSha(parentSha)}`,
        add
      });
    }
  };
  const validateChain = (chain, labelPrefix) => {
    for (let i = 1; i < chain.length; i++) {
      validateCommitPair(chain[i - 1], chain[i], labelPrefix);
    }
  };
  const validateWorktree = (head) => {
    const headRec = getCommit(head);
    if (!currentRecords || !headRec) return;
    const headText = commitTexts.get(head);
    if (headText !== currentText) {
      validateStep({
        baseRec: headRec,
        headRec: currentRecords,
        label: "差分 HEAD..工作树",
        add,
        baseLegacy: commitLegacy.get(head) === true,
        headLegacy: false
      });
    }
  };
  const requireFullObject = (raw, name) => {
    const sha = parseFullSha(raw);
    if (!sha) {
      add(`${name} 必须为完整的不可变提交 SHA：${JSON.stringify(raw ?? null)}`);
      return null;
    }
    if (!verifyCommit(root, sha)) {
      add(`${name} 对象不可读：${JSON.stringify(raw)}（请核对提交 SHA 后重试）`);
      return null;
    }
    return sha;
  };

  if (!formal) {
    // 开发者全量本地检查：可解析的 origin/main 与工作树对照；缺基线明确提示未评
    const base = verifyCommit(root, "origin/main");
    if (!base) {
      notes.push("差分未评：无法解析 origin/main，未执行 Git 差分检查。");
      return result;
    }
    const head = verifyCommit(root, "HEAD");
    if (!head) {
      notes.push("差分未评：无法解析 HEAD，未执行 Git 差分检查。");
      return result;
    }
    const chain = firstParentChain(root, base, head);
    if (chain) {
      validateChain(chain, "差分");
    } else {
      // origin/main 分叉或落后于 HEAD：仍须校验候选增量，并对照目标与工作树（禁止旧事件复活）
      const synced = findSyncedMerge(root, base, head);
      if (synced) {
        validateCommitPair(base, synced, "差分同步合并");
        const tailChain = firstParentChain(root, synced, head);
        if (tailChain) validateChain(tailChain, "差分");
        else add("已同步合并提交不在 HEAD 的第一父链上，无法核对候选增量");
      } else {
        const mb = mergeBase(root, base, head);
        const mbChain = mb && mb !== head && mb !== base ? firstParentChain(root, mb, head) : null;
        if (mbChain) validateChain(mbChain, "差分");
      }
      const baseRec = getCommit(base);
      const headRec = getCommit(head);
      if (baseRec && currentRecords) {
        validateStep({
          baseRec,
          headRec: currentRecords,
          label: "差分 origin/main..工作树",
          add,
          baseLegacy: commitLegacy.get(base) === true,
          headLegacy: false,
          skipEventDirect: eventKeySet(headRec),
          skipMigrationDirect: migrationKeySet(headRec)
        });
      }
    }
    validateWorktree(head);
    return result;
  }

  // ---------- 正式模式 ----------
  const event = String(env?.LUCY_TD_EVENT ?? "").trim();
  if (!["pull_request", "push", "schedule", "workflow_dispatch"].includes(event)) {
    add(`正式模式缺少或无法识别 LUCY_TD_EVENT（得到 ${JSON.stringify(env?.LUCY_TD_EVENT ?? null)}，应为 pull_request|push|schedule|workflow_dispatch）`);
    return result;
  }
  if (!currentRecords) return result;

  const rawBase = typeof env?.LUCY_TD_BASE === "string" ? env.LUCY_TD_BASE.trim() : "";
  const rawHead = typeof env?.LUCY_TD_HEAD === "string" ? env.LUCY_TD_HEAD.trim() : "";

  if (event === "push") {
    if (!rawHead) {
      add("正式模式 push 缺少 LUCY_TD_HEAD（必须显传不可变候选 SHA，不能降级）");
      return result;
    }
    const head = requireFullObject(rawHead, "候选 LUCY_TD_HEAD");
    if (!head) return result;
    const actualHead = verifyCommit(root, "HEAD");
    if (!actualHead) {
      add("无法解析实际检出的 HEAD，无法核对候选提交");
      return result;
    }
    if (actualHead !== head) {
      add(`LUCY_TD_HEAD（${shortSha(head)}）与实际检出的 HEAD（${shortSha(actualHead)}）不一致（缺失或过时），拒绝执行`);
      return result;
    }
    let chain;
    let labelPrefix = "差分";
    if (!rawBase || /^0+$/.test(rawBase)) {
      // 首次推送：base 为空或全零，改取 origin/main 与候选不同的共同祖先
      const originMain = verifyCommit(root, "origin/main");
      if (!originMain) {
        add("首次推送基线为空/全零，且无法解析 origin/main，无法确定共同祖先");
        return result;
      }
      const mb = mergeBase(root, originMain, head);
      if (!mb || mb === head) {
        add("首次推送无法取得 origin/main 与候选不同的共同祖先，阻断");
        return result;
      }
      chain = firstParentChain(root, mb, head);
      if (!chain) {
        add("首次推送共同祖先不在候选的第一父链上，无法证明增量");
        return result;
      }
      notes.push(`首次推送基线为空/全零，使用 origin/main 与候选的共同祖先 ${shortSha(mb)} 重放。`);
      labelPrefix = "首次推送差分";
    } else {
      const base = requireFullObject(rawBase, "基线 LUCY_TD_BASE");
      if (!base) return result;
      chain = firstParentChain(root, base, head);
      if (!chain) {
        add("基线不是候选的第一父祖先（缺对象或非第一父链均不降级），无法证明增量");
        return result;
      }
    }
    validateChain(chain, labelPrefix);
    validateWorktree(head);
    return result;
  }

  if (event === "schedule" || event === "workflow_dispatch") {
    if (!rawHead) {
      add(`正式模式 ${event} 缺少 LUCY_TD_HEAD（必须显传不可变候选 SHA，不能降级）`);
      return result;
    }
    const head = requireFullObject(rawHead, "候选 LUCY_TD_HEAD");
    if (!head) return result;
    const actualHead = verifyCommit(root, "HEAD");
    if (!actualHead) {
      add("无法解析实际检出的 HEAD，无法核对候选提交");
      return result;
    }
    if (actualHead !== head) {
      add(`LUCY_TD_HEAD（${shortSha(head)}）与实际检出的 HEAD（${shortSha(actualHead)}）不一致（缺失或过时），拒绝执行`);
      return result;
    }
    const parent = firstParent(root, head);
    if (!parent) {
      add("缺基线：未检出父提交，无法执行定时/手动单步回归");
      return result;
    }
    let base = parent;
    if (rawBase) {
      const provided = requireFullObject(rawBase, "基线 LUCY_TD_BASE");
      if (!provided) return result;
      if (provided !== parent) {
        add(`定时/手动基线 LUCY_TD_BASE（${shortSha(provided)}）必须等于候选的第一父提交（${shortSha(parent)}）`);
        return result;
      }
      base = provided;
    }
    const chain = firstParentChain(root, base, head);
    if (!chain) {
      add("基线不是候选的第一父祖先（不降级），无法执行单步回归");
      return result;
    }
    validateChain(chain, "单步差分");
    validateWorktree(head);
    return result;
  }

  // pull_request：目标 T、候选 C、共同祖先 A、工作树为合成树 S
  if (!rawBase || !rawHead) {
    add("正式模式 pull_request 缺少 LUCY_TD_BASE（目标）或 LUCY_TD_HEAD（候选），请补齐引用后重试");
    return result;
  }
  const target = requireFullObject(rawBase, "目标基线 LUCY_TD_BASE");
  if (!target) return result;
  const candidate = requireFullObject(rawHead, "候选 LUCY_TD_HEAD");
  if (!candidate) return result;
  const ancestor = mergeBase(root, target, candidate);
  if (!ancestor) {
    add("目标与候选没有共同祖先，无法核对待合入合成树");
    return result;
  }
  const targetChain = firstParentChain(root, ancestor, target);
  if (!targetChain) {
    add("目标提交不在共同祖先的第一父链上，无法核对目标历史");
    return result;
  }
  const candidateChain = firstParentChain(root, ancestor, candidate);
  validateChain(targetChain, "目标差分");
  if (candidateChain) {
    validateChain(candidateChain, "候选差分");
  } else {
    // 旧分支通过 git merge 最新目标同步后，共同祖先可能落在候选第二父侧：
    // 取候选第一父链最靠近 HEAD 且已包含共同祖先的合并提交为已同步起点，再校验其后续链。
    const synced = findSyncedMerge(root, ancestor, candidate);
    if (!synced) {
      add("候选提交不在共同祖先的第一父链上，无法核对候选增量");
      return result;
    }
    validateCommitPair(ancestor, synced, "同步合并差分");
    const tailChain = firstParentChain(root, synced, candidate);
    if (!tailChain) {
      add("已同步合并提交不在候选的第一父链上，无法核对候选增量");
      return result;
    }
    validateChain(tailChain, "候选差分");
  }

  const targetRec = getCommit(target);
  const candidateRec = getCommit(candidate);
  const candidateEvents = eventKeySet(candidateRec);
  const candidateMigrations = migrationKeySet(candidateRec);

  // 合成树 S（工作树）：按目标→合成树验证（允许目标在先后提交中登记再延期、旧候选未触碰该项），
  // 候选→合成树只核对候选已批准事件与迁移按原样前缀保留，不得改写或丢失。
  validateStep({
    baseRec: targetRec,
    headRec: currentRecords,
    label: "PR 合成树（相对目标）",
    add,
    baseLegacy: commitLegacy.get(target) === true,
    headLegacy: false,
    skipEventDirect: candidateEvents,
    skipMigrationDirect: candidateMigrations
  });
  validatePreservedHistory({
    sourceRec: candidateRec,
    targetRec: currentRecords,
    label: "PR 合成树（相对候选）",
    add
  });
  return result;
}

// ---------- 总入口 ----------

export function checkDesignDecisions({ root, today, env = process.env, staticOnly = false } = {}) {
  const rootAbs = root ? path.resolve(root) : process.cwd();
  const violations = [];
  const notes = [];
  const issue = makeIssueCollector(violations);

  const currentText = readWorktreeFile(rootAbs, GOVERNANCE_PATH);
  if (currentText === null) {
    issue(`设计系统治理文件缺失：${GOVERNANCE_PATH}`);
    return { violations, notes };
  }

  if (isLegacyGovernanceText(currentText)) {
    issue("设计系统治理文件不得为旧格式（旧版快照仅允许出现在新表出现之前的历史提交）");
  }

  let currentRecords = null;
  try {
    currentRecords = parseTextSnapshot({
      text: currentText,
      read: (rel) => readWorktreeFile(rootAbs, rel),
      today,
      final: true,
      legacy: false,
      issue
    });
  } catch (error) {
    issue(`静态检查无法完成：${error?.message ?? error}`);
  }

  const formal = env?.LUCY_TD_MODE === "formal";
  const effectiveStatic = Boolean(staticOnly) && !formal;
  if (effectiveStatic) {
    notes.push("差分未评：staticOnly 模式仅执行静态检查，未执行 Git 差分检查。");
    return { violations, notes };
  }

  try {
    const replay = runReplay({ root: rootAbs, today, env, currentText, currentRecords });
    violations.push(...replay.violations);
    notes.push(...replay.notes);
  } catch (error) {
    issue(`差分检查无法完成：${error?.message ?? error}`);
  }
  return { violations, notes };
}
