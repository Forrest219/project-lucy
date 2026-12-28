#!/usr/bin/env node
/**
 * REQ-0218 — IQC-v043 live case driver (host-side).
 *
 * Executes the live-verifiable assertions of each IQC case against the
 * isolated stack and records every unproven sub-assertion as BLOCKED with a
 * stable reason. Nothing is converted into a synthetic PASS: a case only
 * passes when every check for it ran live and no fixture is missing.
 *
 * Tokens are read from the private token file via iqc-driver-lib; plaintext
 * tokens never appear in evidence.
 */
import { checkBudgetUpgrade, checkBudgetPhases, checkBudgetRegression } from "./iqc-budget-upgrade.mjs";
import { runAccessControls, verifyControlTarget } from "./iqc-access-controls.mjs";
import { checkIdentityChange, checkResponseBuffer, runAccessSequences } from "./iqc-access-sequences.mjs";
import { runJointTraceChecks } from "./atu-iqc-joint.mjs";
import { spawnSync } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import {
  IqcMcpClient,
  dockerExec,
  dockerInspect,
  healthJson,
  restartLucy,
  sqliteQuery,
  sqliteWrite,
  sha256Hex
} from "./iqc-driver-lib.mjs";
import {
  caliberSessionPath,
  committedCaliberSession,
  containerWriteText,
  inactiveCaliberSession,
  journeyScopeKey,
  publishCaliberBindingAndRestart,
  readJourney,
  removeCaliberBindingAndRestart,
  setGlobalDenyToolsAndRestart,
  writeCaliberSession
} from "./iqc-fixture-control.mjs";
import {
  evaluateBaseCompareArtifact,
  evaluateHostCaptureArtifacts,
  evaluatePhaseArtifacts
} from "./iqc-artifact-cases.mjs";

const QUERY_ARGS = Object.freeze({
  connectionId: "demo-mysql",
  measures: ["superstore_orders.total_sales"],
  dimensions: [{ field: "superstore_orders.order_year" }],
  limit: 5
});

const USER_ID = Object.freeze({
  "ID-A": "iqc_v043_id_a",
  "ID-I": "iqc_v043_id_i",
  "ID-U": "iqc_v043_id_u",
  "ID-B": "iqc_v043_id_b",
  "ID-D": "iqc_v043_id_d",
  "ID-AD": "iqc_v043_id_ad",
  "ID-N": "iqc_v043_id_n",
  "ID-F": "iqc_v043_id_f",
  "ID-G": "iqc_v043_id_g",
  "ID-P": "iqc_v043_id_p",
  "ID-R": "iqc_v043_id_r"
});

const TURN_COLUMNS = "turn_id, session_id, user_id, capture_path, question_source, question_text, question_truncated, question_original_length, question_scrub_hits, question_text_suppressed, compare_key, relation, prev_inquiry_id, prev_inquiry_no, follow_up_of, inquiry_no, inquiry_base_access_class, inquiry_access_class, association_status, created_at";

function createRecorder() {
  const checks = [];
  const missing = [];
  return {
    checks,
    missing,
    check(name, ok, observed = null) {
      checks.push({ name, ok: Boolean(ok), observed });
      return Boolean(ok);
    },
    missingFixture(reason) {
      if (!missing.includes(reason)) missing.push(reason);
    },
    result(extra = {}) {
      const failed = checks.filter((c) => !c.ok);
      if (failed.length > 0) {
        return {
          status: "FAIL",
          reason: `assertion_failed:${failed[0].name}`,
          evidence: { checks, missingFixtures: missing, ...extra }
        };
      }
      if (missing.length > 0) {
        return {
          status: "BLOCKED",
          reason: missing[0],
          evidence: { checks, missingFixtures: missing, ...extra }
        };
      }
      return { status: "PASS", reason: null, evidence: { checks, ...extra } };
    }
  };
}

function blocked(reason, evidence = null) {
  return { status: "BLOCKED", reason, evidence };
}

async function loadArtifact(filePath) {
  if (typeof filePath !== "string" || filePath.trim().length === 0) return null;
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

function auditQuery(ctx, sql, params = []) {
  return sqliteQuery(ctx.lucyContainer, "audit", sql, params);
}

function latestTurnForSession(ctx, sid) {
  return auditQuery(
    ctx,
    `SELECT ${TURN_COLUMNS} FROM conversation_turns WHERE session_id = ? ORDER BY rowid DESC LIMIT 1`,
    [sid]
  )[0] ?? null;
}

function turnById(ctx, turnId) {
  return auditQuery(ctx, `SELECT ${TURN_COLUMNS} FROM conversation_turns WHERE turn_id = ?`, [turnId])[0] ?? null;
}

function accessRowsByRequestId(ctx, requestId) {
  return auditQuery(
    ctx,
    "SELECT request_id, tool, outcome, turn_attribution_mode, turn_attribution_reason, association_status, lucy_turn_id, effective_turn_id, effective_association_status, lucy_session_id, call_access_class, eval_mark, args_summary, args_exec FROM access_log WHERE request_id = ?",
    [requestId]
  );
}

function registrationRowsByRequestId(ctx, requestId) {
  return auditQuery(
    ctx,
    "SELECT session_key, request_id, request_signature, result_inquiry_id, created_at FROM inquiry_registration_requests WHERE request_id = ?",
    [requestId]
  );
}

function newClient(ctx, label, { init = true, clientName = null } = {}) {
  const entry = ctx.tokens[label];
  if (!entry?.token) return { error: `identity_token_missing:${label}` };
  const client = new IqcMcpClient({ mcpUrl: ctx.mcpUrl, token: entry.token, label });
  return { client, entry, init, clientName };
}

async function freshSession(ctx, label, { clientName = null, sessionHeader = null } = {}) {
  const made = newClient(ctx, label);
  if (made.error) return { error: made.error };
  const init = await made.client.init({ clientName, sessionHeader });
  return {
    client: made.client,
    init,
    sid: made.client.transportSessionId,
    ok: init.status === 200 && Boolean(made.client.transportSessionId)
  };
}

function dockerLogs(container, since = "30m") {
  const r = spawnSync("docker", ["logs", "--since", since, container], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024
  });
  return `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
}

function isoMinutesAgo(minutes) {
  return new Date(Date.now() - minutes * 60 * 1000).toISOString();
}

function fixtureIdentityKey(ctx, label) {
  const userId = USER_ID[label];
  const tokenHash = ctx.tokens?.[label]?.hash ?? "";
  return `${userId}|${String(tokenHash).slice(0, 19)}`;
}

function caliberScope(ctx, label, sid) {
  return `cb:${fixtureIdentityKey(ctx, label)}:${sid || "-"}`;
}

function journeyScope(ctx, label, sid) {
  return journeyScopeKey(fixtureIdentityKey(ctx, label), sid || "-");
}

function backfillSessionActivity(ctx, sid, turnIds, minutesAgo) {
  const ts = isoMinutesAgo(minutesAgo);
  for (const turnId of turnIds) {
    sqliteWrite(ctx.lucyContainer, "audit", "UPDATE conversation_turns SET created_at = ? WHERE turn_id = ?", [ts, turnId]);
  }
  sqliteWrite(ctx.lucyContainer, "audit", "UPDATE access_log SET ts = ? WHERE lucy_session_id = ?", [ts, sid]);
  sqliteWrite(
    ctx.lucyContainer,
    "audit",
    "UPDATE inquiry_registration_requests SET created_at = ? WHERE session_key LIKE ?",
    [ts, `%${sid}%`]
  );
}

function summarizeTurn(turn) {
  if (!turn) return null;
  return {
    turnId: turn.turn_id,
    inquiryNo: turn.inquiry_no,
    capturePath: turn.capture_path,
    questionSource: turn.question_source,
    questionHash: typeof turn.question_text === "string" ? sha256Hex(turn.question_text) : null,
    questionLength: typeof turn.question_text === "string" ? [...turn.question_text].length : null,
    truncated: turn.question_truncated === 1 || turn.question_truncated === true,
    originalLength: turn.question_original_length,
    scrubHits: turn.question_scrub_hits,
    relation: turn.relation,
    prevInquiryId: turn.prev_inquiry_id,
    prevInquiryNo: turn.prev_inquiry_no,
    followUpOf: turn.follow_up_of,
    baseAccessClass: turn.inquiry_base_access_class,
    accessClass: turn.inquiry_access_class,
    associationStatus: turn.association_status,
    sessionId: turn.session_id
  };
}

function collectRowIds(value, out = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectRowIds(item, out);
    return out;
  }
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value.headers) && Array.isArray(value.rows)) {
    const index = value.headers.indexOf("row_id");
    if (index >= 0) {
      for (const row of value.rows) {
        if (Array.isArray(row) && row[index] !== undefined && row[index] !== null) {
          out.push(String(row[index]));
        }
      }
    }
  }
  for (const [key, item] of Object.entries(value)) {
    if (key === "row_id" && (typeof item === "string" || typeof item === "number")) {
      out.push(String(item));
    } else if (key !== "rows" && key !== "headers") {
      collectRowIds(item, out);
    }
  }
  return out;
}

// ─── IQC-R0 ────────────────────────────────────────────────────────────────

async function caseR0(ctx) {
  const rec = createRecorder();
  const container = ctx.lucyContainer;

  let insp = null;
  try {
    insp = dockerInspect(container);
  } catch (error) {
    rec.check("docker_inspect_container", false, { error: error instanceof Error ? error.message : String(error) });
  }
  if (insp) {
    rec.check("container_running", insp.State?.Running === true, { running: insp.State?.Running ?? null });
    rec.check(
      "container_image_matches_candidate_digest",
      insp.Image === ctx.manifest.candidate.imageDigest,
      { image: insp.Image ?? null, candidate: ctx.manifest.candidate.imageDigest }
    );
  }

  let health = null;
  try {
    health = await healthJson(ctx.webuiUrl);
  } catch (error) {
    health = { status: 0, error: error instanceof Error ? error.message : String(error) };
  }
  const data = health?.json?.data ?? null;
  rec.check(
    "webui_health_ready",
    health?.status === 200 && data?.status === "ok" && data?.ktxRuntime?.ready === true && data?.policy?.healthy === true,
    {
      httpStatus: health?.status ?? null,
      dataStatus: data?.status ?? null,
      ktxReady: data?.ktxRuntime?.ready ?? null,
      policyHealthy: data?.policy?.healthy ?? null,
      policyVersion: data?.policy?.policyVersion ?? null,
      lucyVersion: data?.version ?? null,
      ktxVersion: data?.ktxRuntime?.version ?? null
    }
  );

  const identityReceipts = [];
  for (const identity of ctx.expected.identities) {
    const sess = await freshSession(ctx, identity.label);
    if (sess.error) {
      identityReceipts.push({ label: identity.label, ok: false, error: sess.error });
      rec.check(`identity_${identity.label}_session`, false, { error: sess.error });
      continue;
    }
    const list = await sess.client.listTools();
    const ok = sess.ok && list.status === 200;
    identityReceipts.push({
      label: identity.label,
      userId: USER_ID[identity.label] ?? null,
      workloadClass: identity.workloadClass,
      participation: identity.participation,
      provisioned: ok,
      initStatus: sess.init.status,
      toolsListStatus: list.status,
      toolCount: list.names.length,
      hasBegin: list.names.includes("lucy_begin_question"),
      hasContinue: list.names.includes("lucy_continue_question")
    });
    rec.check(`identity_${identity.label}_session_and_tools_list`, ok, {
      initStatus: sess.init.status,
      toolsListStatus: list.status,
      toolCount: list.names.length
    });
  }

  return rec.result({
    candidate: {
      commitSha: ctx.manifest.candidate.commitSha,
      imageRef: ctx.manifest.candidate.imageRef,
      imageDigest: ctx.manifest.candidate.imageDigest,
      lucyVersion: ctx.manifest.candidate.lucyVersion,
      ktxVersion: ctx.manifest.candidate.ktxVersion
    },
    environment: {
      projectName: ctx.manifest.environment.projectName,
      mcpUrl: ctx.mcpUrl,
      webuiUrl: ctx.webuiUrl,
      volumeName: ctx.manifest.environment.volumeName,
      tier: ctx.manifest.environment.tier
    },
    dockerState: insp ? { status: insp.State?.Status ?? null, health: insp.State?.Health?.Status ?? null } : null,
    health: health?.json ? {
      status: health.status,
      dataStatus: data?.status ?? null,
      ktxReady: data?.ktxRuntime?.ready ?? null,
      policyHealthy: data?.policy?.healthy ?? null,
      policyVersion: data?.policy?.policyVersion ?? null,
      ktxVersion: data?.ktxRuntime?.version ?? null
    } : health,
    tokenFileSource: "private-identity-tokens-file",
    identityReceipts
  });
}

// ─── IQC-01 ────────────────────────────────────────────────────────────────

async function case01(ctx) {
  const rec = createRecorder();
  const tag = `IQC01-${Date.now().toString(36)}`;

  // ID-I (inactive participation, ask-capable): begin is listed and works as register-only.
  const sessI = await freshSession(ctx, "ID-I");
  if (sessI.error) {
    rec.check("ID-I_session", false, { error: sessI.error });
  } else {
    const list = await sessI.client.listTools();
    rec.check(
      "ID-I_tools_list_lists_begin_and_continue",
      list.status === 200 && list.names.includes("lucy_begin_question") && list.names.includes("lucy_continue_question"),
      { toolCount: list.names.length, hasBegin: list.names.includes("lucy_begin_question"), hasContinue: list.names.includes("lucy_continue_question") }
    );
    const begin = await sessI.client.call(
      "lucy_begin_question",
      { intentSummary: `${tag} 意图摘要`, question: `${tag} 仅登记原文` },
      { id: `${tag}-begin` }
    );
    const beginOk = begin.status === 200 && !begin.payload.isError && begin.payload.parsed?.ok === true;
    const turn = latestTurnForSession(ctx, sessI.sid);
    rec.check("ID-I_begin_register_ok", beginOk, { httpStatus: begin.status, isError: begin.payload.isError, ok: begin.payload.parsed?.ok ?? null, capturePath: begin.payload.parsed?.capturePath ?? null });
    rec.check(
      "ID-I_begin_creates_one_reported_begin_row",
      Boolean(turn) && turn.capture_path === "begin" && turn.question_source === "reported" && turn.question_text === `${tag} 仅登记原文`,
      summarizeTurn(turn)
    );
    rec.check(
      "ID-I_begin_response_correlation_key_matches_row",
      begin.payload.parsed?.correlationKey === turn?.turn_id,
      { correlationKeyMatches: begin.payload.parsed?.correlationKey === turn?.turn_id }
    );
    const missingIntent = await sessI.client.call(
      "lucy_begin_question",
      { question: `${tag} 缺摘要` },
      { id: `${tag}-begin-missing-intent` }
    );
    rec.check(
      "ID-I_begin_missing_intentSummary_param_error",
      missingIntent.status === 200 && missingIntent.payload.isError === true && /intentSummary/.test(missingIntent.payload.text),
      { httpStatus: missingIntent.status, isError: missingIntent.payload.isError }
    );
  }

  // ID-B browse-only: begin must not be listed or callable.
  const sessB = await freshSession(ctx, "ID-B");
  if (sessB.error) {
    rec.check("ID-B_session", false, { error: sessB.error });
  } else {
    const listB = await sessB.client.listTools();
    rec.check("ID-B_tools_list_hides_begin", listB.status === 200 && !listB.names.includes("lucy_begin_question") && !listB.names.includes("lucy_continue_question"), { tools: listB.names });
    rec.check("ID-B_tools_list_lists_lucy_catalog", listB.names.includes("lucy_catalog"), { tools: listB.names });
    if (!listB.names.includes("wiki_search")) {
      // Product ACL: a legacy user allow block exposes `lucy_catalog` via
      // wildcard tables but hides context tools (`wiki_search`) when
      // `legacyAllow=true`. A role cannot expose `lucy_catalog` without a
      // data-plane capability. Record the remaining fixture as unproven.
      rec.missingFixture("browse_only_wiki_search_hidden_by_legacy_allow:ID-B");
    }
    const beginB = await sessB.client.call("lucy_begin_question", { intentSummary: `${tag} 浏览`, question: `${tag} 浏览` }, { id: `${tag}-begin-b` });
    rec.check("ID-B_begin_refused", beginB.status === 200 && beginB.payload.isError === true, { httpStatus: beginB.status, isError: beginB.payload.isError });
  }

  // ID-N: valid token with no Agent role binding. Initialization is allowed;
  // begin must be refused and must not create an inquiry row.
  const sessN = await freshSession(ctx, "ID-N");
  if (sessN.error) {
    rec.check("ID-N_session", false, { error: sessN.error });
  } else {
    const beforeN = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-N"]])[0].n;
    const listN = await sessN.client.listTools();
    const beginN = await sessN.client.call("lucy_begin_question", { intentSummary: `${tag} 未绑定`, question: `${tag} 未绑定` }, { id: `${tag}-begin-n` });
    const afterN = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-N"]])[0].n;
    rec.check(
      "ID-N_tools_list_has_no_data_or_begin",
      listN.status === 200 && !listN.names.includes("lucy_begin_question") && !listN.names.includes("lucy_query"),
      { status: listN.status, tools: listN.names }
    );
    rec.check(
      "ID-N_begin_refused_without_row",
      beginN.payload.isError === true && afterN === beforeN,
      { isError: beginN.payload.isError, reason: beginN.payload.text.slice(0, 200), before: beforeN, after: afterN }
    );
  }

  // ID-U: participation unknown via a missing role. It must not be treated as
  // inactive, and it must not register an inquiry.
  const sessU = await freshSession(ctx, "ID-U");
  if (sessU.error) {
    rec.check("ID-U_session", false, { error: sessU.error });
  } else {
    const beforeU = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-U"]])[0].n;
    containerWriteText(
      ctx.lucyContainer,
      caliberSessionPath(caliberScope(ctx, "ID-U", sessU.sid)),
      "{not-json"
    );
    const listU = await sessU.client.listTools();
    const beginU = await sessU.client.call("lucy_begin_question", { intentSummary: `${tag} 未知`, question: `${tag} 未知` }, { id: `${tag}-begin-u` });
    const afterU = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-U"]])[0].n;
    rec.check("ID-U_tools_list_has_no_begin", listU.status === 200 && !listU.names.includes("lucy_begin_question"), { status: listU.status, tools: listU.names });
    rec.check(
      "ID-U_begin_refused_without_row",
      beginU.payload.isError === true && afterU === beforeU,
      { isError: beginU.payload.isError, reason: beginU.payload.text.slice(0, 200), before: beforeU, after: afterU }
    );
  }

  // Active binding phase: publish the real binding asset and committed
  // credential, then restore the inactive registry in finally.
  let bindingPublished = false;
  try {
    await publishCaliberBindingAndRestart(ctx.lucyContainer, ctx.webuiUrl);
    bindingPublished = true;

    // ID-A: a committed scope plus the published binding produces a real
    // activeBindingId.
    const sessA = await freshSession(ctx, "ID-A");
    if (sessA.error) {
      rec.check("ID-A_session", false, { error: sessA.error });
    } else {
      writeCaliberSession(
        ctx.lucyContainer,
        committedCaliberSession({ scopeKey: caliberScope(ctx, "ID-A", sessA.sid), turnId: `${tag}-fixture-a` })
      );
      const beforeA = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-A"]])[0].n;
      const listA = await sessA.client.listTools();
      const beginA = await sessA.client.call("lucy_begin_question", { intentSummary: `${tag} 已开题`, question: `${tag} 已开题` }, { id: `${tag}-begin-a` });
      const afterA = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-A"]])[0].n;
      rec.check("ID-A_tools_list_lists_begin", listA.status === 200 && listA.names.includes("lucy_begin_question"), { tools: listA.names });
      rec.check(
        "ID-A_active_begin_allowed",
        beginA.status === 200 && beginA.payload.isError !== true,
        { isError: beginA.payload.isError, reason: beginA.payload.text.slice(0, 240) }
      );
      rec.check("ID-A_active_begin_adds_row", afterA === beforeA + 1, { before: beforeA, after: afterA });
      rec.check(
        "ID-A_active_begin_binding_id",
        beginA.payload.parsed?.activeBindingId === "iqc_v043_binding",
        { activeBindingId: beginA.payload.parsed?.activeBindingId ?? null }
      );
    }

    // ID-F: active -> inactive participation flip.
    const sessF = await freshSession(ctx, "ID-F");
    if (sessF.error) {
      rec.check("ID-F_session", false, { error: sessF.error });
    } else {
      const scopeF = caliberScope(ctx, "ID-F", sessF.sid);
      writeCaliberSession(ctx.lucyContainer, committedCaliberSession({ scopeKey: scopeF, turnId: `${tag}-fixture-f` }));
      const activeF = await sessF.client.call("lucy_begin_question", { intentSummary: `${tag} 翻转前`, question: `${tag} 翻转前` }, { id: `${tag}-begin-f-active` });
      rec.check(
        "ID-F_active_begin_allowed",
        activeF.payload.isError !== true && activeF.payload.parsed?.activeBindingId === "iqc_v043_binding",
        { isError: activeF.payload.isError, activeBindingId: activeF.payload.parsed?.activeBindingId ?? null }
      );
      writeCaliberSession(ctx.lucyContainer, inactiveCaliberSession({ scopeKey: scopeF, turnId: `${tag}-fixture-f2` }));
      const inactiveF = await sessF.client.call("lucy_begin_question", { intentSummary: `${tag} 翻转后`, question: `${tag} 翻转后` }, { id: `${tag}-begin-f-inactive` });
      const turnF = latestTurnForSession(ctx, sessF.sid);
      rec.check(
        "ID-F_inactive_begin_attempt_recorded",
        inactiveF.status === 200,
        { isError: inactiveF.payload.isError, reason: inactiveF.payload.text.slice(0, 200), turn: summarizeTurn(turnF) }
      );
      rec.missingFixture("participation_flip_base_stop_prompt_missing:ID-F");
    }

    // K: x-lucy-session-id scope with no mcp-session-id header.
    const sessK = await freshSession(ctx, "ID-A");
    if (!sessK.error) {
      writeCaliberSession(
        ctx.lucyContainer,
        committedCaliberSession({ scopeKey: caliberScope(ctx, "ID-A", sessK.sid), turnId: `${tag}-fixture-k` })
      );
      const beginK = await sessK.client.call(
        "lucy_begin_question",
        { intentSummary: `${tag} 作用域`, question: `${tag} 作用域` },
        { id: `${tag}-begin-k`, headers: { "mcp-session-id": "" } }
      );
      rec.check(
        "K_x_lucy_session_scope_binding_id",
        beginK.status === 200 && beginK.payload.isError !== true && beginK.payload.parsed?.activeBindingId === "iqc_v043_binding",
        { isError: beginK.payload.isError, activeBindingId: beginK.payload.parsed?.activeBindingId ?? null, reason: beginK.payload.text.slice(0, 240) }
      );
    }
  } finally {
    if (bindingPublished) {
      try {
        await removeCaliberBindingAndRestart(ctx.lucyContainer, ctx.webuiUrl);
        rec.check("caliber_binding_removed", true, null);
      } catch (error) {
        rec.check("caliber_binding_removed", false, { error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  // ID-D / ID-AD: global deny_tools. This is a separate configuration phase;
  // clear it in finally so later cases are not contaminated.
  try {
    const denyRestart = await setGlobalDenyToolsAndRestart(ctx.lucyContainer, ctx.webuiUrl, ["lucy_begin_question"]);
    rec.check("ID-D_deny_restart_ready", denyRestart.ok === true, { health: denyRestart.health ?? null });
    for (const label of ["ID-D", "ID-AD"]) {
      const sess = await freshSession(ctx, label);
      if (sess.error) {
        rec.check(`${label}_deny_session`, false, { error: sess.error });
        continue;
      }
      const list = await sess.client.listTools();
      const begin = await sess.client.call("lucy_begin_question", { intentSummary: `${tag} 全局禁用`, question: `${tag} 全局禁用` }, { id: `${tag}-begin-${label}-deny` });
      rec.check(
        `${label}_begin_hidden_and_refused`,
        list.status === 200 && !list.names.includes("lucy_begin_question") && begin.payload.isError === true,
        { tools: list.names, isError: begin.payload.isError, reason: begin.payload.text.slice(0, 200) }
      );
    }
  } finally {
    const clearRestart = await setGlobalDenyToolsAndRestart(ctx.lucyContainer, ctx.webuiUrl, []);
    rec.check("deny_tools_cleared", clearRestart.ok === true, { health: clearRestart.health ?? null });
  }

  // Observed tools/list participation matrix across the provisioned identities.
  const matrix = {};
  for (const label of Object.keys(USER_ID)) {
    if (["ID-I", "ID-B", "ID-N", "ID-U", "ID-A", "ID-F"].includes(label)) continue;
    const sess = await freshSession(ctx, label);
    if (sess.error) {
      matrix[label] = { ok: false, error: sess.error };
      continue;
    }
    const list = await sess.client.listTools();
    matrix[label] = {
      ok: sess.ok && list.status === 200,
      tools: list.names,
      hasBegin: list.names.includes("lucy_begin_question")
    };
  }

  // Remaining unproven K sub-fixtures: legacy budget scope, budget-off
  // instance, budget-read failure and active-begin insert failure.
  rec.missingFixture("scope_and_budget_fixtures_missing:K(legacy,budget_off,budget_read_failure,active_begin_insert_failure)");
  return rec.result({ observedMatrix: matrix, sampledAtTag: tag });
}

// ─── IQC-02 ────────────────────────────────────────────────────────────────

async function case02(ctx) {
  const rec = createRecorder();
  const tag = `IQC02-${Date.now().toString(36)}`;
  const marker = `HYG${tag}`;
  const questionText = `${marker} 营业额\n  按区域`;
  const startIso = new Date().toISOString();

  const sess = await freshSession(ctx, "ID-I");
  if (sess.error) {
    rec.check("ID-I_session", false, { error: sess.error });
    return rec.result();
  }
  const before = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-I"]])[0].n;
  const askId = `${tag}-ask`;
  const ask = await sess.client.call("lucy_query", { ...QUERY_ARGS, question: questionText }, { id: askId });
  const afterAsk = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-I"]])[0].n;
  const turn = latestTurnForSession(ctx, sess.sid);
  rec.check("param_question_call_ok", ask.status === 200 && !ask.payload.isError, { httpStatus: ask.status, isError: ask.payload.isError });
  rec.check("param_question_creates_one_row", afterAsk === before + 1, { before, after: afterAsk });
  rec.check(
    "param_question_row_shape",
    Boolean(turn) && turn.capture_path === "param" && turn.question_source === "reported" && turn.question_text === questionText,
    summarizeTurn(turn)
  );

  const followIds = [];
  for (let i = 1; i <= 3; i += 1) {
    const id = `${tag}-follow-${i}`;
    followIds.push(id);
    const r = await sess.client.call("lucy_query", QUERY_ARGS, { id });
    rec.check(`follow_without_question_${i}_ok`, r.status === 200 && !r.payload.isError, { httpStatus: r.status, isError: r.payload.isError });
    const rows = accessRowsByRequestId(ctx, id);
    rec.check(
      `follow_without_question_${i}_attaches_to_row`,
      rows.length === 1 && rows[0].lucy_turn_id === turn?.turn_id,
      { lucyTurnId: rows[0]?.lucy_turn_id ?? null, attributionMode: rows[0]?.turn_attribution_mode ?? null, associationStatus: rows[0]?.association_status ?? null }
    );
  }
  const afterFollows = auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE user_id = ?", [USER_ID["ID-I"]])[0].n;
  rec.check("follow_without_question_adds_no_row", afterFollows === afterAsk, { count: afterFollows });

  const caseRequestIds = [askId, ...followIds];
  const accessRows = auditQuery(
    ctx,
    `SELECT * FROM access_log WHERE user_id = ? AND request_id IN (${caseRequestIds.map(() => "?").join(",")})`,
    [USER_ID["ID-I"], ...caseRequestIds]
  );
  const accessText = JSON.stringify(accessRows);
  const markerInAccess = accessRows.filter((row) => JSON.stringify(row).includes(marker)).length;
  const forbiddenKeysInAccess = accessRows.filter((row) => {
    const summary = `${row.args_summary ?? ""} ${row.args_exec ?? ""}`;
    return summary.includes('"question"') || summary.includes('"followUp"');
  }).length;
  rec.check("hygiene_access_log_no_marker", markerInAccess === 0, { markerHits: markerInAccess, rows: accessRows.length });
  rec.check("hygiene_access_log_no_question_or_followup_keys", forbiddenKeysInAccess === 0, { rowsWithKeys: forbiddenKeysInAccess });

  const regRows = auditQuery(
    ctx,
    `SELECT * FROM inquiry_registration_requests WHERE request_id IN (${caseRequestIds.map(() => "?").join(",")})`,
    caseRequestIds
  );
  rec.check("hygiene_registration_requests_no_marker", !JSON.stringify(regRows).includes(marker), { rows: regRows.length });

  const traceRows = auditQuery(ctx, "SELECT * FROM trace_events WHERE created_at >= ?", [startIso]);
  const markerInTrace = traceRows.filter((row) => JSON.stringify(row).includes(marker)).length;
  rec.check("hygiene_trace_events_no_marker", markerInTrace === 0, { markerHits: markerInTrace, rows: traceRows.length });

  const otherTurns = auditQuery(
    ctx,
    "SELECT * FROM conversation_turns WHERE question_text LIKE ? AND turn_id != ?",
    [`%${marker}%`, turn?.turn_id ?? ""]
  );
  rec.check("hygiene_only_inquiry_row_holds_original_text", otherTurns.length === 0, { otherRowsWithMarker: otherTurns.length });

  let logHits = null;
  try {
    const logs = dockerLogs(ctx.lucyContainer, "30m");
    logHits = logs.includes(marker) ? 1 : 0;
  } catch (error) {
    logHits = -1;
  }
  rec.check("hygiene_container_logs_no_marker", logHits === 0, { markerHits: logHits });

  // J: begin-path journey file. Only the active binding path writes the
  // journey, so use a committed active scope and assert the stored value.
  const journeyText = `${marker} 旅程原文\n  第二行`;
  let jBindingPublished = false;
  try {
    await publishCaliberBindingAndRestart(ctx.lucyContainer, ctx.webuiUrl);
    jBindingPublished = true;
    const sessJourney = await freshSession(ctx, "ID-A");
    if (sessJourney.error) {
      rec.check("J_journey_session", false, { error: sessJourney.error });
    } else {
      writeCaliberSession(
        ctx.lucyContainer,
        committedCaliberSession({ scopeKey: caliberScope(ctx, "ID-A", sessJourney.sid), turnId: `${tag}-fixture-journey` })
      );
      const beginJourney = await sessJourney.client.call(
        "lucy_begin_question",
        { intentSummary: `${tag} 旅程`, question: journeyText },
        { id: `${tag}-begin-journey` }
      );
      const journey = readJourney(ctx.lucyContainer, journeyScope(ctx, "ID-A", sessJourney.sid));
      rec.check(
        "J_begin_writes_journey_question",
        beginJourney.status === 200 && Boolean(journey?.questionWrittenAt) && journey?.question === journeyText,
        { httpStatus: beginJourney.status, isError: beginJourney.payload.isError, journey: journey ? { question: journey.question, questionWrittenAt: journey.questionWrittenAt } : null }
      );
      rec.check(
        "J_journey_question_is_stored_value",
        typeof journey?.question === "string" && journey.question === journeyText && journey.question.length <= 500,
        { questionLength: journey?.question?.length ?? null }
      );
    }
  } finally {
    if (jBindingPublished) {
      try {
        await removeCaliberBindingAndRestart(ctx.lucyContainer, ctx.webuiUrl);
        rec.check("J_caliber_binding_removed", true, null);
      } catch (error) {
        rec.check("J_caliber_binding_removed", false, { error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  rec.missingFixture("journey_privacy_off_and_gate_fixture_missing:J(privacy_off_instance,gate_oracle)");
  rec.missingFixture("active_begin_fault_and_d9_fixture_missing:K(persist_failed),D9_two_active_begins");
  return rec.result({ accessLogTextLength: accessText.length, turn: summarizeTurn(turn) });
}

// ─── IQC-03 ────────────────────────────────────────────────────────────────

async function case03(ctx) {
  const rec = createRecorder();
  const tag = `IQC03-${Date.now().toString(36)}`;
  const textA = `${tag} 问题甲 按区域`;
  const textC = `${tag} 问题丙 不同文本`;
  const textD = `${tag} 问题丁 复用请求ID`;
  const textFollow = `${tag} 追问文本 同文本`;
  const userId = USER_ID["ID-I"];

  const sess = await freshSession(ctx, "ID-I");
  if (sess.error) {
    rec.check("ID-I_session", false, { error: sess.error });
    return rec.result();
  }
  const c = sess.client;
  const sid = sess.sid;
  const countTurns = () => auditQuery(ctx, "SELECT count(*) AS n FROM conversation_turns WHERE session_id = ?", [sid])[0].n;
  const callWith = async (id, question, extra = {}) => c.call("lucy_query", { ...QUERY_ARGS, question, ...extra }, { id });

  // 1. First inquiry in the session is relation=new.
  const reqA = `${tag}-req-A`;
  await callWith(reqA, textA);
  const rowA = latestTurnForSession(ctx, sid);
  rec.check(
    "first_inquiry_is_new",
    countTurns() === 1 && rowA?.relation === "new" && rowA?.prev_inquiry_id === null && rowA?.question_text === textA && rowA?.capture_path === "param",
    summarizeTurn(rowA)
  );

  // 2. Same text without followUp declaration merges (Q same-text pair: no new row).
  const reqSame = `${tag}-req-same`;
  await callWith(reqSame, textA);
  const sameAccess = accessRowsByRequestId(ctx, reqSame)[0];
  rec.check(
    "same_text_undeclared_adds_no_row_and_attaches",
    countTurns() === 1 && sameAccess?.lucy_turn_id === rowA?.turn_id && sameAccess?.association_status === "confirmed",
    { count: countTurns(), lucyTurnId: sameAccess?.lucy_turn_id ?? null, associationStatus: sameAccess?.association_status ?? null }
  );

  // 3. Same JSON-RPC request id replay does not add a row.
  const reqB = `${tag}-req-B`;
  await callWith(reqB, textA);
  const regB1 = registrationRowsByRequestId(ctx, reqB);
  rec.check(
    "request_B_same_text_merges_to_A",
    countTurns() === 1 && regB1.length === 1 && regB1[0].result_inquiry_id === rowA?.turn_id,
    { count: countTurns(), registrationRows: regB1.length, resultMatchesA: regB1[0]?.result_inquiry_id === rowA?.turn_id }
  );
  await callWith(reqB, textA);
  const regB2 = registrationRowsByRequestId(ctx, reqB);
  rec.check(
    "same_request_id_replay_adds_no_row_and_keeps_A",
    countTurns() === 1 && regB2.length === 1 && regB2[0].result_inquiry_id === rowA?.turn_id,
    { count: countTurns(), registrationRows: regB2.length, resultMatchesA: regB2[0]?.result_inquiry_id === rowA?.turn_id }
  );

  // 4. Different text C creates a new inquiry, relation=unspecified with correct prev.
  const reqC = `${tag}-req-C`;
  await callWith(reqC, textC);
  const rowC = latestTurnForSession(ctx, sid);
  rec.check(
    "different_text_creates_unspecified_with_prev",
    countTurns() === 2
      && rowC?.question_text === textC
      && rowC?.relation === "unspecified"
      && rowC?.prev_inquiry_id === rowA?.turn_id
      && rowC?.prev_inquiry_no === rowA?.inquiry_no
      && rowC?.follow_up_of === null,
    summarizeTurn(rowC)
  );

  // 5. Replay B after C still resolves to A (request record, not current inquiry).
  await callWith(reqB, textA);
  const regB3 = registrationRowsByRequestId(ctx, reqB);
  rec.check(
    "replay_B_after_C_still_returns_A_without_new_row",
    countTurns() === 2 && regB3.length === 1 && regB3[0].result_inquiry_id === rowA?.turn_id,
    { count: countTurns(), resultMatchesA: regB3[0]?.result_inquiry_id === rowA?.turn_id }
  );

  // 6. Same request id C reused with different content is a new request.
  await callWith(reqC, textD);
  const rowD = latestTurnForSession(ctx, sid);
  rec.check(
    "same_request_id_different_content_is_new_request",
    countTurns() === 3
      && rowD?.question_text === textD
      && rowD?.relation === "unspecified"
      && rowD?.prev_inquiry_id === rowC?.turn_id,
    summarizeTurn(rowD)
  );

  // 7. Same text with followUp=true always creates a follow_up inquiry.
  const reqF = `${tag}-req-F`;
  await callWith(reqF, textFollow, { followUp: true });
  const rowF = latestTurnForSession(ctx, sid);
  rec.check(
    "explicit_followup_creates_follow_up_row",
    countTurns() === 4
      && rowF?.question_text === textFollow
      && rowF?.relation === "follow_up"
      && rowF?.prev_inquiry_id === rowD?.turn_id
      && rowF?.follow_up_of === rowD?.turn_id
      && rowF?.prev_inquiry_no === rowD?.inquiry_no,
    summarizeTurn(rowF)
  );

  // 8. Backfill last activity to 31 minutes ago: same text creates a new row.
  backfillSessionActivity(ctx, sid, [rowF.turn_id], 31);
  const reqAfter = `${tag}-req-after-31m`;
  await callWith(reqAfter, textFollow);
  const rowG = latestTurnForSession(ctx, sid);
  rec.check(
    "same_text_after_31m_inactivity_creates_new_row",
    countTurns() === 5
      && rowG?.turn_id !== rowF?.turn_id
      && rowG?.question_text === textFollow
      && rowG?.relation === "unspecified",
    summarizeTurn(rowG)
  );

  return rec.result({
    sessionId: sid,
    inquiryTrail: [rowA, rowC, rowD, rowF, rowG].map(summarizeTurn)
  });
}

// ─── IQC-06 ────────────────────────────────────────────────────────────────

// ─── IQC-04 ────────────────────────────────────────────────────────────────

async function case04(ctx) {
  const rec = createRecorder();
  const tag = `IQC04-${Date.now().toString(36)}`;
  const sess = await freshSession(ctx, "ID-R");
  if (sess.error) {
    rec.check("ID-R_session", false, { error: sess.error });
    return rec.result();
  }

  const sql = "SELECT row_id FROM superstore_orders WHERE region='East' AND is_deleted=0 ORDER BY row_id";
  let expectedRows = [];
  try {
    const raw = dockerExec(ctx.demoDbContainer, [
      "mysql", "-ulucy", "-plucy_demo", "-D", "dataforai", "-N", "-B", "-e", sql
    ]);
    expectedRows = raw.split("\n").map((line) => line.trim()).filter(Boolean);
  } catch (error) {
    rec.check("row_policy_oracle_read", false, { error: error instanceof Error ? error.message : String(error) });
    return rec.result();
  }
  rec.check("row_policy_oracle_non_empty", expectedRows.length > 0, { count: expectedRows.length });

  const queryArgs = {
    connectionId: "demo-mysql",
    measures: ["superstore_orders.total_sales"],
    dimensions: [{ field: "superstore_orders.row_id" }],
    limit: 1000
  };
  const plain = await sess.client.call("lucy_query", queryArgs, { id: `${tag}-plain` });
  const withQuestion = await sess.client.call(
    "lucy_query",
    { ...queryArgs, question: `${tag} 不应影响行权限`, followUp: false },
    { id: `${tag}-question` }
  );
  const plainRows = collectRowIds(plain.payload.parsed).sort();
  const questionRows = collectRowIds(withQuestion.payload.parsed).sort();
  const plainSet = new Set(plainRows);
  const expectedSet = new Set(expectedRows);
  const sameRowSet = plainSet.size === expectedSet.size
    && [...expectedSet].every((rowId) => plainSet.has(rowId));
  rec.check(
    "row_policy_plain_query_ok",
    plain.status === 200 && plain.payload.isError !== true,
    { httpStatus: plain.status, isError: plain.payload.isError, text: plain.payload.text.slice(0, 240) }
  );
  rec.check(
    "row_policy_visible_rows_match_oracle",
    sameRowSet,
    { actualCount: plainRows.length, expectedCount: expectedRows.length, actualSample: plainRows.slice(0, 5), expectedSample: expectedRows.slice(0, 5) }
  );
  rec.check(
    "row_policy_question_arg_does_not_change_rows",
    JSON.stringify(questionRows) === JSON.stringify(plainRows),
    { plainCount: plainRows.length, questionCount: questionRows.length }
  );

  // Upstream request-body observation (fixture U) is still not delivered;
  // record it explicitly instead of claiming the pair-equality half of IQC-04.
  rec.missingFixture("upstream_observation_fixture_missing:IQC-04");
  return rec.result({ expectedRows: expectedRows.length, plainRows: plainRows.length });
}

async function case06(ctx) {
  const rec = createRecorder();
  const tag = `IQC06-${Date.now().toString(36)}`;
  const textA = `${tag} 原文甲`;

  const sessI1 = await freshSession(ctx, "ID-I");
  const sessI2 = await freshSession(ctx, "ID-I");
  const sessG = await freshSession(ctx, "ID-G");
  if (sessI1.error || sessI2.error || sessG.error) {
    rec.check("sessions_ready", false, { i1: sessI1.error ?? null, i2: sessI2.error ?? null, g: sessG.error ?? null });
    return rec.result();
  }
  const askId = `${tag}-ask`;
  await sessI1.client.call("lucy_query", { ...QUERY_ARGS, question: textA }, { id: askId });
  const rowA = latestTurnForSession(ctx, sessI1.sid);
  rec.check("setup_inquiry_created", Boolean(rowA) && rowA.question_text === textA, summarizeTurn(rowA));

  // Same identity + same session valid correlation key attaches normally.
  const legalId = `${tag}-legal`;
  const legal = await sessI1.client.call("lucy_query", QUERY_ARGS, { id: legalId, headers: { "x-lucy-turn-id": rowA.turn_id } });
  const legalRow = accessRowsByRequestId(ctx, legalId)[0];
  rec.check(
    "same_identity_same_session_key_attaches",
    legal.status === 200 && legal.payload.isError === false
      && legalRow?.lucy_turn_id === rowA.turn_id
      && legalRow?.association_status === "confirmed"
      && legalRow?.turn_attribution_mode === "explicit",
    { lucyTurnId: legalRow?.lucy_turn_id ?? null, associationStatus: legalRow?.association_status ?? null, mode: legalRow?.turn_attribution_mode ?? null }
  );

  const rejected = async (name, sess, id, headers, expectReason = "conflict") => {
    const r = await sess.client.call("lucy_query", QUERY_ARGS, { id, headers });
    const row = accessRowsByRequestId(ctx, id)[0];
    rec.check(
      name,
      r.status === 200 && r.payload.isError === false
        && row?.lucy_turn_id === null
        && row?.association_status === expectReason
        && !String(r.payload.text).includes(textA),
      {
        httpStatus: r.status,
        isError: r.payload.isError,
        lucyTurnId: row?.lucy_turn_id ?? null,
        associationStatus: row?.association_status ?? null,
        effectiveAssociationStatus: row?.effective_association_status ?? null,
        attributionReason: row?.turn_attribution_reason ?? null
      }
    );
    return { r, row };
  };

  // Cross identity, cross session, forged x-lucy-session-id header.
  await rejected("cross_identity_key_is_conflict_and_call_executes", sessG, `${tag}-cross`, { "x-lucy-turn-id": rowA.turn_id });
  await rejected("cross_session_key_is_conflict_and_call_executes", sessI2, `${tag}-cross-sess`, { "x-lucy-turn-id": rowA.turn_id });
  await rejected(
    "forged_x_lucy_session_id_does_not_attach",
    sessI2,
    `${tag}-forged`,
    { "x-lucy-turn-id": rowA.turn_id, "x-lucy-session-id": sessI1.sid }
  );

  // No session id at all (client never initialized / no mcp-session-id).
  const noSess = newClient(ctx, "ID-I");
  const noSessId = `${tag}-nosess`;
  const noSessRes = await noSess.client.call("lucy_query", QUERY_ARGS, { id: noSessId, headers: { "x-lucy-turn-id": rowA.turn_id } });
  const noSessRow = accessRowsByRequestId(ctx, noSessId)[0];
  rec.check(
    "no_session_id_key_is_session_missing_and_call_executes",
    noSessRes.status === 200 && noSessRes.payload.isError === false
      && noSessRow?.lucy_turn_id === null
      && noSessRow?.turn_attribution_reason === "session_missing",
    {
      httpStatus: noSessRes.status,
      isError: noSessRes.payload.isError,
      lucyTurnId: noSessRow?.lucy_turn_id ?? null,
      attributionReason: noSessRow?.turn_attribution_reason ?? null
    }
  );

  // Expired key: backfill inquiry activity beyond 24h.
  backfillSessionActivity(ctx, sessI1.sid, [rowA.turn_id], 25 * 60);
  await rejected("expired_key_is_conflict", sessI1, `${tag}-expired`, { "x-lucy-turn-id": rowA.turn_id });

  // Deleted key: remove the inquiry row then present its key.
  sqliteWrite(ctx.lucyContainer, "audit", "DELETE FROM conversation_turns WHERE turn_id = ?", [rowA.turn_id]);
  await rejected("deleted_key_is_conflict", sessI1, `${tag}-deleted`, { "x-lucy-turn-id": rowA.turn_id });

  rec.missingFixture("budget_baseline_fixture_missing:IQC-06");
  return rec.result({ inquiryTurnId: rowA.turn_id });
}

// ─── IQC-07 ────────────────────────────────────────────────────────────────

async function waitForCall(ctx, id) {
  const deadline = Date.now() + 8000;
  do {
    const rows = accessRowsByRequestId(ctx, id);
    if (rows.length) return rows;
    await new Promise(resolve => setTimeout(resolve, 150));
  } while (Date.now() < deadline);
  return [];
}

export function checkRestartBinding({ original, sid, resumed, fresh, freshSid }) {
  const linked = (sample, session) => sample.ok && sample.calls.length === 1 && sample.turns.length === 1
    && sample.calls[0].lucy_turn_id === sample.turns[0].turn_id && sample.calls[0].lucy_session_id === session;
  const reused = Boolean(original && sid) && linked(resumed, sid) && resumed.turns[0].turn_id === original;
  // Only an explicit session-not-found response allows initialize as the sole
  // positive branch. Network errors or application failures are not evidence.
  const expired = resumed.status === 404 && resumed.turns.length === 1 &&
    resumed.turns[0].turn_id === original && resumed.calls.every(row => !row.lucy_turn_id);
  const independent = Boolean(original && sid && freshSid && sid !== freshSid) && linked(fresh, freshSid)
    && fresh.turns[0].turn_id !== original && fresh.turns[0].prev_inquiry_id === null;
  return { reused, expired, independent };
}

async function checkAfterRestart(ctx, rec, tag, session, question, original) {
  const inspect = () => dockerInspect(ctx.lucyContainer);
  const before = inspect();
  verifyControlTarget(before, ctx, false);
  const ready = await restartLucy(ctx.lucyContainer, ctx.webuiUrl);
  const after = inspect();
  verifyControlTarget(after, ctx, false);
  if (!rec.check("proxy_restart_same_volume", ready.ok && after.Id === before.Id &&
    after.State.StartedAt !== before.State.StartedAt)) return;
  const observe = async (s, label) => {
    const id = tag + label;
    const result = await s.client.call("lucy_query", { ...QUERY_ARGS, question }, { id });
    const calls = await waitForCall(ctx, id);
    const turns = auditQuery(ctx, "SELECT turn_id, prev_inquiry_id FROM conversation_turns WHERE session_id=? AND question_text=?",
      [s.sid, question]);
    return { calls, turns, status: result.status, ok: result.status === 200 && !!result.json?.result && !result.payload.isError };
  };
  const resumed = await observe(session, "-resume");
  const next = await freshSession(ctx, "ID-I");
  if (!rec.check("restart_fresh_initialize", next.ok)) return;
  const fresh = await observe(next, "-fresh");
  const proof = checkRestartBinding({ original, sid: session.sid, resumed, fresh, freshSid: next.sid });
  rec.check("restart_original_session", proof.reused || proof.expired,
    { status: resumed.status, reused: proof.reused, expired: proof.expired, rows: resumed.calls.length });
  rec.check("restart_new_session_independent", proof.independent, { status: fresh.status, rows: fresh.calls.length });
}

async function case07(ctx) {
  const rec = createRecorder();
  const tag = `IQC07-${Date.now().toString(36)}`;
  const userId = USER_ID["ID-I"];

  // 5 concurrent identical undeclared requests in one session -> 1 row.
  const sessA = await freshSession(ctx, "ID-I");
  if (sessA.error) {
    rec.check("session_A", false, { error: sessA.error });
    return rec.result();
  }
  const sameText = `${tag} 并发同文本`;
  const sameCalls = await Promise.all(
    [0, 1, 2, 3, 4].map((i) => sessA.client.call("lucy_query", { ...QUERY_ARGS, question: sameText }, { id: `${tag}-same-${i}` }))
  );
  const sameRows = auditQuery(
    ctx,
    "SELECT turn_id FROM conversation_turns WHERE session_id = ? AND question_text = ?",
    [sessA.sid, sameText]
  );
  rec.check(
    "five_concurrent_same_text_creates_one_row",
    sameRows.length === 1 && sameCalls.every((r) => r.status === 200 && !r.payload.isError),
    { rows: sameRows.length, okCalls: sameCalls.filter((r) => r.status === 200 && !r.payload.isError).length }
  );

  // 2 concurrent different texts -> each 1 row, no cross prev.
  const sessB = await freshSession(ctx, "ID-I");
  if (sessB.error) {
    rec.check("session_B", false, { error: sessB.error });
    return rec.result();
  }
  const text1 = `${tag} 并发不同文本甲`;
  const text2 = `${tag} 并发不同文本乙`;
  const diffCalls = await Promise.all([
    sessB.client.call("lucy_query", { ...QUERY_ARGS, question: text1 }, { id: `${tag}-diff-1` }),
    sessB.client.call("lucy_query", { ...QUERY_ARGS, question: text2 }, { id: `${tag}-diff-2` })
  ]);
  const diffRows = auditQuery(
    ctx,
    "SELECT turn_id, question_text, relation, prev_inquiry_id FROM conversation_turns WHERE session_id = ? ORDER BY rowid",
    [sessB.sid]
  );
  const row1 = diffRows.find((r) => r.question_text === text1);
  const row2 = diffRows.find((r) => r.question_text === text2);
  // Writes are serialized inside the capture transaction, so the second
  // inquiry may legitimately reference the first as its prev; what must hold
  // is one row per text, no mutual/crossed prev cycle, and the second either
  // starts fresh or chains to the first as unspecified.
  const bothRoots = row1?.prev_inquiry_id === null && row2?.prev_inquiry_id === null;
  const chained1to2 = row1?.prev_inquiry_id === row2?.turn_id && row2?.prev_inquiry_id === null
    && row1?.relation === "unspecified" && row2?.relation === "new";
  const chained2to1 = row2?.prev_inquiry_id === row1?.turn_id && row1?.prev_inquiry_id === null
    && row2?.relation === "unspecified" && row1?.relation === "new";
  rec.check(
    "two_concurrent_different_texts_create_two_rows_without_cross_prev",
    diffRows.length === 2 && Boolean(row1) && Boolean(row2)
      && row1.turn_id !== row2.turn_id
      && (bothRoots || chained1to2 || chained2to1)
      && diffCalls.every((r) => r.status === 200 && !r.payload.isError),
    {
      rows: diffRows.length,
      row1Prev: row1?.prev_inquiry_id ?? null,
      row2Prev: row2?.prev_inquiry_id ?? null,
      row1Relation: row1?.relation ?? null,
      row2Relation: row2?.relation ?? null,
      bothRoots,
      chained1to2,
      chained2to1
    }
  );

  // 24h backfill: calls without question no longer attach to the expired inquiry.
  const expiredIds = diffRows.map((r) => r.turn_id);
  backfillSessionActivity(ctx, sessB.sid, expiredIds, 25 * 60);
  const after24hId = `${tag}-after-24h`;
  const after24h = await sessB.client.call("lucy_query", QUERY_ARGS, { id: after24hId });
  const after24hRows = await waitForCall(ctx, after24hId);
  const after24hRow = after24hRows[0];
  rec.check(
    "inquiry_over_24h_not_attached_for_plain_call",
    after24h.status === 200 && !after24h.payload.isError
      && after24hRows.length === 1 && !expiredIds.includes(after24hRow.lucy_turn_id),
    { lucyTurnId: after24hRow?.lucy_turn_id ?? null, attributionMode: after24hRow?.turn_attribution_mode ?? null }
  );

  // No session id: two identical texts each create their own row, marked session_missing.
  const noSessText = `${tag} 无会话同文本`;
  const ids = [`${tag}-nosess-1`, `${tag}-nosess-2`];
  for (const id of ids) {
    const made = newClient(ctx, "ID-I");
    await made.client.call("lucy_query", { ...QUERY_ARGS, question: noSessText }, { id });
  }
  const noSessTurns = auditQuery(
    ctx,
    "SELECT turn_id, session_id FROM conversation_turns WHERE user_id = ? AND question_text = ?",
    [userId, noSessText]
  );
  const noSessAccess = (await Promise.all(ids.map(id => waitForCall(ctx, id)))).flat();
  rec.check(
    "no_session_two_same_text_create_two_rows",
    noSessTurns.length === 2 && noSessTurns.every((t) => t.session_id === null),
    { rows: noSessTurns.length, sessions: noSessTurns.map((t) => t.session_id) }
  );
  rec.check(
    "no_session_calls_marked_session_missing",
    noSessAccess.length === 2 && noSessAccess.every((r) => r.turn_attribution_reason === "session_missing"),
    { reasons: noSessAccess.map((r) => r.turn_attribution_reason) }
  );

  if (ctx.restartProxy === true && sessA.ok && sameRows.length === 1) {
    await checkAfterRestart(ctx, rec, tag, sessA, sameText, sameRows[0].turn_id);
  } else rec.missingFixture("proxy_restart_flow_not_driven:IQC-07");
  return rec.result();
}

// ─── IQC-09 ────────────────────────────────────────────────────────────────

async function case09(ctx) {
  const rec = createRecorder();
  const tag = `IQC09-${Date.now().toString(36)}`;
  const inputs = Array.isArray(ctx.expected.inputs) ? ctx.expected.inputs : [];
  const byKey = Object.fromEntries(inputs.map((i) => [i.fixtureKey, i]));
  const userId = USER_ID["ID-I"];

  const verifyStored = (name, turn, fixture) => {
    const storedLen = typeof turn?.question_text === "string" ? [...turn.question_text].length : null;
    const ok = Boolean(turn)
      && turn.question_text === fixture.storedText
      && turn.question_original_length === fixture.originalCodePointLength
      && (turn.question_truncated === 1 || turn.question_truncated === true) === (fixture.truncated === true)
      && turn.question_scrub_hits === fixture.scrubHits;
    const observed = {
      fixtureKey: fixture.fixtureKey,
      expectedStoredCodePoints: fixture.storedCodePointLength ?? [...fixture.storedText].length,
      storedCodePoints: storedLen,
      expectedOriginalLength: fixture.originalCodePointLength,
      originalLength: turn?.question_original_length ?? null,
      expectedTruncated: fixture.truncated === true,
      truncated: turn?.question_truncated === 1 || turn?.question_truncated === true,
      expectedScrubHits: fixture.scrubHits,
      scrubHits: turn?.question_scrub_hits ?? null,
      storedTextMatches: turn?.question_text === fixture.storedText
    };
    if (fixture.preservesEmail) {
      observed.preservesEmail = typeof turn?.question_text === "string" && turn.question_text.includes(fixture.preservesEmail);
    }
    if (fixture.preservesMobile) {
      observed.preservesMobile = typeof turn?.question_text === "string" && turn.question_text.includes(fixture.preservesMobile);
    }
    rec.check(name, ok, observed);
  };

  for (const fixture of inputs) {
    if (fixture.fixtureKey === "input-q-8001-codepoints") continue; // covered via param + begin below
    const sess = await freshSession(ctx, "ID-I");
    if (sess.error) {
      rec.check(`${fixture.fixtureKey}_session`, false, { error: sess.error });
      continue;
    }
    const id = `${tag}-${fixture.fixtureKey}`;
    const r = await sess.client.call("lucy_query", { ...QUERY_ARGS, question: fixture.raw }, { id });
    rec.check(`${fixture.fixtureKey}_call_ok`, r.status === 200 && !r.payload.isError, { httpStatus: r.status, isError: r.payload.isError });
    const turn = latestTurnForSession(ctx, sess.sid);
    verifyStored(`${fixture.fixtureKey}_stored_value`, turn, fixture);
  }

  const overlong = byKey["input-q-8001-codepoints"];
  if (!overlong) {
    rec.missingFixture("oracle_input_missing:input-q-8001-codepoints");
  } else {
    // 8,001 code points via the main tool parameter path.
    const sessParam = await freshSession(ctx, "ID-I");
    if (!sessParam.error) {
      const id = `${tag}-8001-param`;
      const r = await sessParam.client.call("lucy_query", { ...QUERY_ARGS, question: overlong.raw }, { id });
      rec.check("8001_param_call_ok", r.status === 200 && !r.payload.isError, { httpStatus: r.status, isError: r.payload.isError });
      verifyStored("8001_param_stored_truncated", latestTurnForSession(ctx, sessParam.sid), overlong);
    } else {
      rec.check("8001_param_session", false, { error: sessParam.error });
    }

    // 8,001 code points via begin registration path.
    const sessBegin = await freshSession(ctx, "ID-I");
    if (!sessBegin.error) {
      const id = `${tag}-8001-begin`;
      const r = await sessBegin.client.call(
        "lucy_begin_question",
        { intentSummary: `${tag} 超长原文摘要`, question: overlong.raw },
        { id }
      );
      rec.check("8001_begin_call_ok", r.status === 200 && !r.payload.isError && r.payload.parsed?.ok === true, {
        httpStatus: r.status,
        isError: r.payload.isError,
        ok: r.payload.parsed?.ok ?? null
      });
      verifyStored("8001_begin_stored_truncated", latestTurnForSession(ctx, sessBegin.sid), overlong);
    } else {
      rec.check("8001_begin_session", false, { error: sessBegin.error });
    }
  }

  rec.missingFixture("journey_privacy_retention_fixture_missing:J(privacy_off_instance,journey_gate,8001_source_name),T(365d_retention_backfill)");
  return rec.result({ userId, fixturesChecked: inputs.map((i) => i.fixtureKey) });
}

// ─── IQC-10 ────────────────────────────────────────────────────────────────

async function case10(ctx) {
  const rec = createRecorder();
  const tag = `IQC10-${Date.now().toString(36)}`;

  // ID-G integration call class + inquiry base/current class.
  const sessG = await freshSession(ctx, "ID-G");
  if (sessG.error) {
    rec.check("ID-G_session", false, { error: sessG.error });
  } else {
    const id = `${tag}-g`;
    const r = await sessG.client.call("lucy_query", { ...QUERY_ARGS, question: `${tag} 集成身份` }, { id });
    const access = accessRowsByRequestId(ctx, id)[0];
    const turn = latestTurnForSession(ctx, sessG.sid);
    rec.check(
      "ID-G_call_class_integration",
      r.status === 200 && !r.payload.isError && access?.call_access_class === "integration",
      { callAccessClass: access?.call_access_class ?? null, evalMark: access?.eval_mark ?? null }
    );
    rec.check(
      "ID-G_inquiry_base_and_current_integration",
      turn?.inquiry_base_access_class === "integration" && turn?.inquiry_access_class === "integration",
      { baseAccessClass: turn?.inquiry_base_access_class ?? null, accessClass: turn?.inquiry_access_class ?? null }
    );
  }

  // ID-P eval-marked probe identity: call probe, inquiry base interactive -> current probe.
  const sessP = await freshSession(ctx, "ID-P");
  if (sessP.error) {
    rec.check("ID-P_session", false, { error: sessP.error });
  } else {
    const id = `${tag}-p`;
    const r = await sessP.client.call("lucy_query", { ...QUERY_ARGS, question: `${tag} 探针身份` }, { id });
    const access = accessRowsByRequestId(ctx, id)[0];
    const turn = latestTurnForSession(ctx, sessP.sid);
    rec.check(
      "ID-P_call_class_probe",
      r.status === 200 && !r.payload.isError && access?.call_access_class === "probe" && access?.eval_mark === 1,
      { callAccessClass: access?.call_access_class ?? null, evalMark: access?.eval_mark ?? null }
    );
    rec.check(
      "ID-P_inquiry_base_interactive_current_probe",
      turn?.inquiry_base_access_class === "interactive" && turn?.inquiry_access_class === "probe",
      { baseAccessClass: turn?.inquiry_base_access_class ?? null, accessClass: turn?.inquiry_access_class ?? null }
    );
  }

  // Client self-reported name does not change call class (ID-I with clientInfo.name=probe-client).
  const sessNamed = await freshSession(ctx, "ID-I", { clientName: "probe-client" });
  if (sessNamed.error) {
    rec.check("ID-I_named_session", false, { error: sessNamed.error });
  } else {
    const id = `${tag}-named`;
    const r = await sessNamed.client.call("lucy_query", { ...QUERY_ARGS, question: `${tag} 自报名称` }, { id });
    const access = accessRowsByRequestId(ctx, id)[0];
    rec.check(
      "client_reported_name_does_not_change_class",
      r.status === 200 && !r.payload.isError && access?.call_access_class === "interactive",
      { callAccessClass: access?.call_access_class ?? null }
    );
  }

  if (ctx.jointTrace) {
    const session = await freshSession(ctx, "ID-P");
    if (!session.ok) return blocked("joint_probe_session_unavailable", { checks: rec.checks });
    const checks = await runJointTraceChecks({
      ...ctx.jointTrace,
      readBase: turn => turnById(ctx, turn)?.inquiry_base_access_class,
      async begin() {
        const id = tag + "-wm-begin";
        const r = await session.client.call("lucy_begin_question", { question: id, intentSummary: id }, { id });
        const turn = r.payload.parsed?.correlationKey;
        const rows = accessRowsByRequestId(ctx, id);
        rec.check("wm_begin", r.status === 200 && !r.payload.isError && !!turn
          && rows.length === 1 && rows[0].lucy_turn_id === turn && rows[0].call_access_class === "interactive");
        // Scope by the actual correlation key, not by host/container clock skew.
        if (!turn) throw new Error("joint_begin_missing_turn");
        return { turn, query: { user: USER_ID["ID-P"], turnId: turn, source: "reported", traceSchema: 1, accessClass: "all" } };
      },
      async appendProbe(turn) {
        const id = tag + "-wm-probe";
        const r = await session.client.call("lucy_query", QUERY_ARGS, { id, headers: { "x-lucy-turn-id": turn } });
        const rows = auditQuery(ctx, "SELECT id, lucy_turn_id, call_access_class, eval_mark FROM access_log WHERE request_id = ?", [id]);
        rec.check("wm_real_probe_linked", r.status === 200 && !!r.json?.result && !r.payload.isError
          && rows.length === 1 && rows[0].lucy_turn_id === turn
          && rows[0].eval_mark === 1 && rows[0].call_access_class === "probe");
        return rows[0]?.id;
      }
    });
    for (const { name, ok, observed } of checks) rec.check(name, ok, observed);
    if (ctx.jointTrace.accessSequences) {
      for (const { name, ok, observed } of await runAccessSequences(ctx)) rec.check(name, ok, observed);
      if (ctx.jointTrace.accessControls) {
        try {
          const controls = await runAccessControls(ctx);
          rec.check("identity_change_preserves_original_and_restores", checkIdentityChange(controls.flip), controls.flip);
          const { before, capped, restored, capBytes } = controls;
          rec.check("response_buffer_limit_and_recovery", checkResponseBuffer(controls), { before, capped, restored, capBytes });
        } catch (error) {
          // Never persist subprocess diagnostics, YAML or private credentials.
          const code = /^iqc_[a-z_]+$/.test(error?.message) ? error.message : "control_interrupted";
          rec.check("access_controls_completed_and_restored", false, { code });
        }
      } else {
        rec.missingFixture("identity_change_and_response_buffer_fixture_missing:IQC-10");
      }
    } else {
      rec.missingFixture("probe_sequence_and_identity_change_fixtures_missing:IQC-10");
    }
    return rec.result({ atuRunId: ctx.jointTrace.runId, objectBindingsSha256: ctx.jointTrace.objectBindingsSha256 });
  } else {
    rec.missingFixture("legacy_row_and_watermark_fixture_missing:IQC-10(legacy_null_rows,ATU-02_03_watermark,probe_sequence_source_fixture)");
  }
  return rec.result();
}

// ─── artifact-backed cases ────────────────────────────────────────────────

async function case05(ctx) {
  const phaseResults = await loadArtifact(ctx.artifacts?.phaseResults);
  const evaluation = evaluatePhaseArtifacts(phaseResults, [
    "budget-off", "legacy", "budget-threshold", "legacy-threshold",
    "stable-automatic", "legacy-automatic", "stable-reopen", "legacy-reopen",
    "stable-automatic-reopen", "legacy-automatic-reopen"
  ]);
  const upgrade = phaseResults?.upgradeB1;
  if (evaluation.status !== "FAIL" && upgrade && ctx.manifest?.base?.imageDigest && ctx.manifest?.candidate?.imageDigest) {
    if (!checkBudgetUpgrade(upgrade, ctx.manifest)) {
      return { status: "FAIL", reason: "budget_upgrade_or_prompt_mismatch:IQC-05", evidence: { phases: phaseResults.phases } };
    }
    if (evaluation.status === "PASS") {
      if (!checkBudgetPhases(phaseResults.phases, upgrade)) {
        return { status: "FAIL", reason: "budget_phase_observation_mismatch:IQC-05", evidence: { phases: phaseResults.phases } };
      }
      const evidence = { phases: phaseResults.phases, upgradeB1Verified: true };
      const required = (await readdir(new URL("../../webui/server/__tests__/", import.meta.url)))
        .filter(name => /^question-budget(?:-.*)?\.test\.ts$/.test(name));
      const regression = phaseResults.regression;
      if (!regression) return blocked("budget_regression_link_missing:IQC-05", evidence);
      if (!checkBudgetRegression(regression, upgrade.arms.stable.after.sha, required)
        || regression.sha !== upgrade.arms.legacy.after.sha) {
        return { status: "FAIL", reason: "budget_regression_mismatch:IQC-05", evidence };
      }
      return { status: "PASS", reason: null, evidence: { ...evidence, upgrade, regression } };
    }
  }
  if (evaluation.status === "PASS") {
    return blocked("budget_frozen_upgrade_and_prompt_comparison_missing:IQC-05", { phases: phaseResults.phases });
  }
  if (evaluation.status === "FAIL") {
    return { status: "FAIL", reason: evaluation.reason, evidence: { phases: phaseResults?.phases ?? [] } };
  }
  return blocked(evaluation.reason, { phases: phaseResults?.phases ?? null });
}

async function case08(ctx) {
  const result = await loadArtifact(ctx.artifacts?.baseCompare);
  const evaluation = evaluateBaseCompareArtifact(result, "result_set_equal");
  if (evaluation.status === "PASS") {
    return { status: "PASS", reason: null, evidence: { artifact: "base-compare", observed: evaluation.observed } };
  }
  if (evaluation.status === "FAIL") {
    return { status: "FAIL", reason: evaluation.reason, evidence: { observed: evaluation.observed } };
  }
  return blocked(evaluation.reason, { artifact: result ? "base-compare" : null });
}

async function case11(ctx) {
  const result = await loadArtifact(ctx.artifacts?.baseCompare);
  const evaluation = evaluateBaseCompareArtifact(result, "query_p95_within_5pct");
  if (evaluation.status === "PASS") {
    return { status: "PASS", reason: null, evidence: { artifact: "base-compare", observed: evaluation.observed } };
  }
  if (evaluation.status === "FAIL") {
    return { status: "FAIL", reason: evaluation.reason, evidence: { observed: evaluation.observed } };
  }
  return blocked(evaluation.reason, { artifact: result ? "base-compare" : null });
}

async function case12(ctx) {
  const candidate = await loadArtifact(ctx.artifacts?.hostCandidate);
  const base = await loadArtifact(ctx.artifacts?.hostBase);
  const evaluation = evaluateHostCaptureArtifacts(candidate, base);
  if (evaluation.status === "PASS") {
    return {
      status: "PASS",
      reason: null,
      evidence: {
        artifact: "host-capture",
        candidate: { verdict: candidate?.verdict, questions: candidate?.questions?.length ?? 0 },
        base: { verdict: base?.verdict, questions: base?.questions?.length ?? 0 }
      }
    };
  }
  if (evaluation.status === "FAIL") {
    return { status: "FAIL", reason: evaluation.reason, evidence: { candidate: candidate?.verdict, base: base?.verdict } };
  }
  return blocked(evaluation.reason, { candidate: candidate?.verdict ?? null, base: base?.verdict ?? null });
}

// ─── dispatch ──────────────────────────────────────────────────────────────

const IMPLEMENTED = new Map([
  ["IQC-R0", caseR0],
  ["IQC-01", case01],
  ["IQC-02", case02],
  ["IQC-03", case03],
  ["IQC-04", case04],
  ["IQC-05", case05],
  ["IQC-06", case06],
  ["IQC-07", case07],
  ["IQC-08", case08],
  ["IQC-09", case09],
  ["IQC-10", case10],
  ["IQC-11", case11],
  ["IQC-12", case12]
]);

const NULL_FIXTURE_REASONS = new Map([
  ["IQC-04", "upstream_observation_and_row_policy_fixture_missing:IQC-04"]
]);

export async function runLiveCase(caseId, ctx) {
  const fn = IMPLEMENTED.get(caseId);
  if (fn) return fn(ctx);
  const reason = NULL_FIXTURE_REASONS.get(caseId) ?? "live_fixture_driver_missing";
  return blocked(reason, {
    requiredProfile: "v043",
    liveDriver: "iqc-live-driver-v1",
    fixtureStatus: "not_delivered"
  });
}

export const IQC_IMPLEMENTED_LIVE_CASES = Object.freeze([...IMPLEMENTED.keys()]);
