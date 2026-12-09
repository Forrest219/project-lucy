/**
 * REQ-0228 切片 B — `lucy_ops_diagnose`：登记与接线、逐工具授权、入参（L2）、B.2 只读读口
 * `readCausalDiagnosticsV2`、SC-08 全分项、ODC 信封、只读无副作用（SC-04）、脱敏（SC-05）。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getOpsToolSpec } from "../control-plane";
import { invokeOpsTool, opsToolDescriptors } from "../ops-tools";
import { runProbe } from "../probes/odc";
import {
  DIAGNOSE_MAX_ENTRIES,
  DIAGNOSE_MAX_WINDOW_MS,
  diagnoseDefs,
  parseDiagnoseArguments,
  type DiagnoseDeps
} from "../probes/diagnose";
import { ROLE_TEMPLATES } from "../../admin/role-templates";
import {
  readCausalDiagnostics,
  readCausalDiagnosticsV2,
  type CausalDiagnosticEntry,
  type CausalReadV2Result
} from "../../runtime/causal-diagnostics";

const DIAGNOSE = "lucy_ops_diagnose";
const HOUR = 60 * 60 * 1000;

const ACCESS_YAML = `roles:
  diag_reader:
    allow:
      ops:
        - tools: [lucy_ops_diagnose]
          asset_kinds: [governance]
          instance_scope: read_only
  gov_other:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status, lucy_ops_connection_status]
          asset_kinds: [governance]
          instance_scope: read_only
  diag_wrong_domain:
    allow:
      ops:
        - tools: [lucy_ops_diagnose]
          asset_kinds: [publish]
          instance_scope: read_only
users:
  - { id: diag_agent, name: Diag, enabled: true, roles: [diag_reader], tokens: [] }
  - { id: gov_agent, name: Gov, enabled: true, roles: [gov_other], tokens: [] }
  - { id: wrong_agent, name: Wrong, enabled: true, roles: [diag_wrong_domain], tokens: [] }
defaults:
  deny_tools: []
`;

type Err = { ok: false; error: { code: string; detail?: Record<string, unknown> } };
type Ok = { ok: true; data: Record<string, any> };

let projectRoot: string;
let previousRoot: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ops-b-"));
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), "connections: {}\n", "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  vi.resetModules();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

function ringPath(): string {
  return path.join(projectRoot, ".ktx-ui", "causal-diagnostics.jsonl");
}

function entry(tsMs: number, extra: Partial<CausalDiagnosticEntry> = {}): CausalDiagnosticEntry {
  return {
    ts: new Date(tsMs).toISOString(),
    tsMs,
    processRunId: "run-secret-1",
    kind: "ktx_reload",
    faultDomain: "upstream",
    ...extra
  };
}

async function writeRing(lines: Array<CausalDiagnosticEntry | string>): Promise<void> {
  await mkdir(path.dirname(ringPath()), { recursive: true });
  const text = lines.map((line) => (typeof line === "string" ? line : JSON.stringify(line))).join("\n");
  await writeFile(ringPath(), `${text}\n`, "utf8");
}

async function call(userId: string, args: Record<string, unknown>) {
  return invokeOpsTool({ toolName: DIAGNOSE, args, userId, projectRoot });
}

function windowArgs(sinceMs: number, untilMs: number) {
  return { time_window: { since: new Date(sinceMs).toISOString(), until: new Date(untilMs).toISOString() } };
}

async function snapshotTree(root: string): Promise<string> {
  const lines: string[] = [];
  async function walk(dir: string) {
    for (const item of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, item.name);
      if (item.isDirectory()) {
        lines.push(`D ${path.relative(root, abs)}`);
        await walk(abs);
      } else {
        const bytes = await readFile(abs);
        lines.push(`F ${path.relative(root, abs)} ${(await stat(abs)).size} ${createHash("sha256").update(bytes).digest("hex")}`);
      }
    }
  }
  await walk(root);
  return lines.join("\n");
}

function fakeDeps(result: CausalReadV2Result | (() => Promise<CausalReadV2Result>), seen: unknown[] = []): DiagnoseDeps {
  return {
    now: () => new Date("2026-12-09T12:00:00.000Z"),
    readRecords: async (query) => {
      seen.push(query);
      return typeof result === "function" ? result() : result;
    }
  };
}

async function runFake(deps: DiagnoseDeps, params = { requestId: "req-a" }, itemTimeoutMs?: number) {
  return runProbe({ tool: DIAGNOSE, defs: diagnoseDefs(deps, params), itemTimeoutMs });
}

describe("B.1 registration and wiring", () => {
  it("registers lucy_ops_diagnose as an instance-level read-only governance probe", () => {
    const spec = getOpsToolSpec(DIAGNOSE)!;
    expect(spec).toBeTruthy();
    expect(spec.write).toBe(false);
    expect(spec.connectionScoped).toBe(false);
    expect(spec.ownerOnly).toBe(false);
    expect(spec.managedAssetKinds).toEqual(["governance"]);
    expect(spec.probe).toBe(true);
  });

  it("descriptor carries request_id／time_window (closed schema, no items, no connection_id)", () => {
    const descriptor = opsToolDescriptors().find((item) => item.name === DIAGNOSE)!;
    expect(descriptor).toBeTruthy();
    const schema = descriptor.inputSchema as { additionalProperties?: boolean; properties?: Record<string, unknown> };
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(["request_id", "time_window"]);
  });

  it("existing probes keep the items contract", () => {
    for (const name of ["lucy_ops_runtime_status", "lucy_ops_wiki_inventory"]) {
      const descriptor = opsToolDescriptors().find((item) => item.name === name)!;
      expect(Object.keys((descriptor.inputSchema as { properties: Record<string, unknown> }).properties)).toEqual(["items"]);
    }
  });

  it("is not part of the lucy_ops_probe_reader template (per-tool grant)", () => {
    const tools = (ROLE_TEMPLATES.lucy_ops_probe_reader?.allow?.ops ?? []).flatMap((grant) => grant.tools);
    expect(tools).not.toContain(DIAGNOSE);
  });
});

describe("B.1 authorization (SC-03／SC-08 negative)", () => {
  it("identity holding only other governance probes is denied with structured ops_not_granted", async () => {
    const out = (await call("gov_agent", { request_id: "req-a" })) as Err;
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe("ops_not_granted");
    expect(out.error.detail).toMatchObject({ tool: DIAGNOSE });
  });

  it("tool granted but domain not covered → ops_grant_unmatched", async () => {
    const out = (await call("wrong_agent", { request_id: "req-a" })) as Err;
    expect(out.error.code).toBe("ops_grant_unmatched");
    expect(out.error.detail).toMatchObject({ tool: DIAGNOSE });
  });
});

describe("B.1 arguments (L2 invalid_arguments)", () => {
  const now = Date.now();
  const bad: Array<[string, Record<string, unknown>]> = [
    ["neither given", {}],
    ["items not accepted", { items: ["causal_records"] }],
    ["unknown key", { request_id: "req-a", connection_id: "c1" }],
    ["empty request_id", { request_id: "  " }],
    ["non-string request_id", { request_id: 12 }],
    ["window without until", { time_window: { since: new Date(now - HOUR).toISOString() } }],
    ["window without since", { time_window: { until: new Date(now).toISOString() } }],
    ["window not an object", { time_window: "last 1h" }],
    ["window unparsable", { time_window: { since: "yesterday", until: "now" } }],
    ["window inverted", windowArgs(now, now - HOUR)],
    ["window over cap", windowArgs(now - DIAGNOSE_MAX_WINDOW_MS - 1, now)],
    ["window extra key", { time_window: { since: new Date(now - HOUR).toISOString(), until: new Date(now).toISOString(), tz: "x" } }]
  ];
  for (const [label, args] of bad) {
    it(`rejects: ${label}`, async () => {
      expect(parseDiagnoseArguments(args).ok).toBe(false);
      const out = (await call("diag_agent", args)) as Err;
      expect(out.ok).toBe(false);
      expect(out.error.code).toBe("invalid_arguments");
      expect(out.error.detail).toMatchObject({ tool: DIAGNOSE });
    });
  }

  it("accepts request_id only, window only, and both", () => {
    expect(parseDiagnoseArguments({ request_id: "req-a" })).toEqual({ ok: true, params: { requestId: "req-a" } });
    const window = parseDiagnoseArguments(windowArgs(now - HOUR, now));
    expect(window).toEqual({ ok: true, params: { sinceMs: now - HOUR, untilMs: now } });
    const both = parseDiagnoseArguments({ request_id: "req-a", ...windowArgs(now - HOUR, now) });
    expect(both).toEqual({ ok: true, params: { requestId: "req-a", sinceMs: now - HOUR, untilMs: now } });
  });
});

describe("B.2 readCausalDiagnosticsV2 (independent read port)", () => {
  it("ENOENT → store_missing; directory in place of file → read_failed; creates nothing", async () => {
    const before = await snapshotTree(projectRoot);
    expect(await readCausalDiagnosticsV2({ projectRoot, limit: 10 })).toEqual({ status: "store_missing" });
    expect(await snapshotTree(projectRoot)).toBe(before);
    await mkdir(ringPath(), { recursive: true });
    expect(await readCausalDiagnosticsV2({ projectRoot, limit: 10 })).toEqual({ status: "read_failed" });
  });

  it("filters by explicit request_id, since and inclusive until; counts bad rows; newest first", async () => {
    const t = Date.now() - HOUR;
    await writeRing([
      entry(t, { requestId: "req-a" }),
      "{not json",
      JSON.stringify({ tsMs: "x", kind: "ktx_reload" }),
      entry(t + 1000, { requestId: "req-b" }),
      entry(t + 2000, { requestId: "req-a" }),
      entry(t + 3000, { requestId: "req-a" })
    ]);
    const res = await readCausalDiagnosticsV2({ projectRoot, requestId: "req-a", sinceMs: t, untilMs: t + 2000, limit: 10 });
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    expect(res.entries.map((item) => item.tsMs)).toEqual([t + 2000, t]);
    expect(res.rowsSkipped).toBe(2);
    expect(res.truncated).toBe(false);
    expect(res.evictionBoundaryMs).toBeUndefined();
  });

  it("limit hit → truncated:true, keeps the newest", async () => {
    const t = Date.now() - HOUR;
    await writeRing([0, 1, 2, 3].map((i) => entry(t + i * 1000, { requestId: "req-a" })));
    const res = await readCausalDiagnosticsV2({ projectRoot, requestId: "req-a", limit: 2 });
    expect(res.status === "ok" && res.truncated).toBe(true);
    expect(res.status === "ok" && res.entries.map((item) => item.tsMs)).toEqual([t + 3000, t + 2000]);
  });

  it("existing readCausalDiagnostics is unchanged (ENOENT still an empty result)", async () => {
    const res = await readCausalDiagnostics({ projectRoot });
    expect(res.entries).toEqual([]);
    expect(res.totalMatched).toBe(0);
  });
});

describe("SC-08 diagnose via invokeOpsTool (real ring)", () => {
  it("ENOENT → unready:store_missing, as_of null, coverage unknown; project tree byte-identical", async () => {
    const before = await snapshotTree(projectRoot);
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    expect(out.ok).toBe(true);
    const item = out.data.items.causal_records;
    expect(item).toMatchObject({ read_state: "unready", reason: ["store_missing"], as_of: null, coverage_status: "unknown" });
    expect(item.data).toBeUndefined();
    expect(out.data.returned).toEqual([]);
    expect(out.data.summary).toEqual({ unready: 1, attention: 0, forbidden: 0, coverage_unknown: 1 });
    expect(await snapshotTree(projectRoot)).toBe(before);
  });

  it("other read failure → unready:read_failed", async () => {
    await mkdir(ringPath(), { recursive: true });
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    expect(out.data.items.causal_records).toMatchObject({ read_state: "unready", reason: ["read_failed"] });
  });

  it("request_id only never returns another request (another request inside the same time span)", async () => {
    const t = Date.now() - HOUR;
    await writeRing([entry(t, { requestId: "req-a" }), entry(t + 10, { requestId: "req-b" }), entry(t + 20, { requestId: "req-a" })]);
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    const item = out.data.items.causal_records;
    expect(item.read_state).toBe("ok");
    expect(item.finding).toBe("attention");
    expect(item.stale).toBe(false);
    expect(item.data.entries.map((row: { requestId: string }) => row.requestId)).toEqual(["req-a", "req-a"]);
    expect(JSON.stringify(out)).not.toContain("req-b");
  });

  it("request_id and window together → intersection, time-descending", async () => {
    const t = Date.now() - 3 * HOUR;
    await writeRing([
      entry(t, { requestId: "req-a" }),
      entry(t + HOUR, { requestId: "req-a" }),
      entry(t + HOUR + 5, { requestId: "req-b" }),
      entry(t + HOUR + 10, { requestId: "req-a" })
    ]);
    const out = (await call("diag_agent", { request_id: "req-a", ...windowArgs(t + HOUR - 1, t + 2 * HOUR) })) as Ok;
    const rows = out.data.items.causal_records.data.entries as Array<{ ts: string }>;
    expect(rows.map((row) => row.ts)).toEqual([new Date(t + HOUR + 10).toISOString(), new Date(t + HOUR).toISOString()]);
  });

  it("window with no records → ok＋no_entries_observed＋unknown＋no_write_watermark; never not_found", async () => {
    const now = Date.now();
    await writeRing([entry(now - 5 * HOUR, { requestId: "req-a" })]);
    const out = (await call("diag_agent", windowArgs(now - HOUR, now))) as Ok;
    const item = out.data.items.causal_records;
    expect(item).toMatchObject({
      read_state: "ok",
      finding: "normal",
      stale: false,
      coverage_status: "unknown",
      reason: ["no_write_watermark"]
    });
    expect(item.data).toEqual({ result: "no_entries_observed", truncated: false });
    expect(out.data.returned).toEqual(["causal_records"]);
    expect(JSON.stringify(out)).not.toContain("not_found");
  });

  it("request_id present but no matching rows (file exists) → ok＋no_entries_observed＋unknown; never not_found", async () => {
    const now = Date.now();
    await writeRing([entry(now - 60_000, { requestId: "req-b" }), entry(now - 30_000, { requestId: "req-b" })]);
    const out = (await call("diag_agent", { request_id: "req-not-exist" })) as Ok;
    const item = out.data.items.causal_records;
    expect(item).toMatchObject({
      read_state: "ok",
      finding: "normal",
      coverage_status: "unknown",
      reason: ["no_write_watermark"]
    });
    expect(item.data).toEqual({ result: "no_entries_observed", truncated: false });
    expect(JSON.stringify(out)).not.toContain("not_found");
    expect(JSON.stringify(out)).not.toContain("req-b");
  });

  it("readCausalDiagnosticsV2：非有限 limit 回落默认上限，不返回空 slice", async () => {
    const now = Date.now();
    await writeRing([entry(now, { requestId: "req-a" }), entry(now + 1, { requestId: "req-a" })]);
    const res = await readCausalDiagnosticsV2({ projectRoot, requestId: "req-a", limit: Number.NaN });
    expect(res.status).toBe("ok");
    if (res.status !== "ok") return;
    expect(res.entries).toHaveLength(2);
  });

  it("all rows corrupt → ok＋no_entries_observed＋partial with rows_skipped first", async () => {
    await writeRing(["{bad", "also bad", JSON.stringify({ kind: "ktx_reload" })]);
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    const item = out.data.items.causal_records;
    expect(item).toMatchObject({
      read_state: "ok",
      coverage_status: "partial",
      reason: ["rows_skipped", "no_write_watermark"]
    });
    expect(item.data.result).toBe("no_entries_observed");
  });

  it("beyond retention and empty → ok＋no_entries_observed＋unknown", async () => {
    const now = Date.now();
    await writeRing([entry(now - 30 * HOUR, { requestId: "req-a" })]);
    const out = (await call("diag_agent", { request_id: "req-a", ...windowArgs(now - 31 * HOUR, now - 29 * HOUR) })) as Ok;
    const item = out.data.items.causal_records;
    expect(item).toMatchObject({ read_state: "ok", coverage_status: "unknown", reason: ["no_write_watermark"] });
    expect(item.data.result).toBe("no_entries_observed");
  });

  it("earliest match truncated → truncated:true, earliest_at only for the returned sample", async () => {
    const t = Date.now() - 2 * HOUR;
    const total = DIAGNOSE_MAX_ENTRIES + 5;
    await writeRing(Array.from({ length: total }, (_, i) => entry(t + i * 1000, { requestId: "req-a" })));
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    const data = out.data.items.causal_records.data;
    expect(data.truncated).toBe(true);
    expect(data.entries).toHaveLength(DIAGNOSE_MAX_ENTRIES);
    expect(data.earliest_scope).toBe("returned_sample");
    expect(data.earliest_at).toBe(new Date(t + 5 * 1000).toISOString());
    expect(out.data.limits).toMatchObject({ max_entries: DIAGNOSE_MAX_ENTRIES, max_window_ms: DIAGNOSE_MAX_WINDOW_MS });
  });

  it("capacity eviction and never-written are both unknown without an eviction boundary", async () => {
    const now = Date.now();
    await writeRing([entry(now - 10 * 60 * 1000, { requestId: "req-a" })]);
    const evicted = (await call("diag_agent", windowArgs(now - 3 * HOUR, now - 2 * HOUR))) as Ok;
    await writeFile(ringPath(), "", "utf8");
    const never = (await call("diag_agent", windowArgs(now - 3 * HOUR, now - 2 * HOUR))) as Ok;
    for (const out of [evicted, never]) {
      expect(out.data.items.causal_records).toMatchObject({
        read_state: "ok",
        coverage_status: "unknown",
        reason: ["no_write_watermark"],
        data: { result: "no_entries_observed" }
      });
    }
  });

  it("SC-05 whitelist: only kind／faultDomain／ts／requestId; no path, evidence, timings, ids, stacks", async () => {
    const t = Date.now() - HOUR;
    await writeRing([
      entry(t, {
        requestId: "req-a",
        operationId: "op-secret",
        reloadId: "reload-secret",
        roleId: "role-secret",
        origin: "origin-secret",
        outcome: "outcome-secret",
        timingsMs: { totalMs: 123.4 },
        evidence: { file: "/etc/lucy/ktx.yaml", stack: "Error: at x.ts:1", note: "SELECT * FROM t" }
      })
    ]);
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    const rows = out.data.items.causal_records.data.entries as Array<Record<string, unknown>>;
    expect(Object.keys(rows[0]!).sort()).toEqual(["faultDomain", "kind", "requestId", "ts"]);
    const text = JSON.stringify(out);
    for (const needle of [
      "secret", "evidence", "timings", "operationId", "roleId", "origin", "outcome", "processRunId",
      "/etc/lucy", "ktx.yaml", "Error:", "SELECT", projectRoot
    ]) {
      expect(text, needle).not.toContain(needle);
    }
  });

  it("SC-04 read path is side-effect free with an existing ring (tree byte-identical)", async () => {
    await writeRing([entry(Date.now() - HOUR, { requestId: "req-a" })]);
    const before = await snapshotTree(projectRoot);
    await call("diag_agent", { request_id: "req-a" });
    await call("diag_agent", windowArgs(Date.now() - HOUR * 2, Date.now()));
    expect(await snapshotTree(projectRoot)).toBe(before);
  });

  it("SC-01 envelope: single requested item, no top-level ok／worst_state, summary from items", async () => {
    await writeRing([entry(Date.now() - HOUR, { requestId: "req-a" })]);
    const out = (await call("diag_agent", { request_id: "req-a" })) as Ok;
    expect(out.data.tool).toBe(DIAGNOSE);
    expect(out.data.requested).toEqual(["causal_records"]);
    expect(Object.keys(out.data.items)).toEqual(["causal_records"]);
    expect(out.data.returned).toEqual(["causal_records"]);
    expect("ok" in out.data).toBe(false);
    expect("worst_state" in out.data).toBe(false);
    expect(out.data.summary).toEqual({ unready: 0, attention: 1, forbidden: 0, coverage_unknown: 1 });
    expect(out.data.items.causal_records.source_kind).toBe("live");
  });
});

describe("SC-08 diagnose with injected read port", () => {
  it("passes request_id explicitly into the read port (with the bounded window)", async () => {
    const seen: unknown[] = [];
    await runFake(fakeDeps({ status: "ok", entries: [], rowsSkipped: 0, truncated: false }, seen), {
      requestId: "req-a",
      sinceMs: 1,
      untilMs: 2
    } as never);
    expect(seen).toEqual([{ requestId: "req-a", sinceMs: 1, untilMs: 2, limit: DIAGNOSE_MAX_ENTRIES }]);
  });

  it("read port timeout → unready:item_timeout", async () => {
    const env = await runFake(fakeDeps(() => new Promise<never>(() => undefined)), { requestId: "req-a" }, 20);
    expect(env.items.causal_records).toMatchObject({ read_state: "unready", reason: ["item_timeout"], coverage_status: "unknown" });
  });

  it("read port throws → unready:read_failed without leaking the message", async () => {
    const env = await runFake(fakeDeps(async () => {
      throw new Error("EACCES /secret/path");
    }));
    expect(env.items.causal_records).toMatchObject({ read_state: "unready", reason: ["read_failed"] });
    expect(JSON.stringify(env)).not.toContain("/secret/path");
  });

  it("eviction boundary present → retention_limited (partial); coexists with rows_skipped in priority order", async () => {
    const only = await runFake(fakeDeps({ status: "ok", entries: [], rowsSkipped: 0, truncated: false, evictionBoundaryMs: 1 }));
    expect(only.items.causal_records).toMatchObject({
      coverage_status: "partial",
      reason: ["retention_limited", "no_write_watermark"],
      data: { result: "no_entries_observed" }
    });
    const both = await runFake(fakeDeps({ status: "ok", entries: [], rowsSkipped: 3, truncated: false, evictionBoundaryMs: 1 }));
    expect(both.items.causal_records).toMatchObject({
      coverage_status: "partial",
      reason: ["rows_skipped", "retention_limited", "no_write_watermark"]
    });
  });
});
