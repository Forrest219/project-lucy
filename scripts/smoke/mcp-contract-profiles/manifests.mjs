/**
 * REQ-0205 S2 v1.0 — Independent Gold Manifests & Dual-Profile Validator.
 *
 * Strictly independent of runtime ToolRegistry / allowedToolNames (D3):
 * never imports product tool-list derivation code to self-validate.
 */
import { createHash } from "node:crypto";

export const MANIFEST_CONTRACT_VERSION = "2026-12-19.v1";

/**
 * D1: Frozen R1 contract (`r1-frozen-v1`).
 * Requires `X-MCP-Tool-Profile: legacy` in v0.44.0+.
 * `serverInfo.name` in v0.44.0 runtime after REQ-0252 Step B is "semantic-mcp-gateway"
 * (legacy historical evidence readers keep "lucy-mcp-proxy").
 */
export const R1_FROZEN_V1_MANIFEST = Object.freeze({
  profile: "r1-frozen-v1",
  manifestVersion: "r1-frozen-v1@1.0.0",
  sourceContract: "REQ-0205 S2 v1.0 / Spec 09",
  toolProfileHeader: "legacy",
  expectedServerInfoName: "semantic-mcp-gateway",
  legacyHistoricalServerInfoName: "lucy-mcp-proxy",
  expectedOriginLayer: "mcp_gateway",
  prerequisites: {
    questionBudget: "off",
    activeCaliberBindingVisible: true,
    explicitFreshnessGrant: true,
    extraFeatureFlagsEnabled: false,
  },
  expectedTools: [
    { name: "lucy_catalog", requiredArgs: [] },
    { name: "lucy_read_source", requiredArgs: ["connectionId", "sourceName"] },
    { name: "lucy_query", requiredArgs: ["connectionId"] },
    { name: "lucy_explain_query", requiredArgs: ["connectionId"] },
    { name: "lucy_freshness", requiredArgs: ["connectionId", "sourceName"] },
    { name: "lucy_begin_question", requiredArgs: ["intentSummary"] },
  ],
  forbiddenTools: [
    "sl_query",
    "sl_read_source",
    "sql_execution",
    "sql_dialect_notes",
    "memory_ingest",
    "memory_ingest_status",
    "connection_list",
    "lucy_continue_question",
  ],
  requiredChecks: [
    "initialize",
    "toolSurface",
    "upstreamSemanticToolsHidden",
    "toolSchemas",
    "freshness",
    "beginQuestion",
    "concurrencyGuardrail",
  ],
});

/**
 * D2: Current contract (`current-v1`) — 10 Pairwise Orthogonal Representative Cases
 * (bounded within 8–12 cases to avoid Cartesian explosion while covering all 7 risk axes).
 */
export const CURRENT_V1_MANIFEST = Object.freeze({
  profile: "current-v1",
  manifestVersion: "current-v1@1.0.0",
  sourceContract: "REQ-0205 S2 v1.0 / REQ-0252 S2 v1.0 / REQ-0200 S2 v1.0",
  expectedServerInfoName: "semantic-mcp-gateway",
  expectedOriginLayer: "mcp_gateway",
  baselineCanonicalCount: { defaultTools: 23, conditionalSessionBegin: 1, totalEntries: 24 },
  cases: [
    {
      caseId: "C01-default-canonical-qa",
      riskAxis: "default-canonical-primary",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["data_catalog_list", "data_schema_get", "data_query_run", "data_query_explain"],
      forbiddenTools: ["lucy_catalog", "lucy_read_source", "lucy_query", "sl_query", "sql_execution"],
      assertions: ["instructions_has_legacy_alias_bridge", "zero_codename_in_tools_list"],
    },
    {
      caseId: "C02-legacy-readonly-min-grant",
      riskAxis: "min-legacy-grant-admission",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["data_catalog_list", "data_schema_get"],
      forbiddenTools: ["data_query_run", "lucy_read_source", "lucy_freshness"],
      assertions: ["unscoped_metadata_denied"],
    },
    {
      caseId: "C03-budget-on-continue-inline-begin",
      riskAxis: "budget-continue-and-begin",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["data_catalog_list", "data_schema_get", "data_query_run", "data_session_continue"],
      forbiddenTools: ["lucy_begin_question", "lucy_continue_question"],
      assertions: ["budget_next_step_uses_canonical_name"],
    },
    {
      caseId: "C04-inactive-req0218-registerable",
      riskAxis: "inactive-req0218-exception",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["data_catalog_list", "data_schema_get", "data_query_run", "data_session_begin"],
      forbiddenTools: ["lucy_begin_question"],
      assertions: ["req0218_begin_reachable"],
    },
    {
      caseId: "C05-unknown-binding-integration",
      riskAxis: "unknown-and-integration-workload",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["data_catalog_list", "data_schema_get", "data_query_run"],
      forbiddenTools: ["lucy_begin_question", "sql_execution"],
      assertions: ["unknown_not_treated_as_inactive"],
    },
    {
      caseId: "C06-explicit-legacy-escape-and-alias-call",
      riskAxis: "legacy-escape-header",
      toolProfileHeader: "legacy",
      expectedProfile: "legacy",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["lucy_catalog", "lucy_read_source", "lucy_query", "lucy_explain_query"],
      forbiddenTools: ["data_query_run", "sl_query", "sql_execution"],
      assertions: ["legacy_call_alias_works", "profile_mismatch_returns_400"],
    },
    {
      caseId: "C07-obs-probe-empty-args-partial-grant",
      riskAxis: "adr03-probe-partial-grant",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["obs_status_get", "obs_inventory_list"],
      forbiddenTools: ["obs_wiki_inventory_list", "lucy_ops_runtime_status"],
      assertions: ["empty_args_returns_ungranted_omitted", "explicit_ungranted_section_denied_ops_not_granted"],
    },
    {
      caseId: "C08-obs-probe-empty-grant-fail-closed",
      riskAxis: "req0200-empty-probe-fail-closed",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["data_catalog_list"],
      forbiddenTools: ["obs_status_get", "obs_inventory_list", "obs_wiki_inventory_list"],
      assertions: ["empty_granted_sections_returns_ops_not_granted_never_empty_payload"],
    },
    {
      caseId: "C09-polymorphic-subaction-auth-before-args",
      riskAxis: "req0200-subaction-guard-order",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: ["gov_concept_binding_apply"],
      forbiddenTools: ["lucy_ops_concept_reject"],
      assertions: ["ungranted_action_missing_target_returns_ops_not_granted_not_invalid_arguments"],
    },
    {
      caseId: "C10-conditional-metric-wiki-skill-detail",
      riskAxis: "conditional-exposure-switches",
      toolProfileHeader: null,
      expectedProfile: "canonical",
      expectedServerInfoName: "semantic-mcp-gateway",
      expectedOriginLayer: "mcp_gateway",
      expectedTools: [
        "data_catalog_list",
        "data_schema_get",
        "data_query_run",
        "data_detail_fetch",
        "metric_search",
        "metric_get",
        "wiki_search",
        "wiki_get",
        "skill_search",
        "skill_get",
      ],
      forbiddenTools: ["sl_query", "memory_ingest", "lucy_fetch_detail"],
      assertions: ["skill_uri_and_legacy_uri_share_acl"],
    },
  ],
});

export function computeManifestSha256(manifest) {
  return createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
}

export function getProfileManifest(profileName) {
  if (profileName === "r1-frozen-v1") {
    return { manifest: R1_FROZEN_V1_MANIFEST, sha256: computeManifestSha256(R1_FROZEN_V1_MANIFEST) };
  }
  if (profileName === "current-v1") {
    return { manifest: CURRENT_V1_MANIFEST, sha256: computeManifestSha256(CURRENT_V1_MANIFEST) };
  }
  return null;
}

/**
 * Exact multiset comparison: catches missing, extra, duplicate, and forbidden tools.
 * Never allows subset/contains fallback.
 */
export function evaluateExactToolSurface({ actualTools, expectedTools, forbiddenTools = [] }) {
  const errors = [];
  if (!Array.isArray(actualTools) || actualTools.some((t) => typeof t !== "string")) {
    return { ok: false, missingTools: [...expectedTools], extraTools: [], duplicateTools: [], forbiddenHits: [], errors: ["actualTools must be a string array"] };
  }
  const seen = new Set();
  const duplicateTools = [];
  for (const name of actualTools) {
    if (seen.has(name)) duplicateTools.push(name);
    seen.add(name);
  }
  const expectedSet = new Set(expectedTools);
  const forbiddenSet = new Set(forbiddenTools);
  const missingTools = expectedTools.filter((name) => !seen.has(name));
  const extraTools = [...seen].filter((name) => !expectedSet.has(name));
  const forbiddenHits = [...seen].filter((name) => forbiddenSet.has(name));

  if (duplicateTools.length > 0) errors.push(`duplicate tools exposed: ${duplicateTools.join(", ")}`);
  if (missingTools.length > 0) errors.push(`missing expected tools: ${missingTools.join(", ")}`);
  if (extraTools.length > 0) errors.push(`unexpected extra tools exposed: ${extraTools.join(", ")}`);
  if (forbiddenHits.length > 0) errors.push(`forbidden tools exposed: ${forbiddenHits.join(", ")}`);

  return {
    ok: errors.length === 0,
    missingTools,
    extraTools,
    duplicateTools,
    forbiddenHits,
    errors,
  };
}

/**
 * Unified evidence verifier shared across smoke, readiness, and release-bundle consumers (REQ-0205 §4.5).
 * Never converts FAIL / BLOCKED / missing checks into PASS.
 */
export function validateProfileSmokeEvidence(evidence, options = {}) {
  const errors = [];
  if (!evidence || typeof evidence !== "object") {
    return { status: "FAIL", profile: "unknown", errors: ["smoke evidence must be a JSON object"] };
  }
  const profileName = evidence.profile;
  if (!profileName) {
    if (options.allowLegacyReader === true) {
      return {
        status: evidence.passed === true ? "LEGACY_PASS" : "FAIL",
        profile: "legacy-unprofiled",
        legacyReader: true,
        errors: evidence.passed === true ? [] : ["legacy smoke evidence did not pass"],
      };
    }
    return { status: "FAIL", profile: "unknown", errors: ["missing profile in smoke evidence (legacy evidence cannot auto-upgrade)"] };
  }

  const entry = getProfileManifest(profileName);
  if (!entry) {
    return { status: "FAIL", profile: String(profileName), errors: [`unknown contract profile: ${profileName}`] };
  }
  if (evidence.manifestSha256 !== entry.sha256) {
    errors.push(`manifestSha256 mismatch: expected ${entry.sha256}, got ${String(evidence.manifestSha256 ?? "")}`);
  }
  if (evidence.status === "BLOCKED") {
    return {
      status: "BLOCKED",
      profile: profileName,
      caseId: evidence.caseId ?? null,
      errors: Array.isArray(evidence.blockedReasons) && evidence.blockedReasons.length > 0
        ? evidence.blockedReasons
        : ["fixture prerequisites not satisfied (BLOCKED)"],
    };
  }

  let expectedTools;
  let forbiddenTools;
  let expectedServerInfoName = entry.manifest.expectedServerInfoName;
  let expectedOriginLayer = entry.manifest.expectedOriginLayer;

  if (profileName === "r1-frozen-v1") {
    expectedTools = entry.manifest.expectedTools.map((t) => t.name);
    forbiddenTools = entry.manifest.forbiddenTools;
  } else {
    const c = entry.manifest.cases.find((item) => item.caseId === evidence.caseId);
    if (!c) {
      return { status: "FAIL", profile: profileName, errors: [`unknown caseId for ${profileName}: ${String(evidence.caseId ?? "")}`] };
    }
    expectedTools = c.expectedTools;
    forbiddenTools = c.forbiddenTools;
    expectedServerInfoName = c.expectedServerInfoName;
    expectedOriginLayer = c.expectedOriginLayer;
  }

  const surface = evaluateExactToolSurface({
    actualTools: evidence.actualTools,
    expectedTools,
    forbiddenTools,
  });
  errors.push(...surface.errors);

  if (evidence.serverInfoName !== expectedServerInfoName) {
    errors.push(`serverInfoName must be "${expectedServerInfoName}", got "${String(evidence.serverInfoName ?? "")}"`);
  }
  if (evidence.originLayer !== expectedOriginLayer) {
    errors.push(`originLayer must be "${expectedOriginLayer}", got "${String(evidence.originLayer ?? "")}"`);
  }
  if (evidence.checks && typeof evidence.checks === "object") {
    for (const [k, v] of Object.entries(evidence.checks)) {
      if (v === "BLOCKED") {
        return { status: "BLOCKED", profile: profileName, caseId: evidence.caseId ?? null, errors: [`required check ${k} is BLOCKED`] };
      }
      if (v !== true && v !== "PASS") {
        errors.push(`required check ${k} failed (${String(v)})`);
      }
    }
  } else {
    errors.push("missing checks map in smoke evidence");
  }

  return {
    status: errors.length === 0 ? "PASS" : "FAIL",
    profile: profileName,
    caseId: evidence.caseId ?? null,
    surface,
    errors,
  };
}
