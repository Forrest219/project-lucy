/**
 * REQ-0377 Batch 4 (T4) — raw JSON-RPC envelope guard (QC-05), send barrier,
 * split+WAL coordinator (QC-17), end-to-end compile handler (QC-01/03/04/10/
 * 07/08/14), and audit/usage zero-leakage isolation (QC-11).
 */
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  inspectRawCompileJsonRpcEnvelope,
  rawCompileEnvelopeNeedsIntercept
} from "../compile/raw-envelope";
import {
  CompileSendBarrier,
  CompileSplitBarrierCoordinator,
  InMemorySplitBarrierWal,
  type CompileSnapshotLoadResult,
  type CompileSnapshotLoader,
  type SplitBarrierDurableState,
  type SplitSenderMemberHooks
} from "../compile/barrier";
import {
  handleCompileCall,
  createProductionCompileAuditWriter,
  type CompileAuditAdmissionEntry,
  type CompileAuditWriter,
  type CompileDeliveryTarget,
  type CompileHandlerDeps,
  type CompileLedgerLike,
  type CompileTestSyncHooks,
  type HandleCompileCallInput
} from "../compile/handler";
import {
  CompileResourceGovernor,
  createDeterministicCandidateCompiler,
  type CompileCandidateProvider
} from "../compile/runner";
import {
  CompileUsageRecorder,
  getCompileUsageSnapshot,
  resetCompileUsageForTests
} from "../compile/usage";
import {
  computeCompileMappingFingerprint,
  resolveCompileTargetRouting,
  type CompileDisclosableRowPredicate,
  type CompileSemanticSource,
  type VerifiedCompileRouting
} from "../compile/index";
import type { CompileBaseTableEvidence } from "../object-types-sidecar";
import { resolveQueryLimitPolicy } from "../proxy/query-limit-policy";
import type { Identity } from "../proxy/identity";
import {
  notifyCompileDependencyChanging,
  invalidateCompileDisclosuresForSources,
  resetCompileInvalidationStateForTests
} from "../compile/invalidation";
import type { ReleaseOperationContext } from "../security/ledger";

// ─── Shared fixtures ─────────────────────────────────────────────────────────

const INSTANCE = "inst_req0377_t4";
const T0 = Date.parse("2026-12-31T00:00:00.000Z");
const DEFAULT_POLICY = resolveQueryLimitPolicy(undefined, {} as NodeJS.ProcessEnv);

const EAST_ROW: CompileDisclosableRowPredicate = {
  kind: "column_eq",
  column: "region",
  valueType: "string",
  value: "East"
};

const DAILY_SOURCE: CompileSemanticSource = {
  name: "daily",
  columns: [
    { name: "region", type: "varchar(32)", visible: true },
    { name: "status", type: "varchar(32)", visible: true },
    { name: "dt", type: "date", visible: true },
    { name: "amount", type: "decimal(12,2)", visible: true },
    { name: "secret_note", type: "varchar(32)", visible: false }
  ],
  measures: [
    { name: "amount_sum", aggregation: "SUM", column: "amount" }
  ]
};

function makeEvidence(
  overrides: Partial<CompileBaseTableEvidence> = {}
): CompileBaseTableEvidence {
  const base = {
    instanceId: INSTANCE,
    connectionId: "doris-main",
    catalog: "internal",
    schema: "demo_db",
    table: "daily",
    mappingFingerprint: "",
    tableType: "BASE TABLE" as const,
    evidenceKind: "doris_fe_internal" as const,
    partitionKeys: [],
    observedAt: new Date(T0).toISOString(),
    syncSeq: 10,
    syncStatus: "complete" as const,
    ...overrides
  };
  const fingerprint =
    overrides.mappingFingerprint && overrides.mappingFingerprint.length > 0
      ? overrides.mappingFingerprint
      : computeCompileMappingFingerprint({
          instanceId: base.instanceId,
          connectionId: base.connectionId,
          catalog: base.catalog,
          schema: base.schema,
          table: base.table,
          evidenceKind: base.evidenceKind
        });
  return { ...base, mappingFingerprint: fingerprint } as CompileBaseTableEvidence;
}

function makeDorisSetup(overrides: Partial<CompileBaseTableEvidence> = {}) {
  const connection = {
    id: "doris-main",
    engine: "doris",
    database: "internal.demo_db",
    wireProtocol: "mysql"
  };
  const evidence = makeEvidence(overrides);
  const routingResult = resolveCompileTargetRouting({
    connection: connection as never,
    instanceId: INSTANCE,
    evidence
  });
  if (!routingResult.ok) throw new Error(`routing failed: ${routingResult.detail}`);
  return {
    source: DAILY_SOURCE,
    evidence,
    routing: routingResult as VerifiedCompileRouting
  };
}

const DEFAULT_ARGS = {
  connection_id: "doris-main",
  measures: ["daily.amount_sum"]
};

const IDENTITY: Identity = {
  userId: "compile-agent",
  tokenLabel: "compile-token",
  tokenHashPrefix: "sha256:aaaaaaaaaaaa",
  client: "vitest"
};

function makeTransport(options: {
  admission?: "allow" | "revoke" | "unverified" | "missing";
  autoFinish?: boolean;
} = {}) {
  let admission = options.admission ?? "allow";
  const autoFinish = options.autoFinish !== false;
  const written: Buffer[] = [];
  const errors: Buffer[] = [];
  let headersSent = false;
  let closed = false;
  let resolveCompleted!: (delivered: boolean) => void;
  const completed = new Promise<boolean>((resolve) => {
    resolveCompleted = resolve;
  });
  let settled = false;
  const settle = (delivered: boolean): void => {
    if (settled) return;
    settled = true;
    resolveCompleted(delivered);
  };
  return {
    written,
    errors,
    completed,
    setAdmission(next: "allow" | "revoke" | "unverified" | "missing") {
      admission = next;
    },
    setHeadersSent(value: boolean) {
      headersSent = value;
    },
    setClosed(value: boolean) {
      closed = value;
    },
    finishDelivery(delivered = true) {
      headersSent = true;
      settle(delivered);
    },
    target: {
      headersSent: () => headersSent,
      isClosed: () => closed,
      sampleSendAdmission: () => admission,
      writeFrozenNow(bytes: Buffer) {
        written.push(Buffer.from(bytes));
        headersSent = true;
        if (autoFinish) queueMicrotask(() => settle(true));
        return { completed };
      },
      writeErrorNow(bytes: Buffer) {
        errors.push(Buffer.from(bytes));
        headersSent = true;
      }
    } satisfies CompileDeliveryTarget
  };
}

function makeLedger(faults: { admit?: boolean; prepare?: boolean } = {}) {
  const events: string[] = [];
  const contexts: ReleaseOperationContext[] = [];
  const ledger: CompileLedgerLike = {
    async admit(ctx) {
      contexts.push(ctx);
      events.push("request_admitted");
      return faults.admit === true ? { ok: false, code: "SECURITY_STORE_UNAVAILABLE" } : { ok: true };
    },
    async prepare() {
      events.push("response_prepared");
      return faults.prepare === true ? { ok: false, code: "SECURITY_STORE_UNAVAILABLE" } : { ok: true };
    },
    async delivered() {
      events.push("response_delivered");
      return { ok: true };
    },
    async failed(_ctx, reason) {
      events.push(`response_failed:${reason}`);
      return { ok: true };
    }
  };
  return { events, contexts, ledger };
}

function makeAudit(faults: { admit?: boolean; update?: boolean } = {}) {
  const admissions: CompileAuditAdmissionEntry[] = [];
  const updates: Array<{ operationId: string; patch: Record<string, unknown> }> = [];
  const writer: CompileAuditWriter = {
    async writeAdmission(entry) {
      if (faults.admit) throw new Error("audit_write_failed");
      admissions.push(entry);
    },
    async update(operationId, patch) {
      if (faults.update) throw new Error("audit_update_failed");
      updates.push({ operationId, patch: patch as Record<string, unknown> });
    }
  };
  return { admissions, updates, writer };
}

function makeLoader(options: {
  state?: Partial<Extract<CompileSnapshotLoadResult, { ok: true }>["state"]>;
  fail?: { reason: "tool_forbidden" | "invalid_arguments" | "compile_unsupported" | "compile_stale" | "compile_unavailable"; detail: string };
  onLoad?: (context: Parameters<CompileSnapshotLoader>[0]) => Promise<void> | void;
  override?: Partial<CompileSnapshotLoadResult & { ok: true }>;
} = {}): CompileSnapshotLoader {
  return async (ctx) => {
    await options.onLoad?.(ctx);
    if (options.fail) return { ok: false, ...options.fail };
    const setup = makeDorisSetup();
    const base: CompileSnapshotLoadResult & { ok: true } = {
      ok: true,
      state: {
        credentialActive: true,
        credentialExpiresAt: T0 + 60 * 60 * 1000,
        grantRevision: "compile_roles:1",
        sourceDefinitionDigest: "def-digest-1",
        semanticVersion: "pub-1",
        rowPolicyDigest: "rp-1",
        evidenceSyncSeq: setup.evidence.syncSeq,
        evidenceObservedAt: T0,
        roleIds: ["compile_roles"],
        compileGrantRef: "compile_roles:doris-main:daily",
        physicalTable: setup.routing.physicalTable,
        dialect: setup.routing.dialect,
        ...options.state
      },
      source: setup.source,
      routing: setup.routing,
      evidence: setup.evidence,
      rowPredicate: EAST_ROW,
      limitPolicy: DEFAULT_POLICY,
      ...options.override
    };
    return base;
  };
}

function makeDeps(overrides: Partial<CompileHandlerDeps> & {
  loaderOptions?: Parameters<typeof makeLoader>[0];
  ledgerFaults?: { admit?: boolean; prepare?: boolean };
  auditFaults?: { admit?: boolean; update?: boolean };
  usage?: CompileUsageRecorder;
} = {}) {
  const barrier = overrides.barrier ?? new CompileSendBarrier({ now: () => T0 });
  const ledgerState = makeLedger(overrides.ledgerFaults);
  const auditState = makeAudit(overrides.auditFaults);
  const usage = overrides.usage ?? new CompileUsageRecorder();
  const deps: CompileHandlerDeps = {
    barrier,
    governor: new CompileResourceGovernor({ now: () => T0 }),
    ledger: ledgerState.ledger,
    now: () => T0,
    authorize: () => ({ allowed: true, permissionSnapshotHash: "perm-hash-1" }),
    loadSnapshot: makeLoader(overrides.loaderOptions),
    candidateCompiler: createDeterministicCandidateCompiler(),
    audit: auditState.writer,
    usage,
    ...overrides
  };
  return { deps, barrier, ledgerState, auditState, usage };
}

function makeInput(
  overrides: Partial<HandleCompileCallInput> & { transport: CompileDeliveryTarget }
): HandleCompileCallInput {
  return {
    requestId: "qc-001",
    traceId: "trace-qc-001",
    operationId: "op-qc-001",
    identity: IDENTITY,
    args: DEFAULT_ARGS,
    rawArgumentsJson: JSON.stringify(DEFAULT_ARGS),
    mode: "canonical",
    ...overrides
  };
}

function parseToolText(bytes: Buffer): Record<string, unknown> {
  const envelope = JSON.parse(bytes.toString("utf8")) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  return JSON.parse(envelope.result.content[0]!.text) as Record<string, unknown>;
}

function parseErrorText(bytes: Buffer): { reason?: string; trace_id?: string; isError?: boolean } {
  const envelope = JSON.parse(bytes.toString("utf8")) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  const text = JSON.parse(envelope.result.content[0]!.text) as Record<string, unknown>;
  return { ...text, isError: envelope.result.isError === true } as never;
}

function pauseHook() {
  let entered!: () => void;
  const enteredPromise = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    hook: async () => {
      entered();
      await gate;
    },
    entered: enteredPromise,
    release
  };
}

beforeEach(() => {
  resetCompileInvalidationStateForTests();
  resetCompileUsageForTests();
});

// ─── 1. Raw JSON-RPC envelope guard (QC-05) ─────────────────────────────────

describe("REQ-0377 T4 — raw JSON-RPC envelope pre-parse guard (QC-05)", () => {
  const compileCall = (args: unknown, extra = "") =>
    `{"jsonrpc":"2.0","id":"qc-1","method":"tools/call","params":{"name":"data_query_compile","arguments":${JSON.stringify(args)}}${extra}}`;

  it("detects duplicate name keys with compile first OR second and never routes to legacy", () => {
    const compileFirst =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"data_query_compile","name":"data_query_run","arguments":{"connection_id":"c","measures":["s.m"]}}}';
    const compileSecond =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"data_query_run","name":"data_query_compile","arguments":{"connection_id":"c","measures":["s.m"]}}}';
    for (const raw of [compileFirst, compileSecond]) {
      const result = inspectRawCompileJsonRpcEnvelope(raw);
      expect(result.decision).toBe("reject");
      expect(result.isCompile).toBe(true);
      expect(result.hasDuplicateKeys).toBe(true);
      expect(result.duplicateKeys.some((entry) => entry.key === "name")).toBe(true);
      expect(result.rejection).toMatchObject({
        reason: "invalid_arguments",
        detail: "duplicate_key",
        jsonRpcCode: -32602
      });
      expect(rawCompileEnvelopeNeedsIntercept(result)).toBe(true);
    }
  });

  it("detects duplicate arguments and nested decoded duplicate keys (\\u0066ield)", () => {
    const dupArgs =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"data_query_compile","arguments":{"connection_id":"c","measures":["s.m"]},"arguments":{"connection_id":"c","measures":["s.m"]}}}';
    const dupArgsResult = inspectRawCompileJsonRpcEnvelope(dupArgs);
    expect(dupArgsResult.decision).toBe("reject");
    expect(dupArgsResult.duplicateKeys.some((entry) => entry.key === "arguments")).toBe(true);

    const escapedNested =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"data_query_compile","arguments":{"connection_id":"c","measures":["s.m"],"filters":[{"field":"daily.region","\\u0066ield":"daily.status","op":"eq","value":"East"}]}}}';
    const nestedResult = inspectRawCompileJsonRpcEnvelope(escapedNested);
    expect(nestedResult.decision).toBe("reject");
    expect(nestedResult.hasDuplicateKeys).toBe(true);
    expect(nestedResult.duplicateKeys.some((entry) => entry.key === "field")).toBe(true);
    expect(nestedResult.rejection?.reason).toBe("invalid_arguments");
  });

  it("detects escaped compile name values anywhere in the request", () => {
    const escapedName =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"\\u0064ata_query_compile","arguments":{"connection_id":"c","measures":["s.m"]}}}';
    const result = inspectRawCompileJsonRpcEnvelope(escapedName);
    expect(result.decision).toBe("compile");
    expect(result.isCompile).toBe(true);
    expect(result.argumentsRaw).toBe('{"connection_id":"c","measures":["s.m"]}');
    expect(result.method).toBe("tools/call");
    expect(result.id).toBe(1);
  });

  it("rejects batch requests containing data_query_compile as protocol error", () => {
    const batch = `[${compileCall(DEFAULT_ARGS)},{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"data_query_run","arguments":{}}}]`;
    const result = inspectRawCompileJsonRpcEnvelope(batch);
    expect(result.decision).toBe("reject");
    expect(result.isBatch).toBe(true);
    expect(result.batchContainsCompile).toBe(true);
    expect(result.rejection).toMatchObject({
      reason: "invalid_request",
      detail: "batch_compile_not_allowed",
      jsonRpcCode: -32600
    });
  });

  it("rejects malformed compile JSON-RPC cleanly and never treats it as passthrough", () => {
    const truncated =
      '{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"data_query_compile","arguments":{"connection_id":"c"';
    const result = inspectRawCompileJsonRpcEnvelope(truncated);
    expect(result.decision).toBe("reject");
    expect(result.isCompile).toBe(true);
    expect(result.malformed).toBe(true);
    expect(result.rejection).toMatchObject({
      reason: "invalid_request",
      detail: "malformed_json_rpc",
      jsonRpcCode: -32700
    });
    const badVersion =
      '{"jsonrpc":"1.0","id":1,"method":"tools/call","params":{"name":"data_query_compile","arguments":{}}}';
    expect(inspectRawCompileJsonRpcEnvelope(badVersion).decision).toBe("reject");
  });

  it("extracts exact raw numeric lexemes for limit and filter values", () => {
    const raw =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"data_query_compile","arguments":{"connection_id":"c","measures":["s.m"],"filters":[{"field":"s.a","op":"eq","value":1e2},{"field":"s.b","op":"eq","value":-0}],"limit":1.0}}}';
    const result = inspectRawCompileJsonRpcEnvelope(raw);
    expect(result.decision).toBe("compile");
    expect(result.limitLexeme).toBe("1.0");
    expect(result.filterValueLexemes).toEqual(["1e2", "-0"]);
    expect(result.rawNumericLexemes).toMatchObject({
      limit: "1.0",
      "filters[0].value": "1e2",
      "filters[1].value": "-0"
    });
  });

  it("passes legitimate non-compile canonical and legacy RPCs through untouched", () => {
    const legacyDuplicate =
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"lucy_query","name":"lucy_query","arguments":{"question":"how do I use data_query_compile?"}}}';
    const legacyResult = inspectRawCompileJsonRpcEnvelope(legacyDuplicate);
    expect(legacyResult.decision).toBe("passthrough");
    expect(legacyResult.isCompile).toBe(false);

    const canonical =
      '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"data_query_run","arguments":{"connection_id":"doris-main","measures":["daily.amount_sum"]}}}';
    const canonicalResult = inspectRawCompileJsonRpcEnvelope(canonical);
    expect(canonicalResult.decision).toBe("passthrough");
    expect(canonicalResult.isCompile).toBe(false);

    const malformedLegacy = '{"jsonrpc":"2.0","id":3,"method":"tools/call",';
    expect(inspectRawCompileJsonRpcEnvelope(malformedLegacy).decision).toBe("passthrough");
  });
});

// ─── 2. Barrier, invalidation hook & snapshot contract (QC-07 / QC-17) ──────

describe("REQ-0377 T4 — send barrier & invalidation hook wiring", () => {
  it("synchronously marks affected sources changing, bumps sequence and cancels in-flight compile", async () => {
    const barrier = new CompileSendBarrier({ now: () => T0 });
    const captured = await barrier.captureImmutableSnapshot({
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-1",
      loader: makeLoader()
    });
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    const controller = new AbortController();
    const request = barrier.attachRequestBarrier(captured.snapshot, controller);
    expect(request.assertFinalSendSync(T0, "allow").allowed).toBe(true);

    const event = invalidateCompileDisclosuresForSources(
      [{ connectionId: "doris-main", sourceName: "daily" }],
      { reason: "role_changed", kind: "role_write" }
    );
    expect(event.sequence).toBeGreaterThan(0);
    expect(request.isAborted()).toBe(true);
    expect(controller.signal.aborted).toBe(true);
    expect(barrier.sourceState("doris-main::daily")).toBe("changing");
    const blocked = request.assertFinalSendSync(T0, "allow");
    expect(blocked).toMatchObject({ allowed: false, reason: "tool_forbidden" });
    barrier.dispose();
  });

  it("unknown scope closes every compile binding and cancels all active requests", async () => {
    const barrier = new CompileSendBarrier({ now: () => T0 });
    const captured = await barrier.captureImmutableSnapshot({
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-2",
      loader: makeLoader()
    });
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    const request = barrier.attachRequestBarrier(captured.snapshot, new AbortController());
    notifyCompileDependencyChanging({
      reason: "unknown_scope_write",
      allSources: true,
      kind: "other"
    });
    expect(request.isAborted()).toBe(true);
    expect(request.assertFinalSendSync(T0, "allow").allowed).toBe(false);
    barrier.dispose();
  });

  it("refuses snapshot capture on cold start, rebuilding, broken stream, unknown writer, out-of-order or seq race", async () => {
    const baseInput = {
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-3"
    };
    const cold = new CompileSendBarrier({ initiallyReady: false, now: () => T0 });
    expect(await cold.captureImmutableSnapshot({ ...baseInput, loader: makeLoader() })).toMatchObject({
      ok: false,
      reason: "compile_unavailable",
      detail: "compile_barrier_cold_starting"
    });
    cold.dispose();

    const barrier = new CompileSendBarrier({ now: () => T0 });
    barrier.markRebuilding(true);
    expect(await barrier.captureImmutableSnapshot({ ...baseInput, loader: makeLoader() })).toMatchObject({
      ok: false,
      detail: "compile_barrier_rebuilding"
    });
    barrier.markRebuilding(false);

    barrier.setStreamHealthy(false);
    expect(await barrier.captureImmutableSnapshot({ ...baseInput, loader: makeLoader() })).toMatchObject({
      ok: false,
      detail: "compile_stream_broken"
    });
    barrier.setStreamHealthy(true);

    barrier.setWriterKnown(false);
    expect(await barrier.captureImmutableSnapshot({ ...baseInput, loader: makeLoader() })).toMatchObject({
      ok: false,
      detail: "compile_unknown_writer"
    });
    barrier.setWriterKnown(true);

    barrier.setOutOfOrder(true);
    expect(await barrier.captureImmutableSnapshot({ ...baseInput, loader: makeLoader() })).toMatchObject({
      ok: false,
      reason: "compile_stale",
      detail: "compile_out_of_order"
    });
    barrier.setOutOfOrder(false);

    // Sequence changes during the async read -> refuse.
    let releaseLoader!: () => void;
    const loaderGate = new Promise<void>((resolve) => {
      releaseLoader = resolve;
    });
    let enteredLoader!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      enteredLoader = resolve;
    });
    const raced = barrier.captureImmutableSnapshot({
      ...baseInput,
      loader: async (ctx) => {
        enteredLoader();
        await loaderGate;
        return makeLoader()(ctx);
      }
    });
    await enteredPromise;
    notifyCompileDependencyChanging({ reason: "concurrent_write", allSources: true });
    releaseLoader();
    expect(await raced).toMatchObject({
      ok: false,
      reason: "compile_stale",
      detail: "compile_snapshot_sequence_changed"
    });
    barrier.dispose();
  });

  it("description-only semantic publish event stales in-flight but retry adopts new version without re-sign", async () => {
    const barrier = new CompileSendBarrier({ now: () => T0 });
    const first = await barrier.captureImmutableSnapshot({
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-pub-1",
      loader: makeLoader({ state: { semanticVersion: "pub-1" } })
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const request = barrier.attachRequestBarrier(first.snapshot, new AbortController());
    expect(request.assertFinalSendSync(T0, "allow").allowed).toBe(true);

    notifyCompileDependencyChanging({
      kind: "semantic_publish",
      reason: "semantic_publish_changed:no_substance_change",
      sources: [],
      allSources: false
    });
    expect(request.assertFinalSendSync(T0, "allow")).toMatchObject({
      allowed: false,
      reason: "compile_stale"
    });

    const retry = await barrier.captureImmutableSnapshot({
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-pub-2",
      loader: makeLoader({ state: { semanticVersion: "pub-2" } })
    });
    expect(retry.ok).toBe(true);
    if (!retry.ok) return;
    expect(retry.snapshot.semanticVersion).toBe("pub-2");
    expect(barrier.getSemanticVersion()).toBe("pub-2");
    expect(barrier.attachRequestBarrier(retry.snapshot, new AbortController()).assertFinalSendSync(T0, "allow").allowed).toBe(true);
    barrier.dispose();
  });

  it("final gate synchronously enforces credential expiry, evidence TTL, version drift and sendAdmission", async () => {
    const barrier = new CompileSendBarrier({ now: () => T0 });
    const captured = await barrier.captureImmutableSnapshot({
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-4",
      loader: makeLoader({ state: { credentialExpiresAt: T0 + 1000 } })
    });
    expect(captured.ok).toBe(true);
    if (!captured.ok) return;
    const request = barrier.attachRequestBarrier(captured.snapshot, new AbortController());

    expect(request.assertFinalSendSync(T0 + 999, "allow").allowed).toBe(true);
    expect(request.assertFinalSendSync(T0 + 1000, "allow")).toMatchObject({
      allowed: false,
      reason: "tool_forbidden",
      detail: "credential_expired"
    });
    expect(request.assertFinalSendSync(T0 + 100, "missing")).toMatchObject({
      allowed: false,
      reason: "compile_unavailable",
      detail: "send_admission_missing",
      discardSql: true
    });
    expect(request.assertFinalSendSync(T0 + 100, "unverified")).toMatchObject({
      allowed: false,
      reason: "compile_unavailable",
      detail: "send_admission_unverified"
    });
    expect(request.assertFinalSendSync(T0 + 100, "revoke")).toMatchObject({
      allowed: false,
      reason: "tool_forbidden",
      detail: "send_admission_revoked"
    });

    // Evidence TTL: 23:59:59 is valid; exactly 24h is expired (independent of credential expiry).
    const evidenceBarrier = new CompileSendBarrier({ now: () => T0 });
    const evidenceCap = await evidenceBarrier.captureImmutableSnapshot({
      principalId: IDENTITY.userId,
      credentialId: IDENTITY.tokenHashPrefix,
      connectionId: "doris-main",
      sourceName: "daily",
      traceId: "trace-4b",
      loader: makeLoader({ state: { credentialExpiresAt: T0 + 48 * 60 * 60 * 1000 } })
    });
    expect(evidenceCap.ok).toBe(true);
    if (!evidenceCap.ok) return;
    const evidenceReq = evidenceBarrier.attachRequestBarrier(evidenceCap.snapshot, new AbortController());
    expect(
      evidenceReq.assertFinalSendSync(T0 + 24 * 60 * 60 * 1000 - 1000, "allow").allowed
    ).toBe(true);
    expect(evidenceReq.assertFinalSendSync(T0 + 24 * 60 * 60 * 1000, "allow")).toMatchObject({
      allowed: false,
      reason: "compile_unavailable",
      detail: "evidence_expired"
    });
    evidenceBarrier.dispose();

    barrier.setSemanticVersion("pub-2");
    expect(request.assertFinalSendSync(T0 + 100, "allow")).toMatchObject({
      allowed: false,
      reason: "compile_stale",
      detail: "compile_semantic_version_changed"
    });
    barrier.dispose();
  });

  it("split+WAL coordinator: PREPARE -> all ACK -> COMMIT -> reload ACK -> reopen", async () => {
    const wal = new InMemorySplitBarrierWal({
      version: 1,
      prepareSeq: 1,
      commitSeq: 1,
      generation: 1,
      state: "open",
      updatedAt: new Date(T0).toISOString()
    });
    const coordinator = new CompileSplitBarrierCoordinator({ wal, now: () => T0, ackTimeoutMs: 200 });
    expect(await coordinator.recover()).toMatchObject({ ok: true });
    expect(coordinator.isOpen()).toBe(true);

    const timeline: string[] = [];
    const memberHooks = (id: string): SplitSenderMemberHooks => {
      let closed = false;
      return {
        closeAdmission() {
          closed = true;
          timeline.push(`${id}:close`);
        },
        async onPrepare(seq) {
          expect(closed).toBe(true);
          timeline.push(`${id}:prepare:${seq}`);
        },
        async onCommit(seq) {
          timeline.push(`${id}:commit:${seq}`);
        },
        onReopen(seq) {
          closed = false;
          timeline.push(`${id}:reopen:${seq}`);
        }
      };
    };
    expect((await coordinator.registerMember("s1", memberHooks("s1"))).ok).toBe(true);
    expect((await coordinator.registerMember("s2", memberHooks("s2"))).ok).toBe(true);

    const result = await coordinator.runControlledWrite({
      reason: "role_write",
      apply: async () => {
        timeline.push("apply");
        return "applied";
      }
    });
    expect(result).toMatchObject({ ok: true, value: "applied", prepareSeq: 2, commitSeq: 3 });
    expect(timeline.indexOf("s1:close")).toBeLessThan(timeline.indexOf("apply"));
    expect(timeline.indexOf("s2:close")).toBeLessThan(timeline.indexOf("apply"));
    expect(timeline.indexOf("s1:prepare:2")).toBeLessThan(timeline.indexOf("apply"));
    expect(timeline.indexOf("s2:prepare:2")).toBeLessThan(timeline.indexOf("apply"));
    expect(timeline.indexOf("apply")).toBeLessThan(timeline.indexOf("s1:commit:3"));
    expect(timeline.indexOf("s1:commit:3")).toBeLessThan(timeline.indexOf("s1:reopen:3"));
    expect(coordinator.isOpen()).toBe(true);
    expect(wal.peek()).toMatchObject({ state: "open", commitSeq: 3 });
  });

  it("split+WAL coordinator: missing ACK never commits; isolated old sender removed cleanly", async () => {
    const wal = new InMemorySplitBarrierWal({
      version: 1,
      prepareSeq: 1,
      commitSeq: 1,
      generation: 1,
      state: "open",
      updatedAt: new Date(T0).toISOString()
    });
    const coordinator = new CompileSplitBarrierCoordinator({ wal, now: () => T0, ackTimeoutMs: 50 });
    await coordinator.recover();
    let applied = false;
    let s1Reopened = false;
    await coordinator.registerMember("s1", {
      closeAdmission() {},
      onPrepare() {
        return new Promise<void>(() => {
          // never ACK
        });
      },
      onCommit() {},
      onReopen() {
        s1Reopened = true;
      }
    });
    await coordinator.registerMember("s2", {
      closeAdmission() {},
      async onPrepare() {},
      async onCommit() {},
      onReopen() {}
    });
    s1Reopened = false;
    const failed = await coordinator.runControlledWrite({
      reason: "publish",
      apply: async () => {
        applied = true;
      }
    });
    expect(failed).toMatchObject({ ok: false, reason: "missing_ack", committed: false });
    expect(applied).toBe(false);
    expect(coordinator.isOpen()).toBe(false);
    expect(s1Reopened).toBe(false);
    // Cannot remove the unacknowledged member without confirming isolation.
    expect(coordinator.removeMember("s1", {})).toMatchObject({ ok: false, reason: "missing_ack_member_not_isolated" });
    expect(coordinator.removeMember("s1", { isolatedOrStopped: true })).toMatchObject({ ok: true });
    expect(await coordinator.reopenAfterIsolation("old_sender_isolated")).toMatchObject({ ok: true });
    expect(coordinator.isOpen()).toBe(true);
    expect(wal.peek()?.prepareSeq).toBeGreaterThanOrEqual(2);
  });

  it("split+WAL coordinator: missing commit ACK keeps compile closed; new sender must sync; outage/restart needs durable recovery", async () => {
    const wal = new InMemorySplitBarrierWal({
      version: 1,
      prepareSeq: 1,
      commitSeq: 1,
      generation: 1,
      state: "open",
      updatedAt: new Date(T0).toISOString()
    });
    const coordinator = new CompileSplitBarrierCoordinator({ wal, now: () => T0, ackTimeoutMs: 50 });
    await coordinator.recover();
    let syncCalls = 0;
    await coordinator.registerMember("slow-reload", {
      closeAdmission() {},
      async onPrepare() {},
      onCommit() {
        return new Promise<void>(() => {
          // never ACK reload
        });
      }
    });
    const commitMissing = await coordinator.runControlledWrite({
      reason: "publish",
      apply: () => "ok"
    });
    expect(commitMissing).toMatchObject({ ok: false, reason: "missing_ack", committed: true });
    expect(coordinator.isOpen()).toBe(false);
    expect(coordinator.removeMember("slow-reload", { isolatedOrStopped: true }).ok).toBe(true);
    expect(await coordinator.reopenAfterIsolation()).toMatchObject({ ok: true });

    // A new sender syncs to durable state before registering.
    const syncResult = await coordinator.registerMember("new-sender", {
      closeAdmission() {},
      onSync(current) {
        syncCalls += 1;
        expect(current.commitSeq).toBeGreaterThanOrEqual(3);
      },
      async onPrepare() {},
      async onCommit() {}
    });
    expect(syncResult.ok).toBe(true);
    expect(syncCalls).toBe(1);

    // Control-plane outage closes compile; WAL failure keeps it closed.
    coordinator.markControlPlaneOutage("network_partition");
    expect(coordinator.isOpen()).toBe(false);
    wal.failLoad = true;
    expect(await coordinator.recoverAfterOutage()).toMatchObject({ ok: false, reason: "split_wal_unreadable" });
    expect(coordinator.isOpen()).toBe(false);
    wal.failLoad = false;
    expect(await coordinator.recoverAfterOutage()).toMatchObject({ ok: true });
    expect(coordinator.isOpen()).toBe(true);

    // Restart with an interrupted (prepared/committed) durable state stays closed.
    wal.failLoad = false;
    const interruptedState: SplitBarrierDurableState = {
      version: 1,
      prepareSeq: 5,
      commitSeq: 4,
      generation: 5,
      state: "prepared",
      updatedAt: new Date(T0).toISOString()
    };
    const wal2 = new InMemorySplitBarrierWal(interruptedState);
    const restarted = new CompileSplitBarrierCoordinator({ wal: wal2, now: () => T0 });
    expect(restarted.isOpen()).toBe(false);
    expect(await restarted.recover()).toMatchObject({ ok: false, reason: "split_recovery_required:prepared" });
    expect(restarted.isOpen()).toBe(false);
    // A timeout never implies success: coordinator stays closed.
    expect(await restarted.recoverAfterOutage()).toMatchObject({ ok: false });
    expect(restarted.isOpen()).toBe(false);

    // Split-mode send barrier stays closed when the coordinator is absent/closed.
    const closedCoordinator = new CompileSplitBarrierCoordinator({
      wal: new InMemorySplitBarrierWal({ ...interruptedState, state: "closed" }),
      now: () => T0
    });
    await closedCoordinator.recover();
    const splitBarrier = new CompileSendBarrier({
      mode: "split",
      splitCoordinator: closedCoordinator,
      now: () => T0
    });
    expect(
      await splitBarrier.captureImmutableSnapshot({
        principalId: IDENTITY.userId,
        credentialId: IDENTITY.tokenHashPrefix,
        connectionId: "doris-main",
        sourceName: "daily",
        traceId: "trace-split",
        loader: makeLoader()
      })
    ).toMatchObject({ ok: false, reason: "compile_unavailable", detail: "compile_split_coordinator_closed" });
    splitBarrier.dispose();
  });
});

// ─── 3. End-to-end compile handler ───────────────────────────────────────────

describe("REQ-0377 T4 — compile handler end-to-end (QC-01/03/04/07/08/10/14)", () => {
  it("returns strictly the five-field JSON payload and records admitted->prepared->delivered", async () => {
    const { deps, ledgerState, auditState, usage } = makeDeps();
    const transport = makeTransport();
    const result = await handleCompileCall(deps, makeInput({ transport: transport.target }));

    expect(result).toMatchObject({ outcome: "ok", deliveryStatus: "sent", wroteSql: true, responseWritten: true });
    expect(transport.written).toHaveLength(1);
    expect(transport.errors).toHaveLength(0);
    const payload = parseToolText(transport.written[0]!);
    expect(Object.keys(payload).sort()).toEqual(
      ["dialect", "executed", "semantic_version", "sql", "trace_id"].sort()
    );
    expect(payload.executed).toBe(false);
    expect(payload.dialect).toBe("doris");
    expect(payload.semantic_version).toBe("pub-1");
    expect(payload.trace_id).toBe("trace-qc-001");
    expect(String(payload.sql)).toContain("`region` = 'East'");
    expect(String(payload.sql)).not.toContain("secret_note");
    expect(JSON.stringify(payload)).not.toMatch(/rows|cursor|samples|secret_note/i);
    expect(ledgerState.events).toEqual(["request_admitted", "response_prepared", "response_delivered"]);
    expect(auditState.admissions).toHaveLength(1);
    expect(auditState.admissions[0]).toMatchObject({
      outcome: "ok",
      decisionReason: "allowed",
      permissionSnapshotHash: "perm-hash-1"
    });
    expect(auditState.updates.at(-1)?.patch).toMatchObject({ deliveryStatus: "sent" });
    expect(usage.snapshot()).toMatchObject({ attempts: 1, successes: 1, deliveriesKnown: 1 });
  });

  it("rejects legacy-mode direct calls without listing or executing compile, and keeps unknown vs unauthorized uniform", async () => {
    const { deps, ledgerState, auditState } = makeDeps();
    const legacyTransport = makeTransport();
    const legacy = await handleCompileCall(
      deps,
      makeInput({ transport: legacyTransport.target, mode: "legacy" })
    );
    expect(legacy).toMatchObject({ outcome: "denied", reason: "tool_forbidden", wroteSql: false });
    expect(legacyTransport.written).toHaveLength(0);
    expect(legacyTransport.errors).toHaveLength(1);
    expect(parseErrorText(legacyTransport.errors[0]!)).toMatchObject({
      reason: "tool_forbidden",
      isError: true
    });
    expect(ledgerState.events).toEqual([]);
    expect(auditState.admissions[0]).toMatchObject({ outcome: "denied", decisionReason: "tool_forbidden" });

    // Unknown vs unauthorized targets produce byte-identical tool errors.
    const unknown = makeTransport();
    const unauthorized = makeTransport();
    const unknownDeps = makeDeps({
      authorize: () => ({ allowed: false, reason: "tool_forbidden", detail: "unknown_target" })
    });
    const unauthorizedDeps = makeDeps({
      authorize: () => ({ allowed: false, reason: "tool_forbidden", detail: "unauthorized_target" })
    });
    await handleCompileCall(unknownDeps.deps, makeInput({ transport: unknown.target }));
    await handleCompileCall(unauthorizedDeps.deps, makeInput({ transport: unauthorized.target }));
    expect(unknown.errors[0]!.toString("utf8")).toBe(unauthorized.errors[0]!.toString("utf8"));
    expect(unknown.errors[0]!.toString("utf8")).not.toMatch(/orders|daily|warehouse|unknown_target|unauthorized_target/);
  });

  it("rejects invalid shapes and raw numeric lexemes (1.0 / 1e2 / -0) with zero SQL", async () => {
    const cases = [
      { raw: '{"connection_id":"doris-main","measures":["daily.amount_sum"],"limit":1.0}', availableLimit: false },
      { raw: '{"connection_id":"doris-main","measures":["daily.amount_sum"],"limit":1e2}', rawArgs: true },
      { raw: '{"connection_id":"doris-main","measures":["daily.amount_sum"],"filters":[{"field":"daily.amount","op":"eq","value":-0}]}' },
      { raw: '{"connection_id":"doris-main","measures":["daily.amount_sum"],"execute":true}' },
      { raw: '{"connection_id":"doris-main","measures":["daily.amount_sum"],"sql":"select 1"}' }
    ];
    for (const item of cases) {
      const { deps, auditState } = makeDeps();
      const transport = makeTransport();
      const args = JSON.parse(item.raw);
      const result = await handleCompileCall(
        deps,
        makeInput({
          transport: transport.target,
          args,
          rawArgumentsJson: item.raw
        })
      );
      expect(result).toMatchObject({ outcome: "denied", reason: "invalid_arguments", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(parseErrorText(transport.errors[0]!)).toMatchObject({ reason: "invalid_arguments", isError: true });
      expect(auditState.admissions[0]).toMatchObject({ outcome: "denied", decisionReason: "invalid_arguments" });
    }
  });

  it("QC-07: pause before admission — revoke tool, narrow scope, disable principal, expire credential, expire evidence, switch semantic publish", async () => {
    // 1) revoke tool / narrow scope via source invalidation during pause.
    {
      const gate = pauseHook();
      const { deps, ledgerState, auditState, barrier } = makeDeps();
      const transport = makeTransport();
      deps.testHooks = { onBeforeAdmission: gate.hook };
      const pending = handleCompileCall(deps, makeInput({ transport: transport.target }));
      await gate.entered;
      invalidateCompileDisclosuresForSources([{ connectionId: "doris-main", sourceName: "daily" }], {
        reason: "role_revoked_compile",
        kind: "role_write"
      });
      gate.release();
      const result = await pending;
      expect(result).toMatchObject({ reason: "tool_forbidden", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(parseErrorText(transport.errors[0]!).reason).toBe("tool_forbidden");
      expect(ledgerState.events).toEqual([]);
      expect(auditState.admissions[0]).toMatchObject({ outcome: "denied", decisionReason: "tool_forbidden" });
      barrier.dispose();
    }
    // 2) disable principal (allSources) during pause.
    {
      const gate = pauseHook();
      const pair = makeDeps();
      const transport = makeTransport();
      pair.deps.testHooks = { onBeforeAdmission: gate.hook };
      const pending = handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      await gate.entered;
      notifyCompileDependencyChanging({ reason: "agent_disabled", allSources: true, kind: "role_write" });
      gate.release();
      const result = await pending;
      expect(result.wroteSql).toBe(false);
      expect(transport.written).toHaveLength(0);
      pair.barrier.dispose();
    }
    // 3) re-authorization denies narrowed scope during pause.
    {
      const gate = pauseHook();
      let allow = true;
      const pair = makeDeps({
        authorize: () => (allow ? { allowed: true } : { allowed: false, reason: "tool_forbidden" })
      });
      const transport = makeTransport();
      pair.deps.testHooks = { onBeforeAdmission: gate.hook };
      const pending = handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      await gate.entered;
      allow = false;
      gate.release();
      const result = await pending;
      expect(result).toMatchObject({ outcome: "denied", reason: "tool_forbidden", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      pair.barrier.dispose();
    }
    // 4) credential expiry and evidence expiry during pause.
    {
      const gate = pauseHook();
      let now = T0;
      const pair = makeDeps({
        now: () => now,
        loaderOptions: { state: { credentialExpiresAt: T0 + 5000 } }
      });
      const transport = makeTransport();
      pair.deps.testHooks = { onBeforeAdmission: gate.hook };
      const pending = handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      await gate.entered;
      now = T0 + 5000;
      gate.release();
      const result = await pending;
      expect(result).toMatchObject({ reason: "tool_forbidden", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      pair.barrier.dispose();
    }
    {
      const gate = pauseHook();
      let now = T0;
      const pair = makeDeps({
        now: () => now,
        loaderOptions: { state: { credentialExpiresAt: T0 + 48 * 60 * 60 * 1000 } }
      });
      const transport = makeTransport();
      pair.deps.testHooks = { onBeforeAdmission: gate.hook };
      const pending = handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      await gate.entered;
      now = T0 + 24 * 60 * 60 * 1000;
      gate.release();
      const result = await pending;
      expect(result).toMatchObject({ reason: "compile_unavailable", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      pair.barrier.dispose();
    }
    // 5) unrelated publish -> in-flight stale, retry succeeds with new semantic_version, no re-sign.
    {
      const gate = pauseHook();
      const pair = makeDeps();
      const transport = makeTransport();
      pair.deps.testHooks = { onBeforeAdmission: gate.hook };
      const pending = handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      await gate.entered;
      pair.barrier.notifySemanticVersionChanging("pub-2");
      gate.release();
      const stale = await pending;
      expect(stale).toMatchObject({ reason: "compile_stale", wroteSql: false });
      expect(transport.written).toHaveLength(0);

      const retryTransport = makeTransport();
      pair.deps.testHooks = {};
      pair.deps.loadSnapshot = makeLoader({ state: { semanticVersion: "pub-2" } });
      const retry = await handleCompileCall(
        pair.deps,
        makeInput({ transport: retryTransport.target, operationId: "op-retry", traceId: "trace-retry" })
      );
      expect(retry).toMatchObject({ outcome: "ok", deliveryStatus: "sent" });
      expect(parseToolText(retryTransport.written[0]!)).toMatchObject({ semantic_version: "pub-2" });
      pair.barrier.dispose();
    }
  });

  it("QC-07/17: pause after response_prepared or before final write — half-open revocation, missing/unverified barrier -> zero SQL + response_failed", async () => {
    for (const hookName of ["onAfterPrepared", "onBeforeFinalWrite"] as const) {
      const gate = pauseHook();
      const pair = makeDeps();
      const { deps, ledgerState, auditState, barrier } = pair;
      const transport = makeTransport();
      deps.testHooks = { [hookName]: gate.hook };
      const pending = handleCompileCall(deps, makeInput({ transport: transport.target }));
      await gate.entered;
      invalidateCompileDisclosuresForSources([{ connectionId: "doris-main", sourceName: "daily" }], {
        reason: "role_revoked_after_prepare",
        kind: "role_write"
      });
      gate.release();
      const result = await pending;
      expect(result).toMatchObject({ reason: "tool_forbidden", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(ledgerState.events).toEqual([
        "request_admitted",
        "response_prepared",
        "response_failed:tool_forbidden"
      ]);
      expect(auditState.admissions[0]).toMatchObject({ outcome: "ok", decisionReason: "allowed" });
      expect(auditState.updates.at(-1)?.patch).toMatchObject({
        outcome: "denied",
        decisionReason: "tool_forbidden",
        deliveryStatus: "unknown"
      });
      const errorText = transport.errors[0]!.toString("utf8");
      expect(errorText).toContain("tool_forbidden");
      expect(errorText).not.toContain("SELECT");
      expect(errorText).not.toContain("East");
      barrier.dispose();
    }
    // missing / unverified sendAdmission blocks even without a revocation event.
    for (const admission of ["missing", "unverified"] as const) {
      const pair = makeDeps();
      const { deps, ledgerState, barrier } = pair;
      const transport = makeTransport();
      deps.testHooks = {
        onBeforeFinalWrite: async () => {
          transport.setAdmission(admission);
        }
      };
      const result = await handleCompileCall(deps, makeInput({ transport: transport.target }));
      expect(result).toMatchObject({ reason: "compile_unavailable", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(ledgerState.events).toEqual([
        "request_admitted",
        "response_prepared",
        "response_failed:compile_unavailable"
      ]);
      expect(parseErrorText(transport.errors[0]!).reason).toBe("compile_unavailable");
      barrier.dispose();
    }
  });

  it("QC-07 reverse order: delivery completes first -> response_delivered; subsequent revoked request rejected", async () => {
    const { deps, ledgerState, auditState, barrier } = makeDeps();
    const transport = makeTransport();
    const first = await handleCompileCall(deps, makeInput({ transport: transport.target }));
    expect(first).toMatchObject({ outcome: "ok", deliveryStatus: "sent", wroteSql: true });
    expect(ledgerState.events).toEqual(["request_admitted", "response_prepared", "response_delivered"]);
    expect(auditState.updates.at(-1)?.patch).toMatchObject({ deliveryStatus: "sent" });

    invalidateCompileDisclosuresForSources([{ connectionId: "doris-main", sourceName: "daily" }], {
      reason: "role_revoked_after_delivery",
      kind: "role_write"
    });
    deps.authorize = () => ({ allowed: false, reason: "tool_forbidden" });
    const secondTransport = makeTransport();
    const secondLedger = makeLedger();
    const secondAudit = makeAudit();
    const second = await handleCompileCall(
      { ...deps, ledger: secondLedger.ledger, audit: secondAudit.writer },
      makeInput({ transport: secondTransport.target, operationId: "op-second", traceId: "trace-second" })
    );
    expect(second).toMatchObject({ outcome: "denied", reason: "tool_forbidden", wroteSql: false });
    expect(secondTransport.written).toHaveLength(0);
    expect(secondLedger.events).toEqual([]);
    barrier.dispose();
  });

  it("QC-08/17: ledger admit/prepare/audit failures block SQL; premature close leaves delivery unknown; disconnect blocks; no redelivery", async () => {
    // Ledger admit failure.
    {
      const pair = makeDeps({ ledgerFaults: { admit: true } });
      const transport = makeTransport();
      const result = await handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      expect(result).toMatchObject({ reason: "compile_unavailable", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(parseErrorText(transport.errors[0]!).reason).toBe("compile_unavailable");
      pair.barrier.dispose();
    }
    // Ledger prepare failure -> response_failed.
    {
      const pair = makeDeps({ ledgerFaults: { prepare: true } });
      const transport = makeTransport();
      const result = await handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      expect(result).toMatchObject({ reason: "compile_unavailable", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(pair.ledgerState.events).toEqual(["request_admitted", "response_prepared", "response_failed:audit_prepare_failed"]);
      pair.barrier.dispose();
    }
    // Audit admission write failure -> abort delivery.
    {
      const pair = makeDeps({ auditFaults: { admit: true } });
      const transport = makeTransport();
      const result = await handleCompileCall(pair.deps, makeInput({ transport: transport.target }));
      expect(result).toMatchObject({ reason: "compile_unavailable", wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(pair.ledgerState.events).toEqual(["request_admitted", "response_failed:audit_unavailable"]);
      pair.barrier.dispose();
    }
    // Premature close during delivery -> response_failed + delivery unknown.
    {
      const pair = makeDeps();
      const { deps, ledgerState, auditState, barrier } = pair;
      const transport = makeTransport({ autoFinish: false });
      const pending = handleCompileCall(deps, makeInput({ transport: transport.target }));
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(transport.written).toHaveLength(1);
      transport.finishDelivery(false);
      const result = await pending;
      expect(result).toMatchObject({ outcome: "ok", deliveryStatus: "unknown" });
      expect(ledgerState.events).toEqual([
        "request_admitted",
        "response_prepared",
        "response_failed:client_closed_before_finish"
      ]);
      expect(auditState.updates.at(-1)?.patch).toMatchObject({ deliveryStatus: "unknown" });
      barrier.dispose();
    }
    // Client disconnect after prepared blocks delivery.
    {
      const gate = pauseHook();
      const pair = makeDeps();
      const { deps, ledgerState, barrier } = pair;
      const transport = makeTransport();
      const disconnect = new AbortController();
      deps.testHooks = { onAfterPrepared: gate.hook };
      const pending = handleCompileCall(
        deps,
        makeInput({ transport: transport.target, signal: disconnect.signal })
      );
      await gate.entered;
      disconnect.abort();
      gate.release();
      const result = await pending;
      expect(result).toMatchObject({ wroteSql: false });
      expect(transport.written).toHaveLength(0);
      expect(ledgerState.events).toContain("response_failed:compile_unavailable");
      barrier.dispose();
    }
  });

  it("QC-14: substantial source change requires re-confirmation (compile_stale); restoring still stale until re-signed", async () => {
    let signed = true;
    const { deps, barrier } = makeDeps();
    deps.loadSnapshot = async (ctx) => {
      if (!signed) return { ok: false, reason: "compile_stale", detail: "definition_mismatch" };
      return makeLoader()(ctx);
    };
    const firstTransport = makeTransport();
    expect((await handleCompileCall(deps, makeInput({ transport: firstTransport.target }))).outcome).toBe("ok");
    signed = false;
    invalidateCompileDisclosuresForSources([{ connectionId: "doris-main", sourceName: "daily" }], {
      reason: "semantic_publish_changed",
      kind: "semantic_publish"
    });
    const staleTransport = makeTransport();
    const stale = await handleCompileCall(
      deps,
      makeInput({ transport: staleTransport.target, operationId: "op-stale", traceId: "trace-stale" })
    );
    expect(stale).toMatchObject({ reason: "compile_stale", wroteSql: false });
    expect(staleTransport.written).toHaveLength(0);
    signed = true;
    const okTransport = makeTransport();
    const retry = await handleCompileCall(
      deps,
      makeInput({ transport: okTransport.target, operationId: "op-signed", traceId: "trace-signed" })
    );
    expect(retry.outcome).toBe("ok");
    barrier.dispose();
  });

  it("never executes business SQL: candidate compiler is the only bridge and no DB/upstream path is called", async () => {
    let calls = 0;
    const deterministic = createDeterministicCandidateCompiler();
    const compiler: CompileCandidateProvider = async (ctx) => {
      calls += 1;
      return deterministic(ctx);
    };
    const { deps, barrier } = makeDeps({ candidateCompiler: compiler });
    const transport = makeTransport();
    const result = await handleCompileCall(deps, makeInput({ transport: transport.target }));
    expect(result.outcome).toBe("ok");
    expect(calls).toBe(1);
    expect(parseToolText(transport.written[0]!).executed).toBe(false);
    barrier.dispose();
  });
});

// ─── 4. Audit & usage zero-leakage (QC-11) ───────────────────────────────────

describe("REQ-0377 T4 — audit column isolation & usage separation (QC-11)", () => {
  let projectRoot: string;
  let auditDbPath: string;
  let prevRoot: string | undefined;
  let prevContentRoot: string | undefined;
  let prevAuditDb: string | undefined;

  beforeEach(async () => {
    vi.resetModules();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "ktx-req0377-t4-"));
    await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    prevRoot = process.env.KTX_PROJECT_ROOT;
    prevContentRoot = process.env.LUCY_CONTENT_ROOT;
    prevAuditDb = process.env.LUCY_AUDIT_DB;
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;
  });

  afterEach(async () => {
    const audit = await import("../proxy/audit");
    audit.closeAuditDb();
    if (prevRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevRoot;
    if (prevContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
    else process.env.LUCY_CONTENT_ROOT = prevContentRoot;
    if (prevAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
    else process.env.LUCY_AUDIT_DB = prevAuditDb;
    await rm(projectRoot, { recursive: true, force: true });
  });

  const ALLOWED_POPULATED = new Set([
    "id",
    "ts",
    "user_id",
    "tool",
    "outcome",
    "duration_ms",
    "request_id",
    "trace_id",
    "ledger_seq",
    "operation_id",
    "ingress_event_id",
    "endpoint_id",
    "attempt_id",
    "rpc_request_id",
    "permission_snapshot_hash",
    "decision_reason",
    "execution_status",
    "delivery_status",
    "sql_missing_reason",
    "sql_sent",
    "sql_exec"
  ]);

  it("writes minimal compile rows: every non-allowed column NULL, marker-free, no sources; usage separate from ops_calls", async () => {
    const MARKER = "SYNTH_FILTER_MARKER_9f3a7c";
    const auditWriter = createProductionCompileAuditWriter();
    const usage = new CompileUsageRecorder();

    const run = async (operationId: string, args: unknown, raw: string, testHooks?: CompileTestSyncHooks) => {
      const barrier = new CompileSendBarrier({ now: () => T0 });
      const transport = makeTransport();
      const deps: CompileHandlerDeps = {
        barrier,
        governor: new CompileResourceGovernor({ now: () => T0 }),
        ledger: makeLedger().ledger,
        now: () => T0,
        authorize: () => ({ allowed: true, permissionSnapshotHash: "perm-hash-qc11" }),
        loadSnapshot: makeLoader(),
        candidateCompiler: createDeterministicCandidateCompiler(),
        audit: auditWriter,
        usage,
        ...(testHooks ? { testHooks } : {})
      };
      const result = await handleCompileCall(
        deps,
        makeInput({
          transport: transport.target,
          operationId,
          requestId: operationId,
          traceId: `trace-${operationId}`,
          args,
          rawArgumentsJson: raw,
          auditMeta: {
            ingressEventId: `ingress-${operationId}`,
            endpointId: "mcp-http",
            attemptId: `attempt-${operationId}`
          }
        })
      );
      barrier.dispose();
      return { result, transport };
    };

    const successArgs = {
      ...DEFAULT_ARGS,
      filters: [{ field: "daily.status", op: "eq", value: MARKER }]
    };
    const successRaw = JSON.stringify(successArgs);
    const success = await run("op-qc11-ok", successArgs, successRaw);
    expect(success.result.outcome).toBe("ok");
    const sql = String(parseToolText(success.transport.written[0]!).sql);
    expect(sql).toContain(MARKER);

    // Denial (invalid arguments containing the marker).
    const deniedArgs = { ...DEFAULT_ARGS, filters: [{ field: "daily.status", op: "eq", value: MARKER }], sql: "select 1" };
    const denied = await run("op-qc11-denied", deniedArgs, JSON.stringify(deniedArgs));
    expect(denied.result.outcome).toBe("denied");

    // Cancellation after prepared (disconnect).
    const gate = pauseHook();
    const cancelArgs = {
      ...DEFAULT_ARGS,
      filters: [{ field: "daily.status", op: "eq", value: MARKER }]
    };
    const cancelTransport = makeTransport();
    const cancelBarrier = new CompileSendBarrier({ now: () => T0 });
    const cancelDeps: CompileHandlerDeps = {
      barrier: cancelBarrier,
      governor: new CompileResourceGovernor({ now: () => T0 }),
      ledger: makeLedger().ledger,
      now: () => T0,
      authorize: () => ({ allowed: true }),
      loadSnapshot: makeLoader(),
      candidateCompiler: createDeterministicCandidateCompiler(),
      audit: auditWriter,
      usage
    };
    const cancelSignal = new AbortController();
    cancelDeps.testHooks = { onAfterPrepared: gate.hook };
    const cancelPending = handleCompileCall(
      cancelDeps,
      makeInput({
        transport: cancelTransport.target,
        operationId: "op-qc11-cancel",
        requestId: "op-qc11-cancel",
        traceId: "trace-op-qc11-cancel",
        args: cancelArgs,
        rawArgumentsJson: JSON.stringify(cancelArgs),
        signal: cancelSignal.signal
      })
    );
    await gate.entered;
    cancelSignal.abort();
    gate.release();
    const canceled = await cancelPending;
    expect(canceled.wroteSql).toBe(false);
    cancelBarrier.dispose();

    const db = new Database(auditDbPath, { readonly: true });
    try {
      const rows = db
        .prepare("SELECT * FROM access_log WHERE tool = 'data_query_compile' ORDER BY id")
        .all() as Array<Record<string, unknown>>;
      expect(rows.length).toBe(3);

      const byOp = new Map(rows.map((row) => [String(row.operation_id), row]));
      const okRow = byOp.get("op-qc11-ok")!;
      const deniedRow = byOp.get("op-qc11-denied")!;
      const cancelRow = byOp.get("op-qc11-cancel")!;

      for (const row of rows) {
        expect(row.tool).toBe("data_query_compile");
        expect(row.execution_status).toBe("not_executed");
        expect(row.sql_sent).toBe("no");
        expect(row.sql_exec).toBe("not_executed");
        expect(row.sql_missing_reason).toBe("tool_not_applicable");
        expect(["prepared", "sent", "acknowledged", "unknown"]).toContain(row.delivery_status);
        expect(row.trace_id).toBeTruthy();
        expect(typeof row.ledger_seq === "number" || row.ledger_seq === null).toBe(true);
        // Every non-allowed nullable column is NULL (spec sensitive/isolation contract).
        for (const [column, value] of Object.entries(row)) {
          if (ALLOWED_POPULATED.has(column)) continue;
          expect(value, `column ${column} must be NULL on compile rows`).toBeNull();
        }
        // No marker / SQL fragment appears anywhere in any column.
        for (const value of Object.values(row)) {
          if (typeof value === "string") {
            expect(value).not.toContain(MARKER);
            expect(value).not.toContain("SELECT");
            expect(value).not.toContain("amount_sum");
          }
        }
      }
      expect(okRow.outcome).toBe("ok");
      expect(okRow.decision_reason).toBe("allowed");
      expect(okRow.delivery_status).toBe("sent");
      expect(okRow.permission_snapshot_hash).toBe("perm-hash-qc11");
      expect(deniedRow.outcome).toBe("denied");
      expect(deniedRow.decision_reason).toBe("invalid_arguments");
      expect(deniedRow.delivery_status).toBe("unknown");
      expect(["error", "ok"]).toContain(cancelRow.outcome);
      expect(cancelRow.delivery_status).toBe("unknown");

      // No access_log_sources rows for compile calls.
      const sourceRows = db
        .prepare(
          `SELECT COUNT(*) AS n FROM access_log_sources WHERE access_log_id IN (${rows.map(() => "?").join(",")})`
        )
        .get(...rows.map((row) => row.id)) as { n: number };
      expect(sourceRows.n).toBe(0);

      // Compile rows never appear in the default/ops usage surfaces.
      const { recreateOpsEvidenceViews } = await import("../proxy/audit");
      await recreateOpsEvidenceViews();
      const opsCalls = db
        .prepare("SELECT COUNT(*) AS n FROM ops_calls WHERE tool = 'data_query_compile'")
        .get() as { n: number };
      expect(opsCalls.n).toBe(0);
    } finally {
      db.close();
    }

    // Dedicated compile usage counters tracked attempts/denials/cancellations.
    expect(usage.snapshot()).toMatchObject({
      attempts: 3,
      successes: 1,
      denials: 1,
      cancellations: 1
    });
    // Ordinary process-wide usage snapshot only includes the dedicated events.
    expect(getCompileUsageSnapshot().attempts).toBe(0);
  });
});

// ─── 5. Proxy integration: tools/list & tools/call (QC-01/03/10) ─────────────

const PROXY_TOKEN = "req0377-t4-proxy-compile-token";
const PROXY_QUERY_TOKEN = "req0377-t4-proxy-query-token";
const PROXY_INTERNAL_TOKEN = "req0377-t4-internal-token";

function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function tokenHash(token: string): string {
  return "sha256:" + sha256Text(token);
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

describe("REQ-0377 T4 — proxy tools/list & tools/call integration (QC-01/03/10)", () => {
  let projectRoot: string;
  let auditDbPath: string;
  let prevEnv: Record<string, string | undefined>;
  let activeBarrier: CompileSendBarrier | undefined;

  beforeEach(async () => {
    vi.resetModules();
    projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0377-t4-proxy-"));
    await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
    await mkdir(path.join(projectRoot, "semantic-layer", "warehouse", "_schema"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "ktx.yaml"),
      `connections:
  warehouse:
    driver: mysql
    engine: mysql
    wire_protocol: mysql
    database: fin
    enabled_tables:
      - fin.orders
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "webui", "config", "access.yaml"),
      `roles:
  compile_roles:
    description: compile orders only
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - orders
          row_access: all
      tools:
        - data_query_compile
  query_roles:
    description: query orders
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - orders
          row_access: all
      tools:
        - lucy_query
users:
  - id: compile_agent
    name: Compile Agent
    enabled: true
    role: compile_roles
    tokens:
      - hash: "${tokenHash(PROXY_TOKEN)}"
        label: compile-token
        created: 2026-12-31
  - id: query_agent
    name: Query Agent
    enabled: true
    role: query_roles
    tokens:
      - hash: "${tokenHash(PROXY_QUERY_TOKEN)}"
        label: query-token
        created: 2026-12-31
defaults:
  deny_tools: []
`,
      "utf8"
    );
    await writeFile(
      path.join(projectRoot, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
      `tables:
  orders:
    table: fin.orders
    columns:
      - name: region
        type: string
        nullable: false
      - name: amount
        type: number
        nullable: true
    measures:
      - name: amount_sum
        expr: sum(amount)
`,
      "utf8"
    );
    auditDbPath = path.join(projectRoot, "audit.sqlite");
    prevEnv = {
      KTX_PROJECT_ROOT: process.env.KTX_PROJECT_ROOT,
      LUCY_CONTENT_ROOT: process.env.LUCY_CONTENT_ROOT,
      LUCY_AUDIT_DB: process.env.LUCY_AUDIT_DB,
      KTX_INTERNAL_TOKEN: process.env.KTX_INTERNAL_TOKEN,
      LUCY_BUNDLED_KTX_VERSION: process.env.LUCY_BUNDLED_KTX_VERSION,
      LUCY_PROXY_UPSTREAM_HOST: process.env.LUCY_PROXY_UPSTREAM_HOST,
      LUCY_PROXY_UPSTREAM_PORT: process.env.LUCY_PROXY_UPSTREAM_PORT,
      LUCY_QUERY_GUARDRAILS: process.env.LUCY_QUERY_GUARDRAILS
    };
    process.env.KTX_PROJECT_ROOT = projectRoot;
    process.env.LUCY_CONTENT_ROOT = ".";
    process.env.LUCY_AUDIT_DB = auditDbPath;
    process.env.KTX_INTERNAL_TOKEN = PROXY_INTERNAL_TOKEN;
    process.env.LUCY_BUNDLED_KTX_VERSION = "0.16.0";
    process.env.LUCY_QUERY_GUARDRAILS = "off";
  });

  afterEach(async () => {
    activeBarrier?.dispose();
    activeBarrier = undefined;
    for (const [key, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
    await rm(projectRoot, { recursive: true, force: true });
  });

  function compileLoaderForProxy(): CompileSnapshotLoader {
    const evidence = makeEvidence({
      connectionId: "warehouse",
      catalog: "",
      schema: "fin",
      table: "orders",
      evidenceKind: "mysql_information_schema"
    });
    const connection = { id: "warehouse", engine: "mysql", database: "fin", wireProtocol: "mysql" };
    const routingResult = resolveCompileTargetRouting({
      connection: connection as never,
      instanceId: INSTANCE,
      evidence
    });
    if (!routingResult.ok) throw new Error("routing failed");
    const source: CompileSemanticSource = {
      name: "orders",
      columns: [
        { name: "region", type: "varchar(32)", visible: true },
        { name: "amount", type: "decimal(12,2)", visible: true }
      ],
      measures: [{ name: "amount_sum", aggregation: "SUM", column: "amount" }]
    };
    return async () => ({
      ok: true,
      state: {
        credentialActive: true,
        credentialExpiresAt: T0 + 60 * 60 * 1000,
        grantRevision: "compile_roles:1",
        sourceDefinitionDigest: "orders-def-1",
        semanticVersion: "pub-17",
        rowPolicyDigest: "all",
        evidenceSyncSeq: evidence.syncSeq,
        evidenceObservedAt: T0,
        roleIds: ["compile_roles"],
        compileGrantRef: "compile_roles:warehouse:orders",
        physicalTable: routingResult.physicalTable,
        dialect: routingResult.dialect,
        permissionSnapshotHash: "perm-hash-proxy"
      },
      source,
      routing: routingResult as VerifiedCompileRouting,
      evidence,
      rowPredicate: { kind: "full_row" },
      limitPolicy: DEFAULT_POLICY
    });
  }

  async function withProxy(fn: (ctx: {
    proxyPort: number;
    upstreamCalls: Array<Record<string, unknown>>;
  }) => Promise<void>): Promise<void> {
    const upstreamCalls: Array<Record<string, unknown>> = [];
    const upstream = createServer(async (req, res) => {
      const raw = await readRequestBody(req);
      const rpc = JSON.parse(raw) as Record<string, unknown>;
      if (rpc.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "up-sess-1" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: { protocolVersion: "2025-03-26", capabilities: {}, serverInfo: { name: "ktx", version: "0.16.0" } }
          })
        );
        return;
      }
      if (rpc.method === "notifications/initialized") {
        res.writeHead(202);
        res.end();
        return;
      }
      if (rpc.method === "tools/list") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { tools: [] } }));
        return;
      }
      upstreamCalls.push(rpc);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: rpc.id,
          result: { isError: false, content: [{ type: "text", text: JSON.stringify({ rows: [[1]] }) }] }
        })
      );
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    const upstreamPort = (upstream.address() as AddressInfo).port;
    process.env.LUCY_PROXY_UPSTREAM_HOST = "127.0.0.1";
    process.env.LUCY_PROXY_UPSTREAM_PORT = String(upstreamPort);

    activeBarrier = new CompileSendBarrier({ now: () => T0 });
    const { buildProxy } = await import("../proxy/mcp-proxy");
    const { server } = buildProxy({
      compile: {
        barrier: activeBarrier,
        loader: compileLoaderForProxy(),
        candidateCompiler: createDeterministicCandidateCompiler(),
        now: () => T0
      }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const proxyPort = (server.address() as AddressInfo).port;
    try {
      await fn({ proxyPort, upstreamCalls });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      await new Promise<void>((resolve, reject) => upstream.close((err) => (err ? reject(err) : resolve())));
    }
  }

  async function postMcp(
    port: number,
    token: string,
    body: string | Record<string, unknown>,
    headers: Record<string, string> = {}
  ): Promise<{ status: number; text: string; json: Record<string, unknown> }> {
    const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...headers
      },
      body: typeof body === "string" ? body : JSON.stringify(body)
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = {};
    }
    return { status: res.status, text, json };
  }

  it("QC-01/03: compile identity lists data_query_compile only in canonical mode with dynamic limit.maximum; legacy strips it; query identity never sees it", async () => {
    await withProxy(async ({ proxyPort }) => {
      const canonical = await postMcp(
        proxyPort,
        PROXY_TOKEN,
        { jsonrpc: "2.0", id: "list-1", method: "tools/list" },
        { "x-mcp-tool-profile": "canonical" }
      );
      expect(canonical.status).toBe(200);
      const tools = ((canonical.json.result as { tools?: Array<Record<string, unknown>> })?.tools ?? []);
      const compileTool = tools.find((tool) => tool.name === "data_query_compile");
      expect(compileTool).toBeTruthy();
      const schema = compileTool!.inputSchema as { properties: { limit: { maximum: number } } };
      expect(schema.properties.limit.maximum).toBe(DEFAULT_POLICY.maxLimit);

      const legacy = await postMcp(
        proxyPort,
        PROXY_TOKEN,
        { jsonrpc: "2.0", id: "list-2", method: "tools/list" },
        { "x-mcp-tool-profile": "legacy" }
      );
      const legacyTools = ((legacy.json.result as { tools?: Array<Record<string, unknown>> })?.tools ?? []);
      expect(legacyTools.some((tool) => tool.name === "data_query_compile")).toBe(false);

      const queryCanonical = await postMcp(
        proxyPort,
        PROXY_QUERY_TOKEN,
        { jsonrpc: "2.0", id: "list-3", method: "tools/list" },
        { "x-mcp-tool-profile": "canonical" }
      );
      const queryTools = ((queryCanonical.json.result as { tools?: Array<Record<string, unknown>> })?.tools ?? []);
      expect(queryTools.some((tool) => tool.name === "data_query_compile")).toBe(false);
    });
  });

  it("QC-01/10: real MCP tools/call compile succeeds with zero upstream calls; legacy direct call rejected; ordinary query path unaffected", async () => {
    await withProxy(async ({ proxyPort, upstreamCalls }) => {
      const body = {
        jsonrpc: "2.0",
        id: "qc-1",
        method: "tools/call",
        params: {
          name: "data_query_compile",
          arguments: {
            connection_id: "warehouse",
            measures: ["orders.amount_sum"],
            limit: 10
          }
        }
      };
      const canonical = await postMcp(proxyPort, PROXY_TOKEN, body, {
        "x-mcp-tool-profile": "canonical"
      });
      expect(canonical.status).toBe(200);
      expect(upstreamCalls).toHaveLength(0);
      const result = canonical.json.result as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(result.isError).not.toBe(true);
      const payload = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
      expect(Object.keys(payload).sort()).toEqual(
        ["dialect", "executed", "semantic_version", "sql", "trace_id"].sort()
      );
      expect(payload).toMatchObject({
        executed: false,
        dialect: "mysql",
        semantic_version: "pub-17"
      });
      expect(String(payload.sql)).toContain("LIMIT 10");
      expect(result.content[0]!.text).not.toMatch(/rows|secret|cursor/);

      // Legacy profile direct call is rejected without forwarding.
      const legacy = await postMcp(proxyPort, PROXY_TOKEN, body, {
        "x-mcp-tool-profile": "legacy"
      });
      expect(upstreamCalls).toHaveLength(0);
      const legacyResult = legacy.json.result as { isError?: boolean; content: Array<{ text: string }> };
      expect(legacyResult.isError).toBe(true);
      expect(JSON.parse(legacyResult.content[0]!.text)).toMatchObject({ reason: "tool_forbidden" });

      // Raw duplicate `name` keys are rejected at the protocol layer, never forwarded.
      const duplicateRaw =
        '{"jsonrpc":"2.0","id":"dup-1","method":"tools/call","params":{"name":"data_query_run","name":"data_query_compile","arguments":{"connection_id":"warehouse","measures":["orders.amount_sum"]}}}';
      const duplicate = await postMcp(proxyPort, PROXY_TOKEN, duplicateRaw, {
        "x-mcp-tool-profile": "canonical"
      });
      expect(duplicate.status).toBe(400);
      expect((duplicate.json.error as { code: number }).code).toBe(-32602);
      expect(upstreamCalls).toHaveLength(0);

      // Ordinary query identity still works through the unchanged query path.
      const query = await postMcp(
        proxyPort,
        PROXY_QUERY_TOKEN,
        {
          jsonrpc: "2.0",
          id: "q-1",
          method: "tools/call",
          params: {
            name: "lucy_query",
            arguments: {
              connectionId: "warehouse",
              sourceName: "orders",
              measures: ["orders.amount_sum"],
              filters: [{ field: "region", op: "eq", value: "East" }]
            }
          }
        },
        { "x-mcp-tool-profile": "legacy" }
      );
      expect(query.status).toBe(200);
      expect(upstreamCalls.length, query.text).toBeGreaterThanOrEqual(1);
    });
  });
});
