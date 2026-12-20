import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { readR1AuditObservability, searchAccessLogs } from "./proxy/audit.js";
import { getEvalDb } from "./eval/db.js";

type HermesAccuracy = {
  status: "missing" | "passed" | "failed" | "unparseable";
  reportPath?: string;
  agent?: string;
  target?: string;
  dataset?: string;
  caseDataset?: string;
  generatedBy?: string;
  accuracy?: number;
  coreMetricAccuracy?: number;
  securityPassRate?: number;
  tracedQuestions?: number;
  uniqueTraces?: number;
  totalQuestions?: number;
  minQuestions?: number;
  evidencedQuestions?: Record<string, number>;
  lucyControlledQuestions?: number;
  lucyMetadataQuestions?: number;
  lucyRejectionQuestions?: number;
  invalidBenchmarkCases?: unknown[];
  duplicateBenchmarkCaseIds?: string[];
  duplicateResultCaseIds?: string[];
  threshold: number;
  gates?: Record<string, boolean>;
  accuracyGatePassed?: boolean;
  coreMetricGatePassed?: boolean;
  securityGatePassed?: boolean;
  traceCoverageGatePassed?: boolean;
  traceUniquenessGatePassed?: boolean;
  noDuplicateBenchmarkCasesGatePassed?: boolean;
  noDuplicateCasesGatePassed?: boolean;
  evidenceCompletenessGatePassed?: boolean;
  lucyControlledEvidenceGatePassed?: boolean;
  questionCountGatePassed?: boolean;
  agentIdentityGatePassed?: boolean;
  targetIdentityGatePassed?: boolean;
  datasetIdentityGatePassed?: boolean;
  caseDatasetIdentityGatePassed?: boolean;
  perCaseIdentityGatePassed?: boolean;
  generatedByGatePassed?: boolean;
  noInvalidBenchmarkCasesGatePassed?: boolean;
  requiredGatesPassed?: boolean;
  gateErrors?: string[];
};

type EvalObservability = {
  latestRun?: {
    id: number;
    domain: string;
    status: string;
    startedAt: string;
    finishedAt?: string;
    totalCases: number;
    passCount: number;
    failCount: number;
    passRate: number;
  };
  recent: {
    runs: number;
    totalCases: number;
    passCount: number;
    failCount: number;
    passRate: number;
  };
  trust: {
    traceRequiredCases: number;
    tracedCases: number;
    uniqueTraces: number;
    traceCoverage: boolean;
    traceUniqueness: boolean;
    contextRequiredCases: number;
    contextEvidencedCases: number;
    contextEvidenceCoverage: boolean;
    latestFailureClassifications: Record<string, number>;
  };
};

const R1_EVAL_PASS_RATE_THRESHOLD = 0.95;
const SENSITIVE_KEY_RE = /(?:password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|private[-_]?key|cert)/i;
const SENSITIVE_PAIR_RE = /\b(password|passwd|pwd|token|secret|api[-_]?key|authorization|credential|private[-_]?key|cert)\b\s*[:=]\s*([^,\s;]+)/gi;

function rate(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

function redactText(value: string): string {
  return value.replace(SENSITIVE_PAIR_RE, "[REDACTED]");
}

function redactSensitive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !SENSITIVE_KEY_RE.test(key))
        .map(([key, nested]) => [key, redactSensitive(nested)])
    );
  }
  if (typeof value === "string") return redactText(value);
  return value;
}

function signalStatus(count: number, bad = false): "ok" | "warn" | "no_data" {
  if (count <= 0) return "no_data";
  return bad ? "warn" : "ok";
}

function r1EvalGatePassed(evalStatus: EvalObservability): boolean {
  const latest = evalStatus.latestRun;
  return Boolean(latest
    && latest.domain.startsWith("r1_")
    && latest.status === "succeeded"
    && latest.totalCases > 0
    && latest.passRate >= R1_EVAL_PASS_RATE_THRESHOLD);
}

function evidencePath(envName: string): string | undefined {
  const value = process.env[envName];
  if (!value) return undefined;
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

function normalizeAccuracy(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return value > 1 ? value / 100 : value;
}

function findAccuracy(value: unknown): number | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  for (const key of ["accuracy", "qaAccuracy", "qa_accuracy", "overallAccuracy", "overall_accuracy", "accuracyPercent", "accuracy_percent"]) {
    const accuracy = normalizeAccuracy(record[key]);
    if (accuracy !== undefined) return accuracy;
  }
  for (const key of ["overall", "summary", "metrics", "result", "results"]) {
    const accuracy = findAccuracy(record[key]);
    if (accuracy !== undefined) return accuracy;
  }
  return undefined;
}

function valueAt(value: unknown, pathSegments: string[]): unknown {
  let current = value;
  for (const segment of pathSegments) {
    if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function booleanGates(value: unknown): Record<string, boolean> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const gates: Record<string, boolean> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === "boolean") gates[key] = item;
  }
  return gates;
}

function hermesFromStructuredReport(value: unknown, reportPath: string, threshold: number): HermesAccuracy {
  const agent = valueAt(value, ["agent"]);
  const target = valueAt(value, ["target"]);
  const dataset = valueAt(value, ["dataset"]);
  const caseDataset = valueAt(value, ["inputs", "caseDataset"]);
  const generatedBy = valueAt(value, ["generatedBy"]);
  const accuracy = findAccuracy(value);
  const coreMetricAccuracy = normalizeAccuracy(valueAt(value, ["summary", "coreMetricAccuracy"]) ?? valueAt(value, ["summary", "core_metric_accuracy"]));
  const securityPassRate = normalizeAccuracy(valueAt(value, ["summary", "securityPassRate"]) ?? valueAt(value, ["summary", "security_pass_rate"]));
  const tracedQuestions = finiteNumber(valueAt(value, ["summary", "tracedQuestions"]) ?? valueAt(value, ["summary", "traced_questions"]));
  const uniqueTraces = finiteNumber(valueAt(value, ["summary", "uniqueTraces"]) ?? valueAt(value, ["summary", "unique_traces"]));
  const totalQuestions = finiteNumber(valueAt(value, ["summary", "totalQuestions"]) ?? valueAt(value, ["summary", "total_questions"]));
  const minQuestions = finiteNumber(valueAt(value, ["summary", "minQuestions"]) ?? valueAt(value, ["summary", "min_questions"]));
  const evidencedQuestions = valueAt(value, ["summary", "evidencedQuestions"]);
  const lucyControlledQuestions = finiteNumber(valueAt(value, ["summary", "lucyControlledQuestions"]));
  const lucyMetadataQuestions = finiteNumber(valueAt(value, ["summary", "lucyMetadataQuestions"]));
  const lucyRejectionQuestions = finiteNumber(valueAt(value, ["summary", "lucyRejectionQuestions"]));
  const invalidBenchmarkCasesValue = valueAt(value, ["invalidBenchmarkCases"]);
  const invalidBenchmarkCases = Array.isArray(invalidBenchmarkCasesValue) ? invalidBenchmarkCasesValue : undefined;
  const duplicateResultCaseIdsValue = valueAt(value, ["duplicateResultCaseIds"]);
  const duplicateResultCaseIds = Array.isArray(duplicateResultCaseIdsValue)
    ? duplicateResultCaseIdsValue.filter((item): item is string => typeof item === "string")
    : undefined;
  const duplicateBenchmarkCaseIdsValue = valueAt(value, ["duplicateBenchmarkCaseIds"]);
  const duplicateBenchmarkCaseIds = Array.isArray(duplicateBenchmarkCaseIdsValue)
    ? duplicateBenchmarkCaseIdsValue.filter((item): item is string => typeof item === "string")
    : undefined;
  const gates = booleanGates(valueAt(value, ["gates"]));
  const requiredGateNames = ["agentIdentity", "targetIdentity", "datasetIdentity", "caseDatasetIdentity", "perCaseIdentity", "questionCount", "accuracy", "coreMetricAccuracy", "securityPassRate", "traceCoverage", "traceUniqueness", "evidenceCompleteness", "lucyControlledEvidence", "noInvalidBenchmarkCases", "noInvalidResults", "noUnknownCases", "noDuplicateBenchmarkCases", "noDuplicateCases", "noMissingCases"];

  const agentIdentityGatePassed = agent === "hermes";
  const targetIdentityGatePassed = target === "lucy-mcp-proxy";
  const datasetIdentityGatePassed = dataset === "r1_doris_benchmark";
  const caseDatasetIdentityGatePassed = gates?.caseDatasetIdentity === true
    && caseDataset === dataset
    && caseDataset === "r1_doris_benchmark";
  const perCaseIdentityGatePassed = gates?.perCaseIdentity === true;
  const generatedByGatePassed = generatedBy === "scripts/smoke/lucy-r1-hermes-report.mjs";
  const questionCountGatePassed = minQuestions !== undefined && minQuestions >= 30 && totalQuestions !== undefined && totalQuestions >= minQuestions;
  const accuracyGatePassed = accuracy !== undefined && accuracy >= threshold;
  const coreMetricGatePassed = coreMetricAccuracy === 1;
  const securityGatePassed = securityPassRate === 1;
  const traceCoverageGatePassed = totalQuestions !== undefined && totalQuestions > 0 && tracedQuestions === totalQuestions;
  const traceUniquenessGatePassed = totalQuestions !== undefined && totalQuestions > 0 && uniqueTraces === totalQuestions && gates?.traceUniqueness === true;
  const noInvalidBenchmarkCasesGatePassed = gates?.noInvalidBenchmarkCases === true
    && Array.isArray(invalidBenchmarkCases)
    && invalidBenchmarkCases.length === 0;
  const noDuplicateBenchmarkCasesGatePassed = gates?.noDuplicateBenchmarkCases === true
    && Array.isArray(duplicateBenchmarkCaseIds)
    && duplicateBenchmarkCaseIds.length === 0;
  const noDuplicateCasesGatePassed = gates?.noDuplicateCases === true
    && Array.isArray(duplicateResultCaseIds)
    && duplicateResultCaseIds.length === 0;
  const evidenceCompletenessGatePassed = totalQuestions !== undefined
    && totalQuestions > 0
    && evidencedQuestions !== undefined
    && typeof evidencedQuestions === "object"
    && !Array.isArray(evidencedQuestions)
    && ["question", "hermesAnswer", "expectedAnswer", "source", "query", "judgement"].every((key) => (evidencedQuestions as Record<string, unknown>)[key] === totalQuestions);
  const lucyControlledEvidenceGatePassed = totalQuestions !== undefined
    && totalQuestions > 0
    && lucyControlledQuestions === totalQuestions
    && gates?.lucyControlledEvidence === true;
  const requiredGatesPassed = Boolean(gates) && requiredGateNames.every((key) => gates?.[key] === true);
  const gateErrors: string[] = [];
  if (!agentIdentityGatePassed) gateErrors.push('agent must be "hermes"');
  if (!targetIdentityGatePassed) gateErrors.push('target must be "lucy-mcp-proxy"');
  if (!datasetIdentityGatePassed) gateErrors.push('dataset must be "r1_doris_benchmark"');
  if (!caseDatasetIdentityGatePassed) gateErrors.push('inputs.caseDataset must be "r1_doris_benchmark" and gates.caseDatasetIdentity must be true');
  if (!perCaseIdentityGatePassed) gateErrors.push("gates.perCaseIdentity must be true");
  if (!generatedByGatePassed) gateErrors.push('generatedBy must be "scripts/smoke/lucy-r1-hermes-report.mjs"');
  if (!questionCountGatePassed) gateErrors.push("summary.totalQuestions must be >= summary.minQuestions and summary.minQuestions must be >= 30");
  if (!accuracyGatePassed) gateErrors.push("summary.accuracy must be >= threshold");
  if (!coreMetricGatePassed) gateErrors.push("summary.coreMetricAccuracy must be 1.0");
  if (!securityGatePassed) gateErrors.push("summary.securityPassRate must be 1.0");
  if (!traceCoverageGatePassed) gateErrors.push("summary.tracedQuestions must equal summary.totalQuestions");
  if (!traceUniquenessGatePassed) gateErrors.push("summary.uniqueTraces must equal summary.totalQuestions and gates.traceUniqueness must be true");
  if (!noInvalidBenchmarkCasesGatePassed) gateErrors.push("gates.noInvalidBenchmarkCases must be true and invalidBenchmarkCases must be empty");
  if (!noDuplicateBenchmarkCasesGatePassed) gateErrors.push("gates.noDuplicateBenchmarkCases must be true and duplicateBenchmarkCaseIds must be empty");
  if (!noDuplicateCasesGatePassed) gateErrors.push("gates.noDuplicateCases must be true and duplicateResultCaseIds must be empty");
  if (!evidenceCompletenessGatePassed) gateErrors.push("summary.evidencedQuestions must prove question, answer, expected answer, source, query, and judgement for every case");
  if (!lucyControlledEvidenceGatePassed) gateErrors.push("summary.lucyControlledQuestions must equal summary.totalQuestions and gates.lucyControlledEvidence must be true");
  if (!requiredGatesPassed) gateErrors.push("all required gates must be true");

  return {
    status: gateErrors.length === 0 ? "passed" : "failed",
    reportPath,
    agent: typeof agent === "string" ? agent : undefined,
    target: typeof target === "string" ? target : undefined,
    dataset: typeof dataset === "string" ? dataset : undefined,
    caseDataset: typeof caseDataset === "string" ? caseDataset : undefined,
    generatedBy: typeof generatedBy === "string" ? generatedBy : undefined,
    threshold,
    accuracy,
    coreMetricAccuracy,
    securityPassRate,
    tracedQuestions,
    uniqueTraces,
    totalQuestions,
    minQuestions,
    lucyControlledQuestions,
    lucyMetadataQuestions,
    lucyRejectionQuestions,
    evidencedQuestions: evidencedQuestions && typeof evidencedQuestions === "object" && !Array.isArray(evidencedQuestions)
      ? evidencedQuestions as Record<string, number>
      : undefined,
    invalidBenchmarkCases,
    duplicateBenchmarkCaseIds,
    duplicateResultCaseIds,
    gates,
    accuracyGatePassed,
    coreMetricGatePassed,
    securityGatePassed,
    traceCoverageGatePassed,
    traceUniquenessGatePassed,
    noDuplicateBenchmarkCasesGatePassed,
    noDuplicateCasesGatePassed,
    evidenceCompletenessGatePassed,
    lucyControlledEvidenceGatePassed,
    questionCountGatePassed,
    agentIdentityGatePassed,
    targetIdentityGatePassed,
    datasetIdentityGatePassed,
    caseDatasetIdentityGatePassed,
    perCaseIdentityGatePassed,
    generatedByGatePassed,
    noInvalidBenchmarkCasesGatePassed,
    requiredGatesPassed,
    gateErrors
  };
}

async function readHermesAccuracy(): Promise<HermesAccuracy> {
  const threshold = Number(process.env.LUCY_R1_HERMES_ACCURACY_THRESHOLD ?? 0.95);
  const reportPath = evidencePath("LUCY_R1_HERMES_ACCURACY_REPORT");
  if (!reportPath) return { status: "missing", threshold };
  let text: string;
  try {
    text = await readFile(reportPath, "utf8");
  } catch {
    return { status: "missing", reportPath, threshold };
  }
  try {
    return hermesFromStructuredReport(JSON.parse(text), reportPath, threshold);
  } catch {
    const match = text.match(/(?:accuracy|准确率)[^\d]*(\d+(?:\.\d+)?%?|0\.\d+)/i);
    if (!match?.[1]) return { status: "unparseable", reportPath, threshold };
    const raw = match[1].endsWith("%") ? Number(match[1].slice(0, -1)) / 100 : Number(match[1]);
    const accuracy = normalizeAccuracy(raw);
    if (accuracy === undefined) return { status: "unparseable", reportPath, threshold };
    return {
      status: "failed",
      reportPath,
      threshold,
      accuracy,
      accuracyGatePassed: accuracy >= threshold,
      gateErrors: ["structured Hermes R1 gates are required"]
    };
  }
}

async function readEvalObservability(hours: number): Promise<EvalObservability> {
  const db = await getEvalDb();
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const latest = db.prepare(`
    SELECT id, domain, status, started_at, finished_at, total_cases, pass_count, fail_count
    FROM eval_run
    ORDER BY started_at DESC, id DESC
    LIMIT 1
  `).get() as {
    id: number;
    domain: string;
    status: string;
    started_at: string;
    finished_at: string | null;
    total_cases: number;
    pass_count: number;
    fail_count: number;
  } | undefined;
  const recent = db.prepare(`
    SELECT COUNT(*) AS runs,
           COALESCE(SUM(total_cases), 0) AS total_cases,
           COALESCE(SUM(pass_count), 0) AS pass_count,
           COALESCE(SUM(fail_count), 0) AS fail_count
    FROM eval_run
    WHERE started_at >= ? AND status = 'succeeded'
  `).get(since) as { runs: number; total_cases: number; pass_count: number; fail_count: number };
  const latestCaseRows = latest ? db.prepare(`
    SELECT trace_id, wiki_context_raw, failure_classification, score_raw
    FROM eval_run_case
    WHERE run_id = ?
  `).all(latest.id) as Array<{
    trace_id: string | null;
    wiki_context_raw: string | null;
    failure_classification: string | null;
    score_raw: string | null;
  }> : [];
  const traceIds = latestCaseRows.map((row) => row.trace_id).filter((value): value is string => Boolean(value));
  const uniqueTraceIds = new Set(traceIds);
  const contextEvidenced = latestCaseRows.filter((row) => {
    if (!row.wiki_context_raw) return false;
    try {
      const parsed = JSON.parse(row.wiki_context_raw) as unknown;
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return false;
    }
  });
  const latestFailureClassifications: Record<string, number> = {};
  for (const row of latestCaseRows) {
    const classification = row.failure_classification ?? "unknown";
    latestFailureClassifications[classification] = (latestFailureClassifications[classification] ?? 0) + 1;
  }
  return {
    latestRun: latest ? {
      id: latest.id,
      domain: latest.domain,
      status: latest.status,
      startedAt: latest.started_at,
      finishedAt: latest.finished_at ?? undefined,
      totalCases: latest.total_cases,
      passCount: latest.pass_count,
      failCount: latest.fail_count,
      passRate: rate(latest.pass_count, latest.total_cases)
    } : undefined,
    recent: {
      runs: recent.runs,
      totalCases: recent.total_cases,
      passCount: recent.pass_count,
      failCount: recent.fail_count,
      passRate: rate(recent.pass_count, recent.total_cases)
    },
    trust: {
      traceRequiredCases: latestCaseRows.length,
      tracedCases: traceIds.length,
      uniqueTraces: uniqueTraceIds.size,
      traceCoverage: latestCaseRows.length === 0 || traceIds.length === latestCaseRows.length,
      traceUniqueness: traceIds.length === uniqueTraceIds.size,
      contextRequiredCases: latestCaseRows.length,
      contextEvidencedCases: contextEvidenced.length,
      contextEvidenceCoverage: latestCaseRows.length === 0 || contextEvidenced.length === latestCaseRows.length,
      latestFailureClassifications
    }
  };
}

async function readGenericObservability(hours: number, slowMs: number) {
  const storage = {
    status: "ok" as "ok" | "degraded",
    audit: "ok" as "ok" | "error",
    eval: "ok" as "ok" | "error"
  };
  let audit: Awaited<ReturnType<typeof readR1AuditObservability>> | undefined;
  let evalStatus: EvalObservability | undefined;
  const errors: Array<{ component: "audit" | "eval"; message: string }> = [];

  try {
    audit = await readR1AuditObservability({ hours, slowMs });
  } catch (error) {
    storage.status = "degraded";
    storage.audit = "error";
    errors.push({ component: "audit", message: error instanceof Error ? error.message : String(error) });
  }

  try {
    evalStatus = await readEvalObservability(hours);
  } catch (error) {
    storage.status = "degraded";
    storage.eval = "error";
    errors.push({ component: "eval", message: error instanceof Error ? error.message : String(error) });
  }

  const emptyAudit = {
    window: { since: new Date(Date.now() - hours * 60 * 60 * 1000).toISOString(), hours, slowMs },
    traffic: {
      totalRequests: 0,
      businessCalls: 0,
      okCalls: 0,
      errorCalls: 0,
      deniedCalls: 0,
      successRate: 0,
      errorRate: 0,
      deniedRate: 0
    },
    latency: { p50Ms: null, p95Ms: null, slowCalls: 0, slowQueries: [] },
    denials: [],
    sourceErrors: [],
    usage: { tools: [], roles: [], tokens: [] }
  };
  const snapshot = audit ?? emptyAudit;
  const evalSnapshot = evalStatus ?? {
    latestRun: undefined,
    recent: { runs: 0, totalCases: 0, passCount: 0, failCount: 0, passRate: 0 },
    trust: {
      traceRequiredCases: 0,
      tracedCases: 0,
      uniqueTraces: 0,
      traceCoverage: true,
      traceUniqueness: true,
      contextRequiredCases: 0,
      contextEvidencedCases: 0,
      contextEvidenceCoverage: true,
      latestFailureClassifications: {}
    }
  };
  const slo = {
    thresholds: {
      p95LatencyMs: slowMs,
      maxErrorRate: Number(process.env.LUCY_OBSERVABILITY_MAX_ERROR_RATE ?? 0.02),
      maxDeniedRate: Number(process.env.LUCY_OBSERVABILITY_MAX_DENIED_RATE ?? 0.1),
      minEvalPassRate: Number(process.env.LUCY_OBSERVABILITY_MIN_EVAL_PASS_RATE ?? 0.95)
    },
    status: "ok" as "ok" | "warn" | "no_data",
    violations: [] as string[]
  };
  if (snapshot.traffic.businessCalls <= 0) slo.status = "no_data";
  if ((snapshot.latency.p95Ms ?? 0) > slo.thresholds.p95LatencyMs) slo.violations.push("latency_p95");
  if (snapshot.traffic.errorRate > slo.thresholds.maxErrorRate) slo.violations.push("error_rate");
  if (snapshot.traffic.deniedRate > slo.thresholds.maxDeniedRate) slo.violations.push("denied_rate");
  if (evalSnapshot.latestRun && evalSnapshot.latestRun.passRate < slo.thresholds.minEvalPassRate) slo.violations.push("eval_pass_rate");
  if (!evalSnapshot.trust.traceCoverage) slo.violations.push("eval_trace_coverage");
  if (!evalSnapshot.trust.traceUniqueness) slo.violations.push("eval_trace_uniqueness");
  if (slo.violations.length > 0) slo.status = "warn";

  return redactSensitive({
    generatedAt: new Date().toISOString(),
    window: snapshot.window,
    traffic: {
      status: signalStatus(snapshot.traffic.businessCalls),
      totalRequests: snapshot.traffic.totalRequests,
      businessCalls: snapshot.traffic.businessCalls,
      okCalls: snapshot.traffic.okCalls,
      successRate: snapshot.traffic.successRate
    },
    error: {
      status: signalStatus(snapshot.traffic.errorCalls, snapshot.traffic.errorCalls > 0),
      errorCalls: snapshot.traffic.errorCalls,
      errorRate: snapshot.traffic.errorRate
    },
    denied: {
      status: signalStatus(snapshot.traffic.deniedCalls, snapshot.traffic.deniedCalls > 0),
      deniedCalls: snapshot.traffic.deniedCalls,
      deniedRate: snapshot.traffic.deniedRate,
      reasons: snapshot.denials
    },
    latency: {
      status: signalStatus(snapshot.traffic.businessCalls, snapshot.latency.slowCalls > 0),
      slowMs,
      p50Ms: snapshot.latency.p50Ms,
      p95Ms: snapshot.latency.p95Ms,
      slowCalls: snapshot.latency.slowCalls,
      slowQueries: snapshot.latency.slowQueries.map((row) => ({
        ts: row.ts,
        userId: row.userId,
        tool: row.tool,
        durationMs: row.durationMs,
        queryOperation: row.queryOperation,
        queryPreview: row.queryPreview,
        decisionReason: row.decisionReason,
        requestId: row.requestId
      }))
    },
    eval: {
      status: evalSnapshot.latestRun ? "ok" : "no_data",
      latest: evalSnapshot.latestRun ?? null,
      recent: evalSnapshot.recent,
      trust: evalSnapshot.trust
    },
    slo,
    latest: {
      evalRun: evalSnapshot.latestRun ?? null
    },
    storage,
    audit: {
      status: storage.audit === "ok"
        ? signalStatus(snapshot.traffic.totalRequests)
        : "degraded",
      sourceErrors: snapshot.sourceErrors,
      usage: {
        tools: snapshot.usage.tools,
        roles: snapshot.usage.roles
      },
      errors
    }
  });
}

export function registerR1ObservabilityRoutes(app: FastifyInstance) {
  app.get<{
    Querystring: { hours?: string; slowMs?: string };
  }>("/api/observability", async (request) => {
    const hours = Math.min(Math.max(parseInt(request.query.hours ?? "24", 10) || 24, 1), 24 * 90);
    const slowMs = Math.max(parseInt(request.query.slowMs ?? String(process.env.LUCY_OBSERVABILITY_SLOW_MS ?? 30_000), 10) || 30_000, 1);

    return {
      ok: true,
      data: await readGenericObservability(hours, slowMs)
    };
  });

  app.get<{
    Querystring: { hours?: string; trace?: string; source?: string; role?: string; outcome?: string; limit?: string };
  }>("/api/observability/logs", async (request) => {
    const hours = Math.min(Math.max(parseInt(request.query.hours ?? "24", 10) || 24, 1), 24 * 90);
    const limit = Math.min(Math.max(parseInt(request.query.limit ?? "50", 10) || 50, 1), 200);
    const rows = await searchAccessLogs({
      hours,
      limit,
      trace: request.query.trace,
      source: request.query.source,
      role: request.query.role,
      outcome: request.query.outcome
    });
    return {
      ok: true,
      data: redactSensitive({
        filters: {
          hours,
          trace: request.query.trace,
          source: request.query.source,
          role: request.query.role,
          outcome: request.query.outcome,
          limit
        },
        rows
      })
    };
  });

  app.get<{
    Querystring: { hours?: string; slowMs?: string };
  }>("/api/r1/observability", async (request) => {
    const hours = Math.min(Math.max(parseInt(request.query.hours ?? "24", 10) || 24, 1), 24 * 90);
    const slowMs = Math.max(parseInt(request.query.slowMs ?? String(process.env.LUCY_R1_SLOW_QUERY_MS ?? 30_000), 10) || 30_000, 1);
    const [audit, evalStatus, hermesQa] = await Promise.all([
      readR1AuditObservability({ hours, slowMs }),
      readEvalObservability(hours),
      readHermesAccuracy()
    ]);

    return {
      ok: true,
      data: {
        generatedAt: new Date().toISOString(),
        audit,
        eval: evalStatus,
        hermesQa,
        releaseSignals: {
          trafficObservable: audit.traffic.businessCalls > 0,
          deniedReasonsObservable: audit.denials.length > 0,
          sourceErrorsObservable: audit.sourceErrors.length > 0,
          evalObservable: r1EvalGatePassed(evalStatus),
          hermesQuestionCountGatePassed: hermesQa.questionCountGatePassed === true,
          hermesAccuracyGatePassed: hermesQa.accuracyGatePassed === true,
          hermesCoreMetricGatePassed: hermesQa.coreMetricGatePassed === true,
          hermesSecurityGatePassed: hermesQa.securityGatePassed === true,
          hermesTraceCoverageGatePassed: hermesQa.traceCoverageGatePassed === true,
          hermesTraceUniquenessGatePassed: hermesQa.traceUniquenessGatePassed === true,
          hermesNoDuplicateBenchmarkCasesGatePassed: hermesQa.noDuplicateBenchmarkCasesGatePassed === true,
          hermesNoDuplicateCasesGatePassed: hermesQa.noDuplicateCasesGatePassed === true,
          hermesEvidenceCompletenessGatePassed: hermesQa.evidenceCompletenessGatePassed === true,
          hermesLucyControlledEvidenceGatePassed: hermesQa.lucyControlledEvidenceGatePassed === true,
          hermesPerCaseIdentityGatePassed: hermesQa.perCaseIdentityGatePassed === true,
          hermesNoInvalidBenchmarkCasesGatePassed: hermesQa.noInvalidBenchmarkCasesGatePassed === true,
          hermesReportGatePassed: hermesQa.status === "passed"
        }
      }
    };
  });
}


export interface McpContractProfileIdentityCheck {
  profile: "r1-frozen-v1" | "current-v1" | string;
  serverInfoName?: string;
  originLayer?: string;
  historicalLegacyReader?: boolean;
}

export interface McpContractProfileIdentityResult {
  passed: boolean;
  expectedServerInfoName: string;
  expectedOriginLayer: string;
  errors: string[];
}

/**
 * REQ-0205 S2 v1.0 §4.5 (P0-2): Explicitly separates MCP handshake `serverInfo.name`
 * and error envelope `originLayer` from the historical R1 Hermes report `target` field
 * (`target === "lucy-mcp-proxy"` above), preventing cross-field regressions.
 */
export function verifyMcpContractProfileIdentity(
  input: McpContractProfileIdentityCheck
): McpContractProfileIdentityResult {
  const errors: string[] = [];
  const expectedServerInfoName = input.historicalLegacyReader
    ? "lucy-mcp-proxy"
    : "semantic-mcp-gateway";
  const expectedOriginLayer = input.historicalLegacyReader
    ? "lucy_proxy"
    : "mcp_gateway";

  if (input.serverInfoName !== expectedServerInfoName) {
    errors.push(`serverInfoName must be "${expectedServerInfoName}"`);
  }
  if (input.originLayer !== expectedOriginLayer) {
    errors.push(`originLayer must be "${expectedOriginLayer}"`);
  }
  return {
    passed: errors.length === 0,
    expectedServerInfoName,
    expectedOriginLayer,
    errors,
  };
}
