// IQC-05 B1. Supply an isolated Compose switch from the owning runner. Keep
// the actual pre-upgrade credentials in this process, outside the receipts.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { IqcMcpClient, dockerInspect, healthJson, sqliteQuery } from "./iqc-driver-lib.mjs";
import { judgeBudgetBoundary, runBudgetBoundary } from "./iqc-phase-smoke.mjs";

const SCOPES = ["stable", "legacy"];
const stopShape = p => ({
  reason:p?.reason, action:p?.next_step?.action, mode:p?.next_step?.mode, issued:Boolean(p?.continueToken)
});

export async function runBudgetUpgrade(ctx, activate) {
  const { manifest, mcpUrl, webuiUrl, lucyContainer, tokens } = ctx;
  const project = manifest.environment.projectName;
  const volume = project + "_lucy-demo-data";
  const base = manifest.base.imageDigest;
  if (!/^lucy-(trace|iqc)-[a-z0-9-]+$/.test(project) || !base || base === manifest.candidate.imageDigest) {
    throw new Error("iqc_budget_isolated_upgrade_required");
  }
  const report = { project, volume, base, arms:{} };
  const credentials = new Map();
  const open = async () => {
    const client = new IqcMcpClient({ token:tokens["ID-I"].token, mcpUrl, label:randomUUID() });
    if ((await client.init()).status !== 200) throw new Error("iqc_budget_upgrade_init_failed");
    return client;
  };
  for (const [stage, scope] of [["before","stable"], ["before","legacy"], ["after","legacy"], ["after","stable"]]) {
    const before = stage === "before";
    const target = before ? manifest.base : manifest.candidate;
    await activate(stage, scope);
    const d = dockerInspect(lucyContainer);
    const bound = (port, url) => d.NetworkSettings.Ports[port]?.some(p =>
      p.HostIp === "127.0.0.1" && url === "http://127.0.0.1:" + p.HostPort);
    if (d.Config.Labels["com.docker.compose.project"] !== project || d.Image !== target.imageDigest
      || d.Mounts.find(m => m.Destination === "/data/lucy")?.Name !== volume
      || !bound("5174/tcp", webuiUrl) || !bound("7879/tcp", mcpUrl.replace(/\/mcp$/, ""))
      || !d.Config.Env.includes("LUCY_BUDGET_AUTO_ESCAPE=0")
      || !d.Config.Env.includes("LUCY_QUESTION_BUDGET_SCOPE=" + scope)) throw new Error("iqc_budget_upgrade_target_mismatch");
    const h = (await healthJson(webuiUrl)).json?.data;
    if (h?.gitDirty !== false || !h.ktxRuntime?.ready || !h.gitSha) throw new Error("iqc_budget_upgrade_not_ready");
    const arm = report.arms[scope] ??= {};
    arm[stage] = { image:d.Image, sha:h.gitSha, dirty:h.gitDirty };
    const client = await open();
    const session = before ? randomUUID() : credentials.get(scope).session;
    client.sessionId = session;
    const state = () => {
      const rows = sqliteQuery(lucyContainer, "audit",
        "SELECT calls,window_id,continuations,continuation_policy FROM question_budget_state WHERE scope_key LIKE ?",
        [(scope === "stable" ? "bq:" : "scope:") + "%:" + session]);
      if (rows.length !== 1) throw new Error("iqc_budget_upgrade_scope_unconfirmed");
      return rows[0];
    };
    const query = async () => {
      const r = await client.call("lucy_query", { connectionId:"demo-mysql", measures:["superstore_orders.total_sales"],
        dimensions:[{ field:"superstore_orders.order_year" }], limit:5 }, { id:randomUUID() });
      if (r.status !== 200) throw new Error("iqc_budget_upgrade_request_failed");
      return r.payload.parsed;
    };
    if (before) {
      arm.successes = 0;
      for (let i = 0; i < 60; i++) {
        if (!Array.isArray((await query())?.rows)) throw new Error("iqc_budget_upgrade_warmup_failed");
        arm.successes++;
      }
      const p = await query();
      arm.stop = stopShape(p);
      arm.original = state();
      if (!arm.stop.issued || arm.stop.mode !== "continue") throw new Error("iqc_base_credential_missing");
      credentials.set(scope, { session, token:p.continueToken });
    } else {
      arm.persisted = state();
      arm.newStop = stopShape(await query());
      const r = await client.call("lucy_continue_question", { mode:arm.stop.mode, token:credentials.get(scope).token },
        { id:randomUUID() });
      arm.declared = r.status === 200 && !r.payload.isError && r.payload.parsed?.declared === true;
      arm.retry = Array.isArray((await query())?.rows);
      arm.final = state();
      arm.candidate = await runBudgetBoundary(await open(), lucyContainer, scope);
    }
  }
  return report;
}

export function checkBudgetUpgrade(report, manifest) {
  if (!manifest?.base?.imageDigest || !manifest.candidate?.imageDigest || report?.base !== manifest.base.imageDigest
    || report.base === manifest.candidate.imageDigest || report.project !== manifest.environment?.projectName
    || report.volume !== report.project + "_lucy-demo-data") return false;
  const matches = (sample, target) => {
    const revision = target.commitSha ?? target.sha;
    return sample?.image === target.imageDigest && sample.dirty === false
      && /^[a-f0-9]{40}$/.test(sample.sha) && (!revision || sample.sha.startsWith(revision));
  };
  return SCOPES.every(scope => {
    const arm = report.arms?.[scope];
    const candidate = arm?.candidate;
    if (!Array.isArray(candidate?.attempts) || candidate.scope !== scope || candidate.auto !== false
      || candidate.keyKind !== (scope === "stable" ? "bq" : "scope")
      || candidate.expectedMode !== "continue" || candidate.windowChanged !== true || candidate.unchangedBegins !== 5) return false;
    const judged = judgeBudgetBoundary(candidate);
    const expected = { calls:60, window_id:0, continuations:0, continuation_policy:"inactive" };
    return matches(arm.before, manifest.base) && matches(arm.after, manifest.candidate) && arm.successes === 60
      && arm.stop?.reason === "question_budget_exhausted" && arm.stop.action === "lucy_continue_question"
      && arm.stop.mode === "continue" && arm.stop.issued === true && isDeepStrictEqual(arm.stop, arm.newStop)
      && isDeepStrictEqual(arm.original, expected) && isDeepStrictEqual(arm.persisted, expected)
      && arm.declared === true && arm.retry === true && judged.thirdStopped && judged.recovered
      && isDeepStrictEqual(arm.final, { ...expected, calls:1, window_id:1, continuations:1 });
  });
}

// Phase statuses alone are insufficient. Replay the observed counters and
// match the regression inventory to the candidate before accepting the case.
export function checkBudgetPhases(phases, upgrade) {
  const seen = new Set();
  if (!Array.isArray(phases)) return false;
  for (const p of phases) {
    if (p?.phase === "privacy-off") continue;
    if (p?.status !== "PASS" || typeof p.phase !== "string" || seen.has(p.phase)
      || p.projectName !== upgrade.project || p.imageDigest !== upgrade.arms.stable.after.image) return false;
    seen.add(p.phase);
    if (p.phase === "legacy" || p.phase === "budget-off") {
      if (!(p.phase === "legacy" ? p.env?.LUCY_QUESTION_BUDGET_SCOPE === "legacy" : p.env?.LUCY_QUESTION_BUDGET === "off")
        || !["begin_http_200","question_stored","original_length_recorded"].every(name =>
          p.checks?.some(c => c.name === name && c.ok === true))) return false;
      continue;
    }
    if (!/^(budget-threshold|legacy-threshold|(stable|legacy)-(automatic|reopen|automatic-reopen))$/.test(p.phase)) return false;
    const scope = p.phase.startsWith("legacy-") ? "legacy" : "stable";
    const s = p.sample;
    if (!s || s.scope !== scope || s.unchangedBegins !== 5 || s.windowChanged !== true
      || s.keyKind !== (scope === "stable" ? "bq" : "scope") || !Array.isArray(s.attempts)) return false;
    if (p.phase.endsWith("-threshold")) {
      if (!isDeepStrictEqual(s, upgrade.arms[scope].candidate)) return false;
      continue;
    }
    const auto = p.phase.includes("-automatic");
    const reopen = p.phase.endsWith("-reopen");
    if (p.env?.LUCY_QUESTION_BUDGET_SCOPE !== scope || p.env.LUCY_BUDGET_AUTO_ESCAPE !== (auto ? "1" : "0")
      || s.auto !== auto || s.expectedMode !== (reopen ? "new_question" : "continue")
      || (reopen && p.env.QUESTION_BUDGET_MAX_CONTINUATIONS_WHEN_BEGIN_INACTIVE !== "0")) return false;
    const judged = judgeBudgetBoundary(s);
    if (!(auto ? judged.automatic && s.after === 1 : judged.thirdStopped && judged.recovered)) return false;
  }
  return seen.has("budget-off") && seen.has("legacy") && seen.has("budget-threshold") && seen.has("legacy-threshold")
    && SCOPES.every(scope => ["automatic", "reopen", "automatic-reopen"].every(kind => seen.has(scope + "-" + kind)));
}

export function checkBudgetRegression(receipt, candidateSha, requiredFiles) {
  if (!receipt?.runId || receipt.sha !== candidateSha || !/^[a-f0-9]{64}$/.test(receipt.digest)
    || !Array.isArray(receipt.files) || !requiredFiles.length || receipt.success !== true) return false;
  const unique = new Set(receipt.files.map(f => f.name));
  return unique.size === receipt.files.length && requiredFiles.every(name => unique.has(name))
    && receipt.files.every(f => Number.isInteger(f.total) && f.total > 0 && f.total === f.passed)
    && receipt.total === receipt.files.reduce((n,f) => n + f.total, 0);
}
