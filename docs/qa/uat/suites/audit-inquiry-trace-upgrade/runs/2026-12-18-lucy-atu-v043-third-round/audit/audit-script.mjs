import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { validateResolvedManifest, validateExpectedManifest } from "/Users/zhangxingchen/Projects/project-lucy/scripts/uat/atu-fixtures.mjs";
import { sqliteBatch, dockerInspect } from "/Users/zhangxingchen/Projects/project-lucy/scripts/uat/iqc-driver-lib.mjs";

const RUN = process.argv[2];
if (!RUN) { console.error("usage: node audit-expected-resolved.mjs <runDir>"); process.exit(2); }
const CONTAINER = "lucy-atu-v043-iso-20261218-lucy-1";
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const readJson = async (p) => { const raw = await readFile(p, "utf8"); return { path: p, sha256: sha256(raw), json: JSON.parse(raw) }; };
const shaFile = async (p) => { try { const buf = await readFile(p); return { exists: true, sha256: sha256(buf), bytes: buf.length }; } catch (e) { return { exists: false, error: String(e?.message ?? e) }; } };
const check = (id, ok, detail) => ({ id, ok: Boolean(ok), detail });

const prepare = await readJson(path.join(RUN, "prepare-manifest.json"));
const resolved = await readJson(path.join(RUN, "oracle/resolved-manifest.json"));
const expected = await readJson(path.join(RUN, "expected.json"));
const prewritten = await readJson(path.join(RUN, "fixture/scenario-plan.prewritten.json"));
const snapshot = await readJson(path.join(RUN, "fixture-output/expected.snapshot.json"));
const objectBindings = await readJson(path.join(RUN, "fixture-output/object-bindings.json"));
const seedReceipt = await readJson(path.join(RUN, "fixture-output/seed-receipt.json"));
const realSeedReceipt = await readJson(path.join(RUN, "fixture-output/real-seed-receipt.json"));
const oracleReport = await readJson(path.join(RUN, "oracle/oracle-report.json"));
const checkPrepare = await readJson(path.join(RUN, "prepare-check/check-prepare.json"));
const preflight = await readJson(path.join(RUN, "preflight/preflight.json"));
const baselineHashes = await readJson(path.join(RUN, "baseline/csv-base-hashes.json"));
const identitiesVerification = await readJson(path.join(RUN, "environment/identities-verification.json"));

const checks = [];
const requiredCases = ["ATU-R0","ATU-01","ATU-02","ATU-03","ATU-04","ATU-05","ATU-06","ATU-07","ATU-08","ATU-09","ATU-11","ATU-12","ATU-13","ATU-D","ATU-E"];

// ── A. expected.json ────────────────────────────────────────────────────────
const expVal = validateExpectedManifest(expected.json);
checks.push(check("expected.official-validator", expVal.ok, expVal.errors));
checks.push(check("expected.hash == preparedArtifacts.expectedManifest", expected.sha256 === resolved.json.preparedArtifacts?.expectedManifest?.sha256, { expected: expected.sha256, manifest: resolved.json.preparedArtifacts?.expectedManifest?.sha256 }));
checks.push(check("expected.hash == fixtures.expectedSha256", expected.sha256 === resolved.json.fixtures?.expectedSha256, null));
checks.push(check("expected.hash == seed-receipt.expectedSha256", expected.sha256 === seedReceipt.json.expectedSha256, null));
checks.push(check("expected.snapshot bytes == expected.json bytes", snapshot.sha256 === expected.sha256, { snapshot: snapshot.sha256 }));
checks.push(check("expected.seedPlanSha256 == prewritten plan sha", expected.json.seedPlanSha256 === prewritten.sha256, { expectedField: expected.json.seedPlanSha256, actual: prewritten.sha256 }));
checks.push(check("expected.runId == resolved.runId", expected.json.runId === resolved.json.runId, { expectedRunId: expected.json.runId, resolvedRunId: resolved.json.runId }));
checks.push(check("expected.slot/specVersion contract", expected.json.slot === "ATU-v043" && expected.json.specVersion === "v1.3.2", { slot: expected.json.slot, specVersion: expected.json.specVersion }));
checks.push(check("expected.candidateImageDigest == frozen candidate digest", expected.json.candidateImageDigest === "sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42", expected.json.candidateImageDigest));
checks.push(check("expected.dataSnapshotFingerprint == resolved baseline fingerprint", expected.json.dataSnapshotFingerprint === resolved.json.baseline?.dataSnapshotFingerprint, { expectedField: expected.json.dataSnapshotFingerprint, resolved: resolved.json.baseline?.dataSnapshotFingerprint }));

const caseIdsMatch = Array.isArray(expected.json.caseIds) && expected.json.caseIds.length === 15 && requiredCases.every((c) => expected.json.caseIds.includes(c)) && !expected.json.caseIds.includes("ATU-10");
checks.push(check("expected.caseIds exactly 15 required, ATU-10 absent", caseIdsMatch, expected.json.caseIds));
checks.push(check("expected.deferredCases == ['ATU-10']", JSON.stringify(expected.json.deferredCases) === JSON.stringify(["ATU-10"]), expected.json.deferredCases));

const scenarios = expected.json.scenarios ?? [];
const ids = scenarios.map((s) => s.scenarioId);
const dupIds = ids.filter((id, i) => ids.indexOf(id) !== i);
const nonExit = scenarios.filter((s) => Array.isArray(s.caseIds) && s.caseIds.length === 0).map((s) => s.scenarioId);
const perf = scenarios.filter((s) => s.group === "PERF");
const requiredScenarioCount = scenarios.length - nonExit.length;
checks.push(check("expected 117 scenarios, unique ids", scenarios.length === 117 && dupIds.length === 0, { count: scenarios.length, duplicates: dupIds }));
checks.push(check("expected 113 exit-scoped required scenarios + 4 nonExit PERF", requiredScenarioCount === 113 && nonExit.length === 4 && perf.length === 4 && perf.every((s) => s.exitScope === "non_043_debug" && s.deferredCaseRef === "ATU-10"), { requiredScenarioCount, nonExit, perfIds: perf.map((s) => s.scenarioId) }));
checks.push(check("expected.nonExitScenarioIds matches PERF ids", JSON.stringify([...(expected.json.nonExitScenarioIds ?? [])].sort()) === JSON.stringify([...nonExit].sort()), expected.json.nonExitScenarioIds));

const requiredKeys = ["scenarioId","group","caseIds","setupInputs","identityLabel","plannedTimeRange","expectedMembership","expectedCounts","expectedFields","expectedError","oracleMethod","evidenceSlots"];
const keyViolations = [];
const collectNullPaths = (value, prefix, out) => {
  if (value === null) { out.push(prefix); return; }
  if (Array.isArray(value)) { value.forEach((item, i) => collectNullPaths(item, prefix + "[" + i + "]", out)); return; }
  if (value && typeof value === "object") { for (const [k, v] of Object.entries(value)) collectNullPaths(v, prefix ? prefix + "." + k : k, out); }
};
const nullReasonMissing = [];
let nullFieldCount = 0;
for (const s of scenarios) {
  for (const k of requiredKeys) if (!Object.prototype.hasOwnProperty.call(s, k)) keyViolations.push(s.scenarioId + ":" + k);
  if (!Array.isArray(s.evidenceSlots) || s.evidenceSlots.length === 0) keyViolations.push(s.scenarioId + ":emptyEvidenceSlots");
  if (!s.oracleMethod || typeof s.oracleMethod !== "string") keyViolations.push(s.scenarioId + ":oracleMethod");
  const nulls = [];
  for (const key of ["setupInputs","expectedMembership","expectedCounts","expectedFields"]) collectNullPaths(s[key], key, nulls);
  if (s.expectedError === null) nulls.push("expectedError");
  if (s.plannedTimeRange === null) nulls.push("plannedTimeRange");
  const reasons = s.nullReasons ?? {};
  for (const n of nulls) {
    nullFieldCount += 1;
    const base = n.replace(/\[\d+\]/g, "[]");
    const covered = Object.prototype.hasOwnProperty.call(reasons, n) || Object.prototype.hasOwnProperty.call(reasons, base) || Object.prototype.hasOwnProperty.call(reasons, n.split(".").slice(0, 2).join("."));
    if (!covered) nullReasonMissing.push({ scenarioId: s.scenarioId, field: n });
  }
}
checks.push(check("expected all 117 scenarios carry 12 required schema keys", keyViolations.length === 0, keyViolations.slice(0, 20)));
checks.push(check("expected every null field carries nullReasons (" + nullFieldCount + " nulls checked)", nullReasonMissing.length === 0, nullReasonMissing.slice(0, 30)));

const familyCounts = {};
for (const s of scenarios) familyCounts[s.group] = (familyCounts[s.group] ?? 0) + 1;
const expectedFamily = { SRC: 15, FU: 6, SH: 24, STEP: 9, GAP: 6, EXP: 7, READ: 25, TOKEN: <redacted>, PERF: 4, DEEPLINK: 5, MISC: 7 };
checks.push(check("expected group histogram matches plan (15/6/24/9/6/7/25/9/4/5/7)", JSON.stringify(Object.fromEntries(Object.entries(familyCounts).sort())) === JSON.stringify(Object.fromEntries(Object.entries(expectedFamily).sort())), familyCounts));

const frozen = expected.json.expectedFrozenBaseExport ?? {};
const baseCsv = baselineHashes.json;
checks.push(check("expectedFrozenBaseExport matches baseline csv hashes", frozen.turnsSha256 === baseCsv.turnsCsv?.sha256 && frozen.callsSha256 === baseCsv.callsCsv?.sha256 && frozen.fixedExportUntil === baseCsv.fixedExportUntil && frozen.fixedExportSince === baseCsv.fixedExportSince && frozen.user === baseCsv.filter?.user, { frozen, baseline: { turns: baseCsv.turnsCsv, calls: baseCsv.callsCsv, user: baseCsv.filter?.user } }));

// ── B. resolved manifest ────────────────────────────────────────────────────
const resVal = validateResolvedManifest(resolved.json);
checks.push(check("resolved.official-validator", resVal.ok, resVal.errors));
checks.push(check("resolved.phase == resolved", resolved.json.phase === "resolved", resolved.json.phase));
checks.push(check("resolved.prepareManifestSha256 == actual prepare-manifest.json sha", resolved.json.prepareManifestSha256 === prepare.sha256, { field: resolved.json.prepareManifestSha256, actual: prepare.sha256 }));
checks.push(check("oracle-report prepare/expected/resolved hashes consistent", oracleReport.json.prepareManifestSha256 === prepare.sha256 && oracleReport.json.expectedSha256 === expected.sha256 && oracleReport.json.resolvedManifestSha256 === resolved.sha256, { p: oracleReport.json.prepareManifestSha256, e: oracleReport.json.expectedSha256, r: oracleReport.json.resolvedManifestSha256 }));
checks.push(check("seed-receipt prepareManifestSha256 == prepare sha", seedReceipt.json.prepareManifestSha256 === prepare.sha256, null));
checks.push(check("seed-receipt objectBindingsSha256 == actual object-bindings sha", seedReceipt.json.objectBindingsSha256 === objectBindings.sha256, null));
checks.push(check("seed-receipt seedPlanSha256 == seed-plan.json sha", seedReceipt.json.seedPlanSha256 === (await shaFile(path.join(RUN, "fixture-output/seed-plan.json"))).sha256, null));

const cand = resolved.json.candidate;
checks.push(check("candidate frozen identity", cand?.lucyVersion === "0.43.0" && cand?.gitSha === "f55b9b68d73bdbdc9fa166d2360e2c946cb6f05e" && cand?.imageDigest === "sha256:2d1eb4bc359d84b215c2e4bdfab822889f80b36458feee2c842df94074461d42" && cand?.gitDirty === false && cand?.dirtyDiffSha256 === null, cand));

const env = resolved.json.environment;
const liveInspect = {};
for (const [svc, id] of Object.entries(env?.serviceContainerIds ?? {})) {
  try { const ins = dockerInspect(id); liveInspect[svc] = { id: ins.Id, status: ins.State?.Status, image: ins.Image }; } catch (e) { liveInspect[svc] = { error: String(e?.message ?? e) }; }
}
const containerIdsMatch = Object.entries(liveInspect).every(([svc, v]) => v.id === env.serviceContainerIds[svc]);
const containerHealth = Object.values(liveInspect).every((v) => v.status === "running");
checks.push(check("environment.serviceContainerIds match live docker inspect & running", containerIdsMatch && containerHealth, liveInspect));
checks.push(check("environment compose project/urls/tier", env?.composeProject === "lucy-atu-v043-iso-20261218" && env?.webuiUrl === "http://127.0.0.1:56120" && env?.mcpUrl === "http://127.0.0.1:58120/mcp" && env?.fixtureTier === "scale", { composeProject: env?.composeProject, webuiUrl: env?.webuiUrl, mcpUrl: env?.mcpUrl, fixtureTier: env?.fixtureTier }));
const scaleArt = await shaFile(env.scaleCheckArtifact.path);
checks.push(check("environment.scaleCheckArtifact exists & sha", scaleArt.exists && scaleArt.sha256 === env.scaleCheckArtifact.sha256, scaleArt));

const browser = resolved.json.browser;
const browserEv = await shaFile(browser.evidencePath);
const browserEvJson = browserEv.exists ? JSON.parse(await readFile(browser.evidencePath, "utf8")) : {};
checks.push(check("browser evidence file sha & runAt & sessionRef", browserEv.exists && browserEv.sha256 === browser.evidenceSha256 && browser.sessionRef.includes(browser.evidenceSha256) && browserEvJson.runAt === browser.evidenceRunAt && browser.chromeVersion === "159.0.8154.107" && browser.viewport === "1920x1080" && browser.foreground === true, { fileSha: browserEv.sha256, declared: browser.evidenceSha256, evidenceRunAt: browserEvJson.runAt }));

const verif = identitiesVerification.json.identities ?? {};
const verifRows = identitiesVerification.json.sqliteRows ?? [];
const roleIds = ["auditReader","noAuditReader","interactiveMcp","integrationMcp","probeMcp"];
const idMismatch = roleIds.filter((role) => !resolved.json.identities?.[role] || resolved.json.identities[role].permissionFingerprint !== verif[role]?.permissionFingerprint || resolved.json.identities[role].label !== verif[role]?.label);
checks.push(check("identities 5 roles match verification fingerprints/labels", idMismatch.length === 0, { roles: Object.fromEntries(roleIds.map((r) => [r, { manifest: resolved.json.identities?.[r]?.permissionFingerprint, verified: verif[r]?.permissionFingerprint }])) }));
const verifBehaviorOk = verif.auditReader?.loginStatus === 200 && verif.auditReader?.auditTurnsStatus === 200 && verif.auditReader?.auditTraceSchemaResponseHasTraceRead === true
  && verif.noAuditReader?.mcpInitStatus === 200 && verif.noAuditReader?.mcpCallStatus === 200 && verif.noAuditReader?.auditApiStatus === 401 && verif.noAuditReader?.auditApiCode === "AUTH_REQUIRED"
  && verif.interactiveMcp?.observedCallAccessClass === "interactive" && verif.integrationMcp?.observedCallAccessClass === "integration" && verif.probeMcp?.observedCallAccessClass === "probe"
  && verif.probeMcp?.evalMark === true && verif.integrationMcp?.workloadClass === "integration"
  && verifRows.some((r) => r.user_id === "atu_r3_probe_mcp" && r.request_id === "atu-r3-verify-probe" && r.call_access_class === "probe" && r.eval_mark === 1)
  && verifRows.some((r) => r.user_id === "atu_r3_integration_mcp" && r.request_id === "atu-r3-verify-integration" && r.call_access_class === "integration")
  && verifRows.some((r) => r.user_id === "atu_r3_interactive_mcp" && r.request_id === "atu-r3-verify-interactive" && r.call_access_class === "interactive");
checks.push(check("identities verification behavior evidence complete (login/AUTH_REQUIRED/classes/eval_mark + sqliteRows)", verifBehaviorOk, { auditReader: verif.auditReader, noAuditReader: verif.noAuditReader, probeMcp: verif.probeMcp }));

const baseline = resolved.json.baseline;
const baseHashesMatch = baseline?.csvBaseHashes?.turnsSha256 === baseCsv.turnsCsv?.sha256
  && baseline?.csvBaseHashes?.callsSha256 === baseCsv.callsCsv?.sha256
  && baseline?.csvBaseHashes?.fixedExportSince === baseCsv.fixedExportSince
  && baseline?.csvBaseHashes?.fixedExportUntil === baseCsv.fixedExportUntil
  && baseline?.csvBaseHashes?.user === baseCsv.filter?.user
  && baseline?.dataSnapshotFingerprint === expected.json.dataSnapshotFingerprint
  && baseline?.preChangeImageDigest === "sha256:41db0cccfa936186c7eb18edcdd378fa23716e0be6c7306eaf23ee458aa135d3"
  && baseline?.preChangeCommitSha === "cdca3651794ff2c2c7f34adbfc78cc33eed8def6";
checks.push(check("baseline hashes/digest/commit consistent with baseline csv-base-hashes.json", baseHashesMatch, { fingerprint: baseline?.dataSnapshotFingerprint, csv: baseline?.csvBaseHashes, baseCsv: { turns: baseCsv.turnsCsv?.sha256, calls: baseCsv.callsCsv?.sha256 } }));
const baselineFileChecks = {};
for (const [name, entry] of Object.entries(baseline ?? {})) {
  if (entry && typeof entry === "object" && entry.path && entry.sha256) baselineFileChecks[name] = { ...(await shaFile(entry.path)), declared: entry.sha256 };
}
const baselineFileBad = Object.entries(baselineFileChecks).filter(([, v]) => !v.exists || v.sha256 !== v.declared).map(([k]) => k);
checks.push(check("baseline referenced artifact files exist + sha", baselineFileBad.length === 0, { files: Object.fromEntries(Object.entries(baselineFileChecks).map(([k, v]) => [k, { exists: v.exists, match: v.sha256 === v.declared }])), bad: baselineFileBad }));

// contract files actual sha (suiteDir = docs/qa/uat/suites/audit-inquiry-trace-upgrade; up4 = docs)
const suiteDir = path.resolve(RUN, "..", "..");
const specFile = path.resolve(suiteDir, "..", "..", "..", "..", "specs", "lucy-20261209-audit-inquiry-trace-upgrade-spec.md");
const planFile = path.resolve(suiteDir, "..", "..", "..", "..", "plans", "lucy-20261209-audit-inquiry-trace-upgrade-plan.md");
const suiteFile = path.resolve(suiteDir, "suite.md");
const contract = resolved.json.contract;
const specSha = await shaFile(specFile);
const planSha = await shaFile(planFile);
const suiteSha = await shaFile(suiteFile);
checks.push(check("contract spec/plan/suite sha match worktree files", specSha.exists && specSha.sha256 === contract.specSha256 && planSha.exists && planSha.sha256 === contract.planDocSha256 && suiteSha.exists && suiteSha.sha256 === contract.suiteSha256, { spec: { want: contract.specSha256, got: specSha.sha256 }, plan: { want: contract.planDocSha256, got: planSha.sha256 }, suite: { want: contract.suiteSha256, got: suiteSha.sha256 } }));
checks.push(check("contract caseIds/elementIds/excludedCases frozen", JSON.stringify(contract.caseIds) === JSON.stringify(requiredCases) && contract.elementIds?.length === 20 && JSON.stringify(contract.excludedCases) === JSON.stringify(["ATU-10"]) && contract.traceSchemaVersion === 1 && contract.iorSchemaVersion === 1, { caseIds: contract.caseIds, excludedCases: contract.excludedCases, traceSchemaVersion: contract.traceSchemaVersion }));

const fixtures = resolved.json.fixtures;
const fixtureFileChecks = {};
for (const k of ["seedPlanPath","expectedPath","objectBindingsPath"]) fixtureFileChecks[k] = await shaFile(fixtures[k]);
checks.push(check("fixtures paths exist & hashes match", fixtureFileChecks.seedPlanPath.sha256 === fixtures.seedPlanSha256 && fixtureFileChecks.expectedPath.sha256 === fixtures.expectedSha256 && fixtureFileChecks.objectBindingsPath.sha256 === fixtures.objectBindingsSha256 && fixtures.seedPlanSha256 === prewritten.sha256, { seedPlan: fixtureFileChecks.seedPlanPath.sha256, expected: fixtureFileChecks.expectedPath.sha256, objectBindings: fixtureFileChecks.objectBindingsPath.sha256 }));

const preparedBad = [];
const preparedCount = Object.keys(resolved.json.preparedArtifacts ?? {}).length;
for (const [name, entry] of Object.entries(resolved.json.preparedArtifacts ?? {})) {
  const f = await shaFile(entry.path);
  if (!f.exists || f.sha256 !== entry.sha256) preparedBad.push({ name, f, declared: entry.sha256 });
}
checks.push(check("preparedArtifacts all exist & sha match (" + preparedCount + " artifacts)", preparedBad.length === 0, preparedBad));

checks.push(check("prepare-check READY & preflight(resolved) READY", checkPrepare.json.verdict === "READY" && checkPrepare.json.errors?.length === 0 && preflight.json.verdict === "READY" && preflight.json.errors?.length === 0 && preflight.json.probes?.webuiHealth?.status === 200 && preflight.json.probes?.mcpProbe?.reachable === true, { prepare: checkPrepare.json.verdict, preflight: preflight.json.verdict, probes: preflight.json.probes }));

const slots = resolved.json.outputSlots ?? {};
checks.push(check("outputSlots caseEvidencePath/oracleDir/preflightDir/runnerOutDir/cleanupDir/auditDir present", ["caseEvidencePath","oracleDir","preflightDir","runnerOutDir","cleanupDir","auditDir"].every((k) => typeof slots[k] === "string" && slots[k].length > 0), Object.keys(slots)));

const obBindings = objectBindings.json.bindings ?? {};
checks.push(check("object-bindings contains 117 scenario bindings (all 113 required + 4 PERF)", Object.keys(obBindings).length === 117 && ids.every((id) => Object.prototype.hasOwnProperty.call(obBindings, id)), { count: Object.keys(obBindings).length }));

// ── C. DB cross-check (isolated container, raw rows) ────────────────────────
const db = "audit";
const batchQueries = [
  { name: "turnsAll", db, sql: "SELECT count(*) c FROM conversation_turns WHERE turn_id LIKE 'atu-atu-%'", readonly: true },
  { name: "accessAll", db, sql: "SELECT count(*) c FROM access_log WHERE request_id LIKE 'atu-atu-%'", readonly: true },
  { name: "spansAll", db, sql: "SELECT count(*) c FROM access_trace_span WHERE span_id LIKE 'atu-atu-%'", readonly: true },
  { name: "traceEventsAll", db, sql: "SELECT count(*) c FROM trace_events WHERE trace_id LIKE 'atu-atu-%'", readonly: true },
  { name: "maintenanceSeeded", db, sql: "SELECT count(*) c FROM audit_maintenance_log WHERE actor = 'atu-atu-seed'", readonly: true },
  { name: "maintenanceReasons", db, sql: "SELECT event_type, reason, count(*) c FROM audit_maintenance_log WHERE actor = 'atu-atu-seed' GROUP BY event_type, reason ORDER BY reason", readonly: true },
  { name: "accessClassNull", db, sql: "SELECT count(*) total, sum(CASE WHEN call_access_class IS NULL THEN 1 ELSE 0 END) nul_rows FROM access_log WHERE request_id LIKE 'atu-atu-%'", readonly: true },
  { name: "deliveryStatus", db, sql: "SELECT sum(CASE WHEN delivery_status IS NOT NULL THEN 1 ELSE 0 END) deliverySet, sum(CASE WHEN primary_status IS NOT NULL THEN 1 ELSE 0 END) primarySet, sum(CASE WHEN transport_status IS NOT NULL THEN 1 ELSE 0 END) transportSet, sum(CASE WHEN execution_status IS NOT NULL THEN 1 ELSE 0 END) executionSet, sum(CASE WHEN usability_status IS NOT NULL THEN 1 ELSE 0 END) usabilitySet, sum(CASE WHEN authorization_status IS NOT NULL THEN 1 ELSE 0 END) authSet FROM access_log WHERE request_id LIKE 'atu-atu-%'", readonly: true },
  { name: "accessGroups", db, sql: "SELECT substr(request_id,9,instr(substr(request_id,9),'-')-1) grp, count(*) c FROM access_log WHERE request_id LIKE 'atu-atu-%' GROUP BY grp ORDER BY grp", readonly: true },
  { name: "turnGroups", db, sql: "SELECT substr(turn_id,9,instr(substr(turn_id,9),'-')-1) grp, count(*) c FROM conversation_turns WHERE turn_id LIKE 'atu-atu-%' GROUP BY grp ORDER BY grp", readonly: true },
  { name: "spanGroups", db, sql: "SELECT substr(span_id,9,instr(substr(span_id,9),'-')-1) grp, count(*) c FROM access_trace_span WHERE span_id LIKE 'atu-atu-%' GROUP BY grp ORDER BY grp", readonly: true },
  { name: "baseLegacyRows", db, sql: "SELECT count(*) c FROM access_log WHERE request_id LIKE 'atu-base-%'", readonly: true },
  { name: "verifyRows", db, sql: "SELECT count(*) c FROM access_log WHERE request_id LIKE 'atu-r3-verify-%'", readonly: true },
  { name: "verifyDetail", db, sql: "SELECT user_id, request_id, call_access_class, eval_mark FROM access_log WHERE request_id LIKE 'atu-r3-verify-%' ORDER BY id", readonly: true },
  { name: "inferredTurnsTotal", db, sql: "SELECT count(*) c FROM inferred_turns", readonly: true }
];
for (const s of scenarios) {
  batchQueries.push({ name: "t_" + s.scenarioId, db, sql: "SELECT count(*) c FROM conversation_turns WHERE turn_id LIKE ?", params: ["atu-atu-" + s.scenarioId + "%"], readonly: true });
  batchQueries.push({ name: "a_" + s.scenarioId, db, sql: "SELECT count(*) c FROM access_log WHERE request_id LIKE ?", params: ["atu-atu-" + s.scenarioId + "%"], readonly: true });
  batchQueries.push({ name: "aq_" + s.scenarioId, db, sql: "SELECT count(*) c FROM access_log WHERE request_id LIKE ? AND tool IN ('lucy_query','lucy_certified_route','lucy_report_template')", params: ["atu-atu-" + s.scenarioId + "%"], readonly: true });
  batchQueries.push({ name: "sp_" + s.scenarioId, db, sql: "SELECT count(*) c FROM access_trace_span WHERE span_id LIKE ?", params: ["atu-atu-" + s.scenarioId + "%"], readonly: true });
}
const dbRes = sqliteBatch(CONTAINER, batchQueries);
const dbErrors = Object.entries(dbRes).filter(([, r]) => r.error).map(([k, r]) => ({ k, error: r.error }));
const one = (name) => dbRes[name]?.rows?.[0]?.c ?? null;
checks.push(check("db row counts match seed (60 turns / 101 access_log / 9 spans / 9 trace_events / 6 maintenance)", one("turnsAll") === 60 && one("accessAll") === 101 && one("spansAll") === 9 && one("traceEventsAll") === 9 && one("maintenanceSeeded") === 6, { turns: one("turnsAll"), access: one("accessAll"), spans: one("spansAll"), traceEvents: one("traceEventsAll"), maintenance: one("maintenanceSeeded") }));
const groupExpected = { SRC: [10, 43], FU: [6, 0], SH: [24, 32], STEP: [9, 9], EXP: [7, 12], DEEPLINK: [4, 5] };
const dbTurnGroups = Object.fromEntries((dbRes.turnGroups?.rows ?? []).map((r) => [r.grp, r.c]));
const dbAccessGroups = Object.fromEntries((dbRes.accessGroups?.rows ?? []).map((r) => [r.grp, r.c]));
const groupMismatch = Object.entries(groupExpected).filter(([g, [t, a]]) => (dbTurnGroups[g] ?? 0) !== t || (dbAccessGroups[g] ?? 0) !== a);
checks.push(check("db per-group seed counts match plan (SRC 10/43, FU 6/0, SH 24/32, STEP 9/9, EXP 7/12, DEEPLINK 4/5)", groupMismatch.length === 0, { dbTurnGroups, dbAccessGroups, groupMismatch }));

const perScenarioMismatch = [];
const comparedNumeric = [];
for (const s of scenarios) {
  const ec = s.expectedCounts ?? {};
  const dbT = one("t_" + s.scenarioId);
  const dbA = one("a_" + s.scenarioId);
  const dbQ = one("aq_" + s.scenarioId);
  const dbS = one("sp_" + s.scenarioId);
  if (typeof ec.turns === "number") { comparedNumeric.push(1); if (ec.turns !== dbT) perScenarioMismatch.push({ scenarioId: s.scenarioId, field: "turns", expected: ec.turns, db: dbT }); }
  if (typeof ec.calls === "number") { comparedNumeric.push(1); if (ec.calls !== dbA) perScenarioMismatch.push({ scenarioId: s.scenarioId, field: "calls", expected: ec.calls, db: dbA }); }
  if (typeof ec.queryCalls === "number") { comparedNumeric.push(1); if (ec.queryCalls !== dbQ) perScenarioMismatch.push({ scenarioId: s.scenarioId, field: "queryCalls", expected: ec.queryCalls, db: dbQ }); }
  if (typeof ec.steps === "number") { comparedNumeric.push(1); if (ec.steps !== dbS) perScenarioMismatch.push({ scenarioId: s.scenarioId, field: "steps", expected: ec.steps, db: dbS }); }
}
checks.push(check("expectedCounts numeric fields (turns/calls/queryCalls/steps) equal isolated DB rows (" + comparedNumeric.length + " comparisons)", perScenarioMismatch.length === 0, perScenarioMismatch));

const verifyDetail = dbRes.verifyDetail?.rows ?? [];
const verifyDbOk = verifyDetail.some((r) => r.user_id === "atu_r3_probe_mcp" && r.request_id === "atu-r3-verify-probe" && r.call_access_class === "probe" && r.eval_mark === 1)
  && verifyDetail.some((r) => r.user_id === "atu_r3_integration_mcp" && r.request_id === "atu-r3-verify-integration" && r.call_access_class === "integration")
  && verifyDetail.some((r) => r.user_id === "atu_r3_interactive_mcp" && r.request_id === "atu-r3-verify-interactive" && r.call_access_class === "interactive")
  && verifyDetail.some((r) => r.user_id === "atu_r3_no_audit_reader" && r.request_id === "atu-r3-verify-no-audit-reader" && r.call_access_class === "interactive");
checks.push(check("db identity verification rows still present (8 rows, classes/eval_mark as recorded)", verifyDbOk && verifyDetail.length === 8, verifyDetail));

// ── D. fixture gap disclosures ──────────────────────────────────────────────
const objBindingStatuses = [...new Set(Object.values(obBindings).map((b) => b?.status))];
const gaps = [
  { id: "G1", title: "call_access_class not populated by seed", evidence: "access_log rows LIKE 'atu-atu-%' have call_access_class NULL for all 101 rows; atu-seed insertAccessLog writes column access_class which is not a column in the migrated schema", impact: "SRC/TOKEN/classification scenarios cannot rely on seeded call_access_class; DB oracle must treat it as NULL" },
  { id: "G2", title: "delivery/ledger terminal facts absent for seeded rows", evidence: "delivery_status/primary_status/transport_status/execution_status/usability_status/authorization_status are NULL for all 101 seeded access_log rows", impact: "SH-07/08/09 and STEP delivery-terminal scenarios lack seeded REQ-0219 ledger facts; must be BLOCKED unless live capture supplies them" },
  { id: "G3", title: "object-bindings remained 'planned'", evidence: "object-bindings.json has 117 bindings with statuses " + JSON.stringify(objBindingStatuses) + ", no resolved row repository references", impact: "resolved object bindings are not row-level pointers; runner cannot resolve per-object ids from bindings" },
  { id: "G4", title: "real-seed-receipt marks all 45 live scenarios blocked (live=0)", evidence: "probeLiveStack probes unauthenticated MCP (401) so mcp=false; blocked list contains READ/TOKEN/MISC/PERF markers", impact: "live scenarios have no seeded rows nor live probe evidence yet; all remain pending/BLOCKED" },
  { id: "G5", title: "fault injection endpoints not enabled", evidence: "compose override does not set LUCY_AUDIT_TEST_FAULTS=1; FAULT-* scenarios cannot get 503/500 synthesis evidence", impact: "FAULT scenarios BLOCKED" },
  { id: "G6", title: "browser evidence is 4 coarse probe steps, not case-level", evidence: "browser/atu-v043-browser-evidence.json records page-load/list/drawer/calls-tab probe with overallPass, no per case/element assertion", impact: "cannot substitute for case-level browser evidence for ATU-01..13/ATU-E" },
  { id: "G7", title: "case-level drivers (Wm/Dto/Tr/Browser) not implemented in this run", evidence: "no fixture-evidence/<scenario>.json or runner/case-results/<case>.json exists yet; ATU-D Dto artifact pending", impact: "15-case runner will report BLOCKED until drivers produce case evidence" },
  { id: "G8", title: "base legacy rows carry migrated schema default call_access_class=interactive", evidence: "base 0.42.3 wrote access_log rows with request_id LIKE 'atu-base-%' into migrated volume where call_access_class defaults to 'interactive' (not NULL)", impact: "base legacy rows are valid pre-change rows but are not physical proof of unclassified-NULL state" },
  { id: "G9", title: "seed receipt records container-internal paths", evidence: "fixture-output/seed-receipt.json seedPlanPath/objectBindingsPath point to /tmp/atu-r3/fixture-output/... inside candidate container; host copies live under run/fixture-output/", impact: "path provenance mismatch documented; hashes match host copies" },
  { id: "G10", title: "scenario-plan.json emitted by seed differs in bytes from prewritten plan", evidence: "fixture-output/scenario-plan.json sha " + (await shaFile(path.join(RUN, "fixture-output/scenario-plan.json"))).sha256.slice(0, 16) + "... vs prewritten plan sha " + prewritten.sha256.slice(0, 16) + "... (seed rewrites run-time fields)", impact: "frozen plan is fixture/scenario-plan.prewritten.json; emitted plan is a seeding by-product, not the frozen contract" }
];

const summary = {
  schema_version: 1,
  auditKind: "atu-v043-expected-resolved-independent-audit",
  runId: resolved.json.runId,
  auditedAt: new Date().toISOString(),
  auditor: "host-side independent audit script (reads frozen files + raw isolated sqlite rows; does not call product list/facets APIs)",
  verdict: checks.every((c) => c.ok) ? "AUDIT_PASS" : "AUDIT_FAIL",
  note: "AUDIT_PASS means expected.json and resolved manifest are structurally valid, hash-consistent, and backed by the stated seed rows; it is NOT a UAT PASS — fixture gaps G1..G10 still block case-level PASS evidence.",
  checksTotal: checks.length,
  checksPassed: checks.filter((c) => c.ok).length,
  checksFailed: checks.filter((c) => !c.ok),
  checks,
  dbFacts: {
    container: CONTAINER,
    turnsSeed: one("turnsAll"), accessLogSeed: one("accessAll"), spansSeed: one("spansAll"), traceEventsSeed: one("traceEventsAll"), maintenanceSeed: one("maintenanceSeeded"),
    maintenanceReasons: dbRes.maintenanceReasons?.rows ?? [],
    accessClassNull: (() => { const r = dbRes.accessClassNull?.rows?.[0] ?? null; return r ? { total: r.total, nullRows: r.nul_rows, nonNullRows: r.total - r.nul_rows } : null; })(),
    deliveryStatus: dbRes.deliveryStatus?.rows?.[0] ?? null,
    accessGroups: dbRes.accessGroups?.rows ?? [],
    turnGroups: dbRes.turnGroups?.rows ?? [],
    spanGroups: dbRes.spanGroups?.rows ?? [],
    baseLegacyRows: one("baseLegacyRows"),
    verifyRows: one("verifyRows"),
    inferredTurnsTotal: one("inferredTurnsTotal"),
    queryErrors: dbErrors
  },
  findings: gaps,
  hashes: {
    prepareManifest: prepare.sha256,
    resolvedManifest: resolved.sha256,
    expected: expected.sha256,
    prewrittenPlan: prewritten.sha256,
    expectedSnapshot: snapshot.sha256,
    objectBindings: objectBindings.sha256,
    seedReceipt: seedReceipt.sha256,
    realSeedReceipt: realSeedReceipt.sha256,
    oracleReport: oracleReport.sha256,
    prepareCheck: checkPrepare.sha256,
    preflight: preflight.sha256
  }
};

await mkdir(path.join(RUN, "audit"), { recursive: true });
await writeFile(path.join(RUN, "audit/expected-resolved-audit.json"), JSON.stringify(summary, null, 2) + "\n", "utf8");

const md = [];
md.push("# ATU v043 expected.json / resolved manifest 独立审计报告");
md.push("");
md.push("- runId: " + summary.runId);
md.push("- auditedAt: " + summary.auditedAt);
md.push("- 结论: **" + summary.verdict + "** (checks " + summary.checksPassed + "/" + summary.checksTotal + " passed)");
md.push("- 说明: AUDIT_PASS 只表示 expected.json 与 resolved manifest 结构有效、哈希一致、与隔离库播种行可对上；**不是 UAT PASS**，G1–G10 夹具缺口仍阻塞用例级 PASS 证据。");
md.push("");
md.push("## 关键哈希");
md.push("");
md.push("| 产物 | sha256 |");
md.push("| --- | --- |");
for (const [k, v] of Object.entries(summary.hashes)) md.push("| " + k + " | " + v + " |");
md.push("");
md.push("## 检查项");
md.push("");
md.push("| id | ok | detail |");
md.push("| --- | --- | --- |");
for (const c of summary.checks) {
  const d = c.detail === undefined || c.detail === null ? "" : (typeof c.detail === "string" ? c.detail : JSON.stringify(c.detail));
  md.push("| " + c.id + " | " + (c.ok ? "PASS" : "FAIL") + " | " + d.replace(/\|/g, "\\|").slice(0, 300) + " |");
}
md.push("");
md.push("## 隔离库原始行事实");
md.push("");
md.push("- turns=" + summary.dbFacts.turnsSeed + ", access_log=" + summary.dbFacts.accessLogSeed + ", access_trace_span=" + summary.dbFacts.spansSeed + ", trace_events=" + summary.dbFacts.traceEventsSeed + ", audit_maintenance_log(actor='atu-atu-seed')=" + summary.dbFacts.maintenanceSeed);
md.push("- access_log call_access_class NULL/非NULL: " + JSON.stringify(summary.dbFacts.accessClassNull));
md.push("- access_log delivery/status 非空计数: " + JSON.stringify(summary.dbFacts.deliveryStatus));
md.push("- base legacy rows (request_id LIKE 'atu-base-%')=" + summary.dbFacts.baseLegacyRows + ", r3 identity verify rows=" + summary.dbFacts.verifyRows);
md.push("- 分组 access_log: " + JSON.stringify(summary.dbFacts.accessGroups));
md.push("- 分组 turns: " + JSON.stringify(summary.dbFacts.turnGroups));
md.push("- 分组 spans: " + JSON.stringify(summary.dbFacts.spanGroups));
md.push("- inferred_turns 全库=" + summary.dbFacts.inferredTurnsTotal + "（未由 seed 播种，来自 scale 历史基线）");
md.push("");
md.push("## 夹具缺口与审计发现（G1–G10）");
md.push("");
for (const g of gaps) {
  md.push("### " + g.id + " " + g.title);
  md.push("- 证据: " + g.evidence);
  md.push("- 影响: " + g.impact);
  md.push("");
}
md.push("## 真值边界声明");
md.push("");
md.push("- expected.json 由 Spec v1.3.2 / fixture plan 独立推导生成（scripts/uat/atu-expected-scenarios.mjs），未读取被测 API 输出。");
md.push("- 本审计仅校验 expected/resolved 与隔离 sqlite 原始行、冻结文件哈希、身份验证记录；未运行产品 list/facets/counter 接口作为真值。");
md.push("- 审计脚本: audit/audit-script.mjs（脚本哈希与执行元数据记录于 audit/audit-run-meta.json）。");
await writeFile(path.join(RUN, "audit/expected-resolved-audit.md"), md.join("\n") + "\n", "utf8");
console.log(JSON.stringify({ verdict: summary.verdict, passed: summary.checksPassed, total: summary.checksTotal, failed: summary.checksFailed.map((c) => ({ id: c.id, detail: c.detail })).slice(0, 6), dbFacts: summary.dbFacts }, null, 2));
