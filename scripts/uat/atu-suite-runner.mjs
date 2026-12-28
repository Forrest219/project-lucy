#!/usr/bin/env node
/**
 * REQ-0220 — ATU-v043 strict UAT suite runner.
 *
 * Contract: docs/qa/uat/suites/audit-inquiry-trace-upgrade/suite.md
 *
 * Exit codes:
 *   0 = all selected cases PASS with complete evidence (subset runs are marked SUBSET)
 *   1 = any selected case FAIL
 *   2 = any BLOCKED / SKIPPED / NOT_RUN, missing manifest/expected/evidence, invalid args
 */
import { realpath, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ATU_CASE_SET,
  ATU_DEFERRED_043_CASES,
  ATU_ELEMENT_IDS,
  ATU_FORBIDDEN_FUTURE_CASES,
  ATU_PROFILE,
  ATU_RESULT_SLOT,
  ATU_SCHEMA_VERSION,
  ATU_SUITE_ID,
  computeCaseSetDigest,
  sha256Hex,
  validateExpectedManifest,
  validateResolvedManifest
} from "./atu-fixtures.mjs";

export { ATU_CASE_SET, ATU_ELEMENT_IDS, ATU_PROFILE, ATU_RESULT_SLOT, computeCaseSetDigest };

export function parseSelectedCases(rawCase) {
  if (!rawCase || typeof rawCase !== "string") {
    return { error: "--case is required (use 'all' or comma-separated ATU-* ids)" };
  }
  if (rawCase === "all") {
    return { selected: [...ATU_CASE_SET], partial: false };
  }
  const parts = rawCase
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length === 0) return { error: "empty --case list" };
  const seen = new Set();
  for (const id of parts) {
    if (ATU_DEFERRED_043_CASES.includes(id)) {
      return { error: `case excluded from v043 profile (v1.3.2: ATU-10 deferred to v0.44 / standalone task): ${id}` };
    }
    if (ATU_FORBIDDEN_FUTURE_CASES.includes(id)) {
      return { error: `out-of-profile future case id rejected by v043 profile: ${id}` };
    }
    if (!ATU_CASE_SET.includes(id)) return { error: `unknown case id: ${id}` };
    if (seen.has(id)) return { error: `duplicate case id: ${id}` };
    seen.add(id);
  }
  const isFull = parts.length === ATU_CASE_SET.length && ATU_CASE_SET.every((id) => seen.has(id));
  return { selected: parts, partial: !isFull };
}

function parseFlags(argv) {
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
  for (const p of protectedPaths) {
    const resolvedP = path.resolve(p);
    if (resolvedOut === resolvedP || resolvedOut.startsWith(`${resolvedP}${path.sep}`)) {
      return `output path must not overwrite input path: ${p}`;
    }
  }
  try {
    const info = await stat(resolvedOut);
    if (!info.isDirectory()) return `output path exists and is not a directory: ${outDir}`;
    const entries = await readdir(resolvedOut);
    if (entries.length > 0) return `output directory must be empty: ${outDir}`;
  } catch {
    await mkdir(resolvedOut, { recursive: true });
  }
  return null;
}

async function probeEndpoint(url, options = {}) {
  const started = process.hrtime.bigint();
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(3_000) });
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    let json = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { reachable: true, status: res.status, elapsedMs: Number(elapsedMs.toFixed(2)), json };
  } catch (error) {
    const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
    return {
      reachable: false,
      status: null,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

async function readOptionalJson(filePath) {
  if (!filePath || typeof filePath !== "string") return null;
  try {
    const raw = await readFile(filePath, "utf8");
    return { path: filePath, sha256: sha256Hex(raw), json: JSON.parse(raw) };
  } catch {
    return null;
  }
}

// A status label is not a receipt. Only accept completed observations for this
// frozen run. Keep recorded failures even if other evidence is incomplete.
async function verifyPassEvidence(loaded, { runId, expectedSha256, resolvedManifestSha256 }) {
  const hashes = {};
  if (!loaded) return hashes;
  const body = loaded.json;
  const root = await realpath(path.dirname(loaded.path));
  const matches = body?.runId === runId && body?.expectedSha256 === expectedSha256
    && body?.resolvedManifestSha256 === resolvedManifestSha256;
  async function valid(item, id) {
    if (!matches || !Array.isArray(item.evidenceRefs) || !item.evidenceRefs.length) return false;
    if (id !== "ATU-D" && ![item.browserTimingMs, item.apiTimingMs].every(t => Number.isFinite(t) && t >= 0)) return false;
    for (const ref of item.evidenceRefs) {
      if (typeof ref !== "string" || !ref || path.isAbsolute(ref)) return false;
      try {
        const file = await realpath(path.resolve(root, ref));
        if (!file.startsWith(root + path.sep)) return false;
        const info = await stat(file);
        if (!info.isFile() || !info.size) return false;
        const hash = sha256Hex(await readFile(file));
        if (body.artifactHashes?.[ref] !== hash) return false;
        hashes[ref] = hash;
      } catch { return false; }
    }
    return true;
  }
  const records = Object.entries(body?.cases ?? {});
  if (Array.isArray(body?.elements)) {
    for (const item of body.elements) records.push([item?.id, item]);
  }
  for (const [id, item] of records) {
    if (item?.status === "PASS" && !await valid(item, id)) {
      item.status = "BLOCKED";
      item.reason = "unverified_run_timing_or_artifact";
    }
  }
  return hashes;
}

function evaluateElementSummary(elementsEvidence) {
  const byId = new Map();
  if (elementsEvidence && Array.isArray(elementsEvidence.elements)) {
    for (const item of elementsEvidence.elements) {
      if (!item || typeof item.id !== "string") continue;
      const previous = byId.get(item.id);
      if (!previous || item.status === "FAIL") byId.set(item.id, item);
      else if (previous.status !== "FAIL") byId.set(item.id, { status: "BLOCKED", reason: "duplicate_element" });
    }
  }
  const records = ATU_ELEMENT_IDS.map((id) => {
    const found = byId.get(id);
    if (!found || (found.status !== "PASS" && found.status !== "FAIL" && found.status !== "BLOCKED")) {
      return { id, status: "BLOCKED", reason: "missing_element_evidence" };
    }
    return { id, status: found.status, reason: found.reason ?? null };
  });
  const anyFail = records.some((r) => r.status === "FAIL");
  const anyBlocked = records.some((r) => r.status === "BLOCKED");
  const status = anyFail ? "FAIL" : anyBlocked ? "BLOCKED" : "PASS";
  return { status, records };
}

function renderReportMarkdown(result) {
  const lines = [
    `# ${ATU_SUITE_ID} — ${ATU_RESULT_SLOT} Run Report`,
    "",
    `- **Run ID**: \`${result.runId}\``,
    `- **Profile**: \`${result.profile}\``,
    `- **Verdict**: **${result.verdict}**${result.partialSelection ? " (`SUBSET`)" : ""}`,
    `- **Case Set Digest**: \`${result.caseSetDigest}\``,
    `- **Resolved Manifest SHA-256**: \`${result.resolvedManifestSha256}\``,
    `- **Expected SHA-256**: \`${result.expectedSha256}\``,
    `- **Started At**: \`${result.startedAt}\``,
    `- **Finished At**: \`${result.finishedAt}\``,
    "",
    "## Case Results",
    "",
    "| Case | Status | Reason |",
    "|---|---|---|"
  ];
  for (const c of result.cases) {
    lines.push(`| ${c.caseId} | ${c.status} | ${c.reason ?? "—"} |`);
  }
  if (result.elements && result.elements.length > 0) {
    lines.push("", "## Elements (E1–E20)", "", "| Element | Status | Reason |", "|---|---|---|");
    for (const e of result.elements) {
      lines.push(`| ${e.id} | ${e.status} | ${e.reason ?? "—"} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

export async function runSuiteCli(argv = process.argv.slice(2)) {
  const flags = parseFlags(argv);

  if (flags.profile !== ATU_PROFILE) {
    console.error(`--profile must be '${ATU_PROFILE}' (received: ${String(flags.profile ?? "")})`);
    return 2;
  }
  if (!flags.manifest || typeof flags.manifest !== "string") {
    console.error("--manifest <resolved-manifest.json> is required");
    return 2;
  }
  if (!flags.expected || typeof flags.expected !== "string") {
    console.error("--expected <expected.json> is required");
    return 2;
  }
  if (!flags.out || typeof flags.out !== "string") {
    console.error("--out <run-dir> is required");
    return 2;
  }

  const selection = parseSelectedCases(flags.case);
  if (selection.error) {
    console.error(selection.error);
    return 2;
  }

  const outError = await ensureFreshOutDir(flags.out, [flags.manifest, flags.expected]);
  if (outError) {
    console.error(outError);
    return 2;
  }

  let manifestRaw;
  let manifestJson;
  let expectedRaw;
  let expectedJson;
  try {
    manifestRaw = await readFile(flags.manifest, "utf8");
    manifestJson = JSON.parse(manifestRaw);
    expectedRaw = await readFile(flags.expected, "utf8");
    expectedJson = JSON.parse(expectedRaw);
  } catch (error) {
    console.error(`Failed to read manifest or expected: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  const manifestValidation = validateResolvedManifest(manifestJson);
  const expectedValidation = validateExpectedManifest(expectedJson);
  if (!manifestValidation.ok || !expectedValidation.ok) {
    console.error(`Contract validation failed: ${[...manifestValidation.errors, ...expectedValidation.errors].join("; ")}`);
    return 2;
  }
  if (manifestJson.runId !== expectedJson.runId) {
    console.error("runId mismatch between resolved manifest and expected.json");
    return 2;
  }

  const startedAt = new Date().toISOString();
  const resolvedManifestSha256 = sha256Hex(manifestRaw);
  const expectedSha256 = sha256Hex(expectedRaw);
  if (manifestJson.fixtures.expectedSha256 !== expectedSha256) {
    console.error("expected.json hash differs from the frozen manifest");
    return 2;
  }

  // Read optional pre-collected runtime case evidence from outputSlots (if orchestrated externally)
  const slotEvidencePath = manifestJson.outputSlots?.caseEvidencePath;
  const loadedEvidence = await readOptionalJson(slotEvidencePath);
  const artifactHashes = await verifyPassEvidence(loadedEvidence, {
    runId: manifestJson.runId, resolvedManifestSha256, expectedSha256
  });
  const evidenceByCase = loadedEvidence?.json?.cases && typeof loadedEvidence.json.cases === "object"
    ? loadedEvidence.json.cases
    : {};

  // Live probe for ATU-R0 unless explicitly skipped in offline unit test mode
  let r0Probes = null;
  if (flags["skip-network-probes"] !== true) {
    const baseUrl = String(manifestJson.environment.webuiUrl).replace(/\/$/, "");
    const health = await probeEndpoint(`${baseUrl}/api/health`);
    const readyz = await probeEndpoint(`${baseUrl}/api/readyz`);
    const mcp = await probeEndpoint(String(manifestJson.environment.mcpUrl), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "atu-r0", method: "ping", params: {} })
    });
    r0Probes = { health, readyz, mcp };
  }

  const elementEval = evaluateElementSummary(loadedEvidence?.json);
  const caseResults = [];

  for (const caseId of selection.selected) {
    if (caseId === "ATU-R0") {
      const provided = evidenceByCase["ATU-R0"];
      if (provided && (provided.status === "PASS" || provided.status === "FAIL" || provided.status === "BLOCKED")) {
        caseResults.push({
          caseId,
          status: provided.status,
          reason: provided.reason ?? null,
          probes: r0Probes,
          browserTimingMs: provided.browserTimingMs,
          apiTimingMs: provided.apiTimingMs,
          evidenceRefs: provided.evidenceRefs ?? []
        });
      } else if (r0Probes && r0Probes.health.status === 200 && r0Probes.readyz.status === 200 && r0Probes.mcp.reachable) {
        caseResults.push({
          caseId,
          status: "BLOCKED",
          reason: "missing_foreground_browser_and_trace_schema_r0_evidence",
          probes: r0Probes,
          evidenceRefs: []
        });
      } else {
        caseResults.push({
          caseId,
          status: "BLOCKED",
          reason: "runtime_endpoints_unreachable_or_r0_evidence_missing",
          probes: r0Probes,
          evidenceRefs: []
        });
      }
      continue;
    }

    if (caseId === "ATU-E") {
      caseResults.push({
        caseId,
        status: elementEval.status,
        reason: elementEval.status === "PASS" ? null : "incomplete_or_failed_elements_E1_E20",
        elementCount: elementEval.records.length,
        evidenceRefs: loadedEvidence ? [loadedEvidence.path] : []
      });
      continue;
    }

    const provided = evidenceByCase[caseId];
    if (provided && (provided.status === "PASS" || provided.status === "FAIL" || provided.status === "BLOCKED")) {
      caseResults.push({
        caseId,
        status: provided.status,
        reason: provided.reason ?? null,
        browserTimingMs: provided.browserTimingMs ?? null,
        apiTimingMs: provided.apiTimingMs ?? null,
        evidenceRefs: provided.evidenceRefs ?? []
      });
    } else {
      caseResults.push({
        caseId,
        status: "BLOCKED",
        reason: "missing_case_execution_evidence",
        evidenceRefs: []
      });
    }
  }

  const anyFail = caseResults.some((c) => c.status === "FAIL");
  const anyNonPass = caseResults.some((c) => c.status !== "PASS");
  const verdict = anyFail
    ? (selection.partial ? "SUBSET_FAIL" : "FAIL")
    : anyNonPass
      ? (selection.partial ? "SUBSET_BLOCKED" : "BLOCKED")
      : (selection.partial ? "SUBSET_PASS" : "PASS");

  const finishedAt = new Date().toISOString();
  const result = {
    schema_version: ATU_SCHEMA_VERSION,
    suiteId: ATU_SUITE_ID,
    slot: ATU_RESULT_SLOT,
    profile: ATU_PROFILE,
    runId: manifestJson.runId,
    partialSelection: selection.partial,
    strict: true,
    deferredCases: [...ATU_DEFERRED_043_CASES],
    verdict,
    startedAt,
    finishedAt,
    caseSetDigest: computeCaseSetDigest(selection.selected),
    resolvedManifestSha256,
    expectedSha256,
    candidate: manifestJson.candidate,
    cases: caseResults,
    elements: selection.selected.includes("ATU-E") ? elementEval.records : []
  };

  const outDir = path.resolve(flags.out);
  const caseDir = path.join(outDir, "case-results");
  await mkdir(caseDir, { recursive: true });
  for (const c of caseResults) {
    await writeFile(path.join(caseDir, `${c.caseId}.json`), `${JSON.stringify(c, null, 2)}\n`, "utf8");
  }
  await writeFile(path.join(outDir, "manifest.resolved.copy.json"), manifestRaw, "utf8");
  await writeFile(path.join(outDir, "expected.copy.json"), expectedRaw, "utf8");
  await writeFile(path.join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  await writeFile(path.join(outDir, "report.md"), renderReportMarkdown(result), "utf8");

  const evidenceIndex = {
    schema_version: ATU_SCHEMA_VERSION,
    slot: ATU_RESULT_SLOT,
    runId: manifestJson.runId,
    resolvedManifestSha256,
    expectedSha256,
    artifactHashes,
    resultPath: path.join(outDir, "result.json"),
    reportPath: path.join(outDir, "report.md"),
    caseResultPaths: caseResults.map((c) => path.join(caseDir, `${c.caseId}.json`)),
    externalEvidence: loadedEvidence ? { path: loadedEvidence.path, sha256: loadedEvidence.sha256 } : null
  };
  await writeFile(path.join(outDir, "evidence-index.json"), `${JSON.stringify(evidenceIndex, null, 2)}\n`, "utf8");

  if (anyFail) return 1;
  if (anyNonPass) return 2;
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const code = await runSuiteCli(process.argv.slice(2));
  process.exit(code);
}
