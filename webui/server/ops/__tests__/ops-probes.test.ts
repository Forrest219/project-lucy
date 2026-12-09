/**
 * REQ-0228 A1.0／A1.1／A1.3／A1.6 — `lucy_ops_runtime_status`、`lucy_ops_publish_status`：
 * 三处接线、逐工具授权、结构化拒绝、只读无副作用、发布权威负控（SC-01／03／04／05／07）。
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONTROL_PLANE_TOOLS, getOpsToolSpec } from "../control-plane";
import { invokeOpsTool, opsToolDescriptors } from "../ops-tools";
import { publishStatusDefs, type PublishStatusDeps } from "../probes/publish-status";
import { runtimeStatusDefs, type RuntimeStatusDeps } from "../probes/runtime-status";
import { runProbe } from "../probes/odc";
import type { PublishContentScan, PublishPendingSnapshot } from "../../publish-workbench-state";

const RUNTIME = "lucy_ops_runtime_status";
const PUBLISH = "lucy_ops_publish_status";

const ACCESS_YAML = `roles:
  lucy_ops_probe_reader:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status]
          asset_kinds: [governance]
          instance_scope: read_only
        - tools: [lucy_ops_publish_status]
          asset_kinds: [publish]
          instance_scope: read_only
  gov_only:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status, lucy_ops_publish_status]
          asset_kinds: [governance]
          instance_scope: read_only
  wiki_only:
    allow:
      ops:
        - tools: [lucy_ops_runtime_status, lucy_ops_publish_status]
          asset_kinds: [wiki]
          instance_scope: read_only
users:
  - { id: probe_agent, name: Probe, enabled: true, roles: [lucy_ops_probe_reader], tokens: [] }
  - { id: gov_agent, name: Gov, enabled: true, roles: [gov_only], tokens: [] }
  - { id: wiki_agent, name: Wiki, enabled: true, roles: [wiki_only], tokens: [] }
  - { id: bare_agent, name: Bare, enabled: true, roles: [], tokens: [] }
defaults:
  deny_tools: []
`;
const KTX_YAML = `paths:
  content_root: config
connections: {}
`;

let projectRoot: string;
let previousRoot: string | undefined;

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  projectRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-ops-probes-"));
  await mkdir(path.join(projectRoot, "config", "semantic-layer"), { recursive: true });
  await mkdir(path.join(projectRoot, "config", "wiki", "global"), { recursive: true });
  await mkdir(path.join(projectRoot, "webui", "config"), { recursive: true });
  await writeFile(path.join(projectRoot, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(projectRoot, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  process.env.KTX_PROJECT_ROOT = projectRoot;
  vi.resetModules();
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  await rm(projectRoot, { recursive: true, force: true });
});

async function call(userId: string, toolName: string, args: Record<string, unknown> = {}) {
  return invokeOpsTool({ toolName, args, userId, projectRoot });
}

type Err = { ok: false; error: { code: string; detail?: Record<string, unknown> } };
type Ok = { ok: true; data: Record<string, any> };

describe("A1.0 three wires", () => {
  it("registers both tools as read-only, instance-level, probe tools in the right domain", () => {
    for (const [name, kind] of [[RUNTIME, "governance"], [PUBLISH, "publish"]] as const) {
      const spec = getOpsToolSpec(name)!;
      expect(spec).toBeTruthy();
      expect(spec.write).toBe(false);
      expect(spec.connectionScoped).toBe(false);
      expect(spec.ownerOnly).toBe(false);
      expect(spec.managedAssetKinds).toEqual([kind]);
      expect(spec.probe).toBe(true);
    }
    // A2 追加四个探针；此处只固定 A1 两个仍在登记集内且均为探针。
    const probeNames = CONTROL_PLANE_TOOLS.filter((tool) => tool.probe).map((tool) => tool.name);
    expect(probeNames).toEqual(expect.arrayContaining([PUBLISH, RUNTIME]));
  });

  it("publishes descriptors for tools/list with a closed input schema (no on_demand)", () => {
    for (const name of [RUNTIME, PUBLISH]) {
      const descriptor = opsToolDescriptors().find((entry) => entry.name === name)!;
      expect(descriptor).toBeTruthy();
      const schema = descriptor.inputSchema as { additionalProperties?: boolean; properties?: Record<string, unknown> };
      expect(schema.additionalProperties).toBe(false);
      expect(Object.keys(schema.properties ?? {})).toEqual(["items"]);
    }
  });

  it("is routed to its own handler (not the concept handler) and succeeds with a matching grant", async () => {
    const runtime = (await call("probe_agent", RUNTIME)) as Ok;
    expect(runtime.ok).toBe(true);
    expect(runtime.data.tool).toBe(RUNTIME);
    expect(runtime.data.requested).toEqual(["readiness", "version", "image_digest", "execution_layer", "audit_coverage"]);
    const publish = (await call("probe_agent", PUBLISH)) as Ok;
    expect(publish.ok).toBe(true);
    expect(publish.data.tool).toBe(PUBLISH);
    expect(publish.data.requested).toEqual(["publish_authority", "pending_sync", "catalog_reload", "reindex"]);
  });

  it("no grant → structured ops_not_granted with the tool name", async () => {
    const out = (await call("bare_agent", RUNTIME)) as Err;
    expect(out.ok).toBe(false);
    expect(out.error.code).toBe("ops_not_granted");
    expect(out.error.detail).toMatchObject({ tool: RUNTIME });
  });

  it("tool listed but domain not covered (kind_not_covered / wrong domain) → ops_grant_unmatched", async () => {
    const wrongPublish = (await call("gov_agent", PUBLISH)) as Err;
    expect(wrongPublish.error.code).toBe("ops_grant_unmatched");
    expect(wrongPublish.error.detail).toMatchObject({ tool: PUBLISH, reasons: ["kind_not_covered"] });
    const wiki = (await call("wiki_agent", RUNTIME)) as Err;
    expect(wiki.error.code).toBe("ops_grant_unmatched");
    // 同身份已授权的工具不受影响
    expect(((await call("gov_agent", RUNTIME)) as Ok).ok).toBe(true);
  });

  it("invalid arguments (unknown key, on_demand, unknown item) → invalid_arguments after authorization", async () => {
    for (const args of [{ on_demand: true }, { items: ["nope"] }, { items: [] }, { x: 1 }]) {
      const out = (await call("probe_agent", RUNTIME, args)) as Err;
      expect(out.ok).toBe(false);
      expect(out.error.code).toBe("invalid_arguments");
    }
    // 未授权者传非法参数仍先得到授权拒绝
    expect(((await call("bare_agent", RUNTIME, { on_demand: true })) as Err).error.code).toBe("ops_not_granted");
  });

  it("items selects a subset; requested follows the selection", async () => {
    const out = (await call("probe_agent", RUNTIME, { items: ["version"] })) as Ok;
    expect(out.data.requested).toEqual(["version"]);
    expect(Object.keys(out.data.items)).toEqual(["version"]);
  });
});

async function snapshotTree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(dir: string): Promise<void> {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out[path.relative(root, full) + "/"] = "dir";
        await walk(full);
      } else {
        out[path.relative(root, full)] = createHash("sha256").update(await readFile(full)).digest("hex");
      }
    }
  }
  await walk(root);
  return out;
}

describe("A1.1／A1.6 read-only, redaction", () => {
  it("leaves the project tree byte-identical (no files, no dirs, ktx.yaml unchanged)", async () => {
    const before = await snapshotTree(projectRoot);
    const mtimeBefore = (await stat(path.join(projectRoot, "ktx.yaml"))).mtimeMs;
    await call("probe_agent", RUNTIME);
    await call("probe_agent", PUBLISH);
    expect(await snapshotTree(projectRoot)).toEqual(before);
    expect((await stat(path.join(projectRoot, "ktx.yaml"))).mtimeMs).toBe(mtimeBefore);
  });

  it("responses contain no filesystem path, ktx.yaml digest, or secret-looking text", async () => {
    const ktxDigest = createHash("sha256").update(KTX_YAML).digest("hex");
    const text =
      JSON.stringify(await call("probe_agent", RUNTIME)) + JSON.stringify(await call("probe_agent", PUBLISH));
    expect(text).not.toContain(projectRoot);
    expect(text).not.toContain(os.tmpdir());
    expect(text).not.toContain(ktxDigest);
    expect(text).not.toMatch(/token|secret|password/i);
  });

  it("not-yet-sourced items are honest unready with as_of null (image digest, reindex, audit coverage)", async () => {
    const runtime = (await call("probe_agent", RUNTIME)) as Ok;
    expect(runtime.data.items.image_digest).toMatchObject({ read_state: "unready", as_of: null, reason: ["source_not_defined"] });
    expect(runtime.data.items.audit_coverage).toMatchObject({ read_state: "unready", as_of: null, coverage_status: "unknown" });
    const publish = (await call("probe_agent", PUBLISH)) as Ok;
    expect(publish.data.items.reindex).toMatchObject({ read_state: "unready", as_of: null, reason: ["record_type_not_specified"] });
  });
});

const NOW = () => new Date("2026-12-09T08:00:00.000Z");

function publishDeps(over: Partial<PublishStatusDeps> = {}): PublishStatusDeps {
  return {
    projectRoot,
    now: NOW,
    readAuthority: async () => ({ state: "unavailable", reason: "baseline_missing" }) as never,
    scanContent: async () => ({ files: [], excluded: [], problems: [], truncated: false }) as PublishContentScan,
    readPendingSnapshot: async () =>
      ({ pendingDigest: "d", baselineState: "ready", baselineGeneration: 3, currentFiles: [], changes: [], unresolved: [], complete: true }) as PublishPendingSnapshot,
    ...over
  };
}

async function runPublish(over: Partial<PublishStatusDeps>) {
  return runProbe({ tool: PUBLISH, now: NOW, defs: publishStatusDefs(publishDeps(over)) });
}

describe("A1.3 publish authority (SC-07 negative control)", () => {
  it("proven baseline → ok normal with generation only", async () => {
    const out = await runPublish({
      readAuthority: async () =>
        ({ state: "proven", generation: 7, confirmedAt: "2026-12-09T07:00:00.000Z", attemptId: "a", releaseId: "r", manifestDigest: "m", instanceId: "i", contentRootId: "c", servingGenerationId: "g", coveredFiles: {} }) as never
    });
    expect(out.items.publish_authority).toMatchObject({ read_state: "ok", finding: "normal", as_of: "2026-12-09T07:00:00.000Z", data: { state: "proven", generation: 7 } });
    expect(JSON.stringify(out.items.publish_authority)).not.toContain("manifest");
  });

  it("publish record confirmed but baseline proof failed → never normal", async () => {
    for (const reason of ["attempt_missing", "identity_mismatch", "baseline_unreadable"]) {
      const out = await runPublish({ readAuthority: async () => ({ state: "unavailable", reason, observedGeneration: 5 }) as never });
      const item = out.items.publish_authority!;
      expect(item.finding === "normal" && item.read_state === "ok").toBe(false);
      expect(item).toMatchObject({ read_state: "ok", finding: "attention", data: { state: "unavailable", reason } });
    }
  });

  it("authority read I/O failure → unready, not attention-with-data", async () => {
    const out = await runPublish({ readAuthority: async () => ({ state: "unavailable", reason: "state_io_error" }) as never });
    expect(out.items.publish_authority).toMatchObject({ read_state: "unready", as_of: null, reason: ["state_io_error"] });
  });
});

describe("pending_sync three fixed cases (SC-02)", () => {
  it("scan_truncated → ok+attention+coverage partial, pending_total null (never 0)", async () => {
    const out = await runPublish({ scanContent: async () => ({ files: [], excluded: [], problems: [], truncated: true }) as PublishContentScan });
    expect(out.items.pending_sync).toMatchObject({ read_state: "ok", finding: "attention", coverage_status: "partial", reason: ["scan_truncated"], data: { pending_total: null } });
  });

  it("baseline_unverified → ok+attention+coverage partial, not reported as a scan problem", async () => {
    const out = await runPublish({
      readPendingSnapshot: async () =>
        ({ pendingDigest: "d", baselineState: "needs_verification", baselineGeneration: 1, currentFiles: [], changes: [], unresolved: [], complete: false, baselineIssue: "x" }) as PublishPendingSnapshot
    });
    expect(out.items.pending_sync).toMatchObject({ read_state: "ok", finding: "attention", coverage_status: "partial", reason: ["baseline_unverified"], data: { pending_total: null } });
  });

  it("scan_error → unready with coverage unknown", async () => {
    const out = await runPublish({
      scanContent: async () => ({ files: [], excluded: [], problems: [{ logicalPath: "a", reason: "eacces" }], truncated: false }) as PublishContentScan
    });
    expect(out.items.pending_sync).toMatchObject({ read_state: "unready", as_of: null, coverage_status: "unknown", reason: ["scan_error"] });
    expect(JSON.stringify(out.items.pending_sync)).not.toContain("eacces");
  });

  it("complete snapshot → exact count, observed", async () => {
    const out = await runPublish({
      readPendingSnapshot: async () =>
        ({ pendingDigest: "d", baselineState: "ready", baselineGeneration: 2, currentFiles: [], changes: [{}, {}], unresolved: [], complete: true }) as unknown as PublishPendingSnapshot
    });
    expect(out.items.pending_sync).toMatchObject({ read_state: "ok", finding: "attention", coverage_status: "observed", data: { pending_total: 2 } });
    const none = await runPublish({});
    expect(none.items.pending_sync).toMatchObject({ finding: "normal", coverage_status: "observed", data: { pending_total: 0 } });
  });

  it("snapshot read failure → unready, not 0", async () => {
    const out = await runPublish({ readPendingSnapshot: async () => { throw new Error("boom"); } });
    expect(out.items.pending_sync).toMatchObject({ read_state: "unready", reason: ["read_failed"] });
  });
});

describe("catalog_reload three-way split (SC-02, N-05)", () => {
  const file = () => path.join(projectRoot, ".ktx-ui", "catalog-reloads.json");
  const run = {
    id: "r1", status: "success", startedAt: "2026-12-09T06:00:00.000Z", finishedAt: "2026-12-09T06:00:02.000Z",
    durationMs: 2000, connections: 1, connectionIds: ["c"], configuredSchemas: 1, manifestSchemas: 1, tables: 3, enabledTables: 3, warnings: [], source: "static-yaml"
  };

  it("missing file → ok no_history (not unready, not an error)", async () => {
    const out = await runPublish({ projectRoot });
    expect(out.items.catalog_reload).toMatchObject({ read_state: "ok", finding: "normal", data: { history: "no_history", last: null } });
  });

  it("structurally corrupt file → unready corrupt_history (not normalised into empty history)", async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    for (const body of ["{not json", JSON.stringify({ version: 2, runs: [] }), JSON.stringify({ version: 1, runs: [{ id: 1 }] }), JSON.stringify([])]) {
      await writeFile(file(), body, "utf8");
      const out = await runPublish({});
      expect(out.items.catalog_reload).toMatchObject({ read_state: "unready", as_of: null, reason: ["corrupt_history"] });
    }
  });

  it("unreadable path (a directory) → unready read_failed", async () => {
    await mkdir(file(), { recursive: true });
    const out = await runPublish({});
    expect(out.items.catalog_reload).toMatchObject({ read_state: "unready", reason: ["state_io_error"] });
  });

  it("valid history → last run summary, as_of finishedAt, attention only on failure or warnings", async () => {
    await mkdir(path.dirname(file()), { recursive: true });
    await writeFile(file(), JSON.stringify({ version: 1, runs: [run] }), "utf8");
    const ok = await runPublish({});
    expect(ok.items.catalog_reload).toMatchObject({ read_state: "ok", finding: "normal", as_of: run.finishedAt, data: { history: "present", last: { status: "success", tables: 3 } } });
    await writeFile(file(), JSON.stringify({ version: 1, runs: [{ ...run, status: "failed" }] }), "utf8");
    expect((await runPublish({})).items.catalog_reload).toMatchObject({ finding: "attention" });
  });
});

function runtimeDeps(over: Partial<RuntimeStatusDeps> = {}): RuntimeStatusDeps {
  return {
    projectRoot,
    now: NOW,
    isReady: () => true,
    lifecyclePhase: () => "SERVING",
    revision: () => ({ gitSha: "abc1234", gitDirty: false }),
    readDigest: async () => "current-digest",
    readReload: async () =>
      ({
        activation: "current",
        reload: { state: "succeeded" },
        verification: { state: "verified", digest: "current-digest", checkedAt: "2026-12-09T07:30:00.000Z" }
      }) as never,
    ...over
  };
}

async function runRuntime(over: Partial<RuntimeStatusDeps>) {
  return runProbe({ tool: RUNTIME, now: NOW, defs: runtimeStatusDefs(runtimeDeps(over)) });
}

describe("runtime_status items (positive fixtures)", () => {
  it("readiness and version are readable and normal", async () => {
    const out = await runRuntime({});
    expect(out.items.readiness).toMatchObject({ read_state: "ok", finding: "normal", data: { ready: true, phase: "SERVING" } });
    expect(out.items.version).toMatchObject({ read_state: "ok", finding: "normal", data: { git_sha: "abc1234", git_dirty: false } });
  });

  it("not ready / draining → attention, never normal", async () => {
    const out = await runRuntime({ isReady: () => false, lifecyclePhase: () => "DRAINING" });
    expect(out.items.readiness).toMatchObject({ read_state: "ok", finding: "attention", data: { ready: false, phase: "DRAINING" } });
  });

  it("execution layer: verification bound to the current digest → observed, normal; digest never exposed", async () => {
    const out = await runRuntime({});
    expect(out.items.execution_layer).toMatchObject({ read_state: "ok", finding: "normal", coverage_status: "observed", stale: false });
    expect(JSON.stringify(out)).not.toContain("current-digest");
  });

  it("execution layer: verification of an older digest → ok+stale_verification+verified_at, coverage partial, no cache_age", async () => {
    const out = await runRuntime({
      readReload: async () =>
        ({ activation: "reload_required", reload: { state: "idle" }, verification: { state: "verified", digest: "old-digest", checkedAt: "2026-12-08T00:00:00.000Z" } }) as never
    });
    const item = out.items.execution_layer!;
    expect(item).toMatchObject({ read_state: "ok", finding: "attention", stale: true, verified_at: "2026-12-08T00:00:00.000Z", coverage_status: "partial" });
    expect(item.reason).toEqual(expect.arrayContaining(["stale_verification", "reload_required"]));
    expect("cache_age_seconds" in item).toBe(false);
  });

  it("execution layer: current digest unreadable → unready summary_unreadable, old activation not reused", async () => {
    const out = await runRuntime({ readDigest: async () => { throw new Error("ENOENT"); } });
    expect(out.items.execution_layer).toMatchObject({ read_state: "unready", as_of: null, coverage_status: "unknown", reason: ["summary_unreadable"] });
  });

  it("execution layer: never verified → ok attention partial; verification failed → attention", async () => {
    const unverified = await runRuntime({
      readReload: async () => ({ activation: "unknown", reload: { state: "idle" }, verification: { state: "unverified" } }) as never
    });
    expect(unverified.items.execution_layer).toMatchObject({ read_state: "ok", finding: "attention", coverage_status: "partial", reason: ["unverified"] });
    const failed = await runRuntime({
      readReload: async () => ({ activation: "current", reload: { state: "failed" }, verification: { state: "failed", digest: "current-digest" } }) as never
    });
    expect(failed.items.execution_layer).toMatchObject({ finding: "attention" });
    expect(failed.items.execution_layer!.reason).toEqual(expect.arrayContaining(["verification_failed"]));
  });
});
