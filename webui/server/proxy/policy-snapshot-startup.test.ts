import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identity } from "./identity.js";

const ACCESS_YAML = `roles:
  ok_role:
    description: Compiles cleanly
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          names:
            - fin_ledger
          row_access: all
      tools:
        - lucy_query
        - wiki_search
  bad_role:
    description: v2 with prefix — compile failure
    permission_model_version: 2
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: fin
          prefix: fin_
          row_access: all
      tools:
        - lucy_query
users:
  - id: ok_agent
    name: OK Agent
    enabled: true
    role: ok_role
    tokens: []
  - id: bad_agent
    name: Bad Agent
    enabled: true
    role: bad_role
    tokens: []
defaults:
  deny_tools: []
`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
      - fin.fin_budget
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
  fin_budget:
    table: fin.fin_budget
`;

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousSnapshotFlag: string | undefined;

function identity(userId: string): Identity {
  return { userId, tokenLabel: "unit-test", tokenHashPrefix: "unit-test" };
}

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ktx-policy-snapshot-startup-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), ACCESS_YAML, "utf8");
  await writeFile(path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"), FIN_SCHEMA_YAML, "utf8");
  return root;
}

function snapshotPath(): string {
  return path.join(projectRoot, ".ktx-ui", "policy-snapshot.json");
}

async function loadModules() {
  vi.resetModules();
  const acl = await import("./acl.js");
  const warmup = await import("./policy-warmup.js");
  return { acl, warmup };
}

async function rewriteSnapshotContent(mutate: (content: unknown) => unknown): Promise<void> {
  const raw = await readFile(snapshotPath(), "utf-8");
  const envelope = JSON.parse(raw) as { content: string; contentChecksum: string };
  const mutated = JSON.stringify(mutate(JSON.parse(envelope.content)));
  envelope.content = mutated;
  envelope.contentChecksum = createHash("sha256").update(mutated).digest("hex");
  await writeFile(snapshotPath(), JSON.stringify(envelope), "utf-8");
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousSnapshotFlag = process.env.LUCY_POLICY_SNAPSHOT;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
});

afterEach(async () => {
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousSnapshotFlag === undefined) delete process.env.LUCY_POLICY_SNAPSHOT;
  else process.env.LUCY_POLICY_SNAPSHOT = previousSnapshotFlag;
  delete process.env.LUCY_POLICY_LAZY_COMPILE_TIMEOUT_MS;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("REQ-0133 Phase A — snapshot startup mode", () => {
  it("compiles the active agent first, registers the rest as lazy pending and persists the snapshot", async () => {
    process.env.LUCY_POLICY_SNAPSHOT = "1";
    const { acl, warmup } = await loadModules();

    const status = await acl.commitEffectivePolicy();
    expect(status.degradedGlobal).toBe(false);
    expect(status.degradedAgents).not.toContain("bad_agent");
    expect(warmup.policyCompilationStatus()).toEqual({
      totalAgents: 2,
      compiledAgents: 1,
      lazyPending: 1
    });
    await expect(readFile(snapshotPath(), "utf-8")).resolves.toContain("ok_agent");

    await expect(warmup.ensureAgentCompiled("bad_agent")).resolves.toBe(true);
    expect(warmup.policyCompilationStatus()).toEqual({
      totalAgents: 2,
      compiledAgents: 2,
      lazyPending: 0
    });
    expect(acl.getPolicyRuntimeStatus().degradedAgents).toContain("bad_agent");

    await expect(
      acl.authorizeAndRewrite(identity("bad_agent"), "lucy_query", {
        connectionId: "warehouse",
        measures: ["fin_ledger.amount"]
      })
    ).resolves.toEqual({
      allowed: false,
      reason: "role_resolution_failed:bad_role:v2_prefix_forbidden"
    });
    await expect(
      acl.authorizeAndRewrite(identity("ok_agent"), "lucy_query", {
        connectionId: "warehouse",
        measures: ["fin_ledger.amount"]
      })
    ).resolves.toEqual({ allowed: true });
  });

  it("produces compile results identical to the eager full compile", async () => {
    delete process.env.LUCY_POLICY_SNAPSHOT;
    const eager = await loadModules();
    await eager.acl.commitEffectivePolicy();
    const eagerByUserId = eager.acl.policyRuntimeByUserIdForTests();
    const eagerOk = eagerByUserId?.get("ok_agent");
    const eagerBad = eagerByUserId?.get("bad_agent");
    expect(eagerOk?.ok).toBe(true);
    expect(eagerBad?.ok).toBe(false);

    process.env.LUCY_POLICY_SNAPSHOT = "1";
    const lazy = await loadModules();
    await lazy.acl.commitEffectivePolicy();
    await expect(lazy.warmup.ensureAgentCompiled("bad_agent")).resolves.toBe(true);
    const lazyByUserId = lazy.acl.policyRuntimeByUserIdForTests();
    const lazyOk = lazyByUserId?.get("ok_agent");
    const lazyBad = lazyByUserId?.get("bad_agent");
    expect(lazyOk?.ok).toBe(true);
    expect(lazyBad?.ok).toBe(false);
    if (lazyOk && eagerOk && lazyOk.ok && eagerOk.ok) {
      expect(lazyOk.permissions.snapshotHash).toBe(eagerOk.permissions.snapshotHash);
    }
    if (lazyBad && eagerBad && !lazyBad.ok && !eagerBad.ok) {
      expect(lazyBad.reason).toBe(eagerBad.reason);
      expect(lazyBad.diagnostic).toEqual(eagerBad.diagnostic);
    }
  });

  it("hydrates the verified snapshot on restart without recompiling hydrated agents", async () => {
    process.env.LUCY_POLICY_SNAPSHOT = "1";
    const first = await loadModules();
    await first.acl.commitEffectivePolicy();

    const second = await loadModules();
    await second.acl.commitEffectivePolicy();
    expect(second.acl.policyRuntimeHasCompiledAgent("ok_agent")).toBe(true);
    await expect(second.warmup.ensureAgentCompiled("ok_agent")).resolves.toBe(true);
    expect(second.acl.getPolicyRuntimeStatus().degradedAgents).not.toContain("bad_agent");
    expect(second.warmup.policyCompilationStatus()).toEqual({
      totalAgents: 2,
      compiledAgents: 1,
      lazyPending: 1
    });
    await expect(
      second.acl.authorizeAndRewrite(identity("ok_agent"), "lucy_query", {
        connectionId: "warehouse",
        measures: ["fin_ledger.amount"]
      })
    ).resolves.toEqual({ allowed: true });
    await expect(readFile(snapshotPath(), "utf-8")).resolves.toContain("ok_agent");
  });

  it("fails closed on a semantically tampered agent entry and recompiles", async () => {
    process.env.LUCY_POLICY_SNAPSHOT = "1";
    const first = await loadModules();
    await first.acl.commitEffectivePolicy();
    await rewriteSnapshotContent((content) => {
      const record = content as {
        byUserId: Record<string, { permissions?: { tables?: string[] } }>;
      };
      const entry = record.byUserId.ok_agent;
      if (entry?.permissions) entry.permissions.tables = ["fin.fin_budget"];
      return content;
    });

    const second = await loadModules();
    await second.acl.commitEffectivePolicy();
    expect(second.acl.policyRuntimeHasCompiledAgent("ok_agent")).toBe(true);
    expect(second.warmup.policyCompilationStatus()).toEqual({
      totalAgents: 2,
      compiledAgents: 1,
      lazyPending: 1
    });
    await expect(readFile(snapshotPath(), "utf-8")).resolves.toContain("ok_agent");
  });

  it("fails closed on a corrupt snapshot file and falls back to compiling", async () => {
    process.env.LUCY_POLICY_SNAPSHOT = "1";
    const first = await loadModules();
    await first.acl.commitEffectivePolicy();
    await writeFile(snapshotPath(), "{ not json", "utf-8");

    const second = await loadModules();
    await second.acl.commitEffectivePolicy();
    expect(second.acl.policyRuntimeHasCompiledAgent("ok_agent")).toBe(true);
    await expect(readFile(snapshotPath(), "utf-8")).resolves.toContain("ok_agent");
  });

  it("returns a retryable policy_lazy_compiling error on bounded-wait timeout", async () => {
    process.env.LUCY_POLICY_SNAPSHOT = "1";
    process.env.LUCY_POLICY_LAZY_COMPILE_TIMEOUT_MS = "60";
    const { acl, warmup } = await loadModules();
    await acl.commitEffectivePolicy();

    let releaseCompile: (() => void) | undefined;
    warmup.setLazyCompileAgentForTests(async (agentId) => {
      await new Promise<void>((resolve) => {
        releaseCompile = resolve;
      });
      return acl.compileAgentForLazyWarmup(agentId);
    });
    await expect(
      acl.authorizeAndRewrite(identity("bad_agent"), "lucy_query", {
        connectionId: "warehouse",
        measures: ["fin_ledger.amount"]
      })
    ).resolves.toEqual({ allowed: false, reason: "policy_lazy_compiling" });

    releaseCompile?.();
    await vi.waitFor(() => {
      expect(warmup.isAgentLazyPending("bad_agent")).toBe(false);
    });
    await expect(
      acl.authorizeAndRewrite(identity("bad_agent"), "lucy_query", {
        connectionId: "warehouse",
        measures: ["fin_ledger.amount"]
      })
    ).resolves.toEqual({
      allowed: false,
      reason: "role_resolution_failed:bad_role:v2_prefix_forbidden"
    });
  });
});
