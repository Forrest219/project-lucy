import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccessWriteGuardSync } from "../admin/access-config.js";

/**
 * Lucy v0.25 — L25-14 §3.4 / §5.3 / §7: the access-configuration durable-audit closure.
 *
 * Contract under test:
 *   durable intent → atomic write → runtime commit/ack → durable terminal
 * - No intent ⇒ no configuration write at all.
 * - A terminal that cannot be persisted reverts the configuration and re-commits the
 *   previous policy; the audit row records `rolled_back`.
 * - An unverifiable revert closes the recovery gate: further writes are rejected and
 *   the effective policy degrades globally (data plane fails closed).
 */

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
users:
  - id: ok_agent
    name: OK Agent
    enabled: true
    role: ok_role
    tokens: []
defaults:
  deny_tools: []
`;

const KTX_YAML = `connections:
  warehouse:
    driver: mysql
    enabled_tables:
      - fin.fin_ledger
`;

const FIN_SCHEMA_YAML = `tables:
  fin_ledger:
    table: fin.fin_ledger
`;

const hooks = vi.hoisted(() => ({
  /** Called right after the configuration file is written. */
  afterWrite: null as null | (() => Promise<void>),
  /** Number of terminal-record attempts. */
  terminalCalls: 0,
  /** Make the Nth terminal write fail. 0 = never fail. */
  failTerminalAt: 0,
  /** Make the intent record unavailable (no id returned). */
  intentUnavailable: false,
  /** Force the post-write runtime ack to fail. */
  forceNoAck: false
}));

vi.mock("../admin/audit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/audit")>();
  return {
    ...actual,
    recordConfigChange: vi.fn(async (...args: Parameters<typeof actual.recordConfigChange>) => {
      if (hooks.intentUnavailable) return undefined;
      return actual.recordConfigChange(...args);
    }),
    updateConfigChangeStatus: vi.fn(async (...args: Parameters<typeof actual.updateConfigChangeStatus>) => {
      hooks.terminalCalls += 1;
      if (hooks.failTerminalAt > 0 && hooks.terminalCalls === hooks.failTerminalAt) {
        throw new Error("injected: terminal audit write failed");
      }
      return actual.updateConfigChangeStatus(...args);
    })
  };
});

vi.mock("../admin/config-audit-write", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../admin/config-audit-write")>();
  return {
    ...actual,
    auditedWriteFile: vi.fn(async (...args: Parameters<typeof actual.auditedWriteFile>) => {
      const result = await actual.auditedWriteFile(...args);
      if (hooks.afterWrite) await hooks.afterWrite();
      return result;
    })
  };
});

vi.mock("../proxy/acl", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../proxy/acl")>();
  return {
    ...actual,
    evaluateRuntimeAck: vi.fn((...args: Parameters<typeof actual.evaluateRuntimeAck>) =>
      hooks.forceNoAck ? false : actual.evaluateRuntimeAck(...args)
    )
  };
});

let projectRoot: string;
let previousRoot: string | undefined;
let previousContentRoot: string | undefined;
let previousAuditDb: string | undefined;

async function makeProject(accessYaml = ACCESS_YAML): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "lucy-access-closure-"));
  await mkdir(path.join(root, "webui", "config"), { recursive: true });
  await mkdir(path.join(root, "semantic-layer", "warehouse", "_schema"), { recursive: true });
  await writeFile(path.join(root, "ktx.yaml"), KTX_YAML, "utf8");
  await writeFile(path.join(root, "webui", "config", "access.yaml"), accessYaml, "utf8");
  await writeFile(
    path.join(root, "semantic-layer", "warehouse", "_schema", "fin.yaml"),
    FIN_SCHEMA_YAML,
    "utf8"
  );
  return root;
}

type AuditRow = {
  id: number;
  change_type: string;
  write_status: string;
  error_reason: string | null;
  actor: string;
};

async function auditRows(): Promise<AuditRow[]> {
  const { getAuditDb } = await import("../admin/audit");
  const db = await getAuditDb();
  return db
    .prepare(
      `SELECT id, change_type, write_status, error_reason, actor
         FROM config_change_log ORDER BY id`
    )
    .all() as AuditRow[];
}

async function loadModules() {
  vi.resetModules();
  const accessConfig = await import("../admin/access-config");
  const acl = await import("../proxy/acl");
  return { accessConfig, acl };
}

beforeEach(async () => {
  previousRoot = process.env.KTX_PROJECT_ROOT;
  previousContentRoot = process.env.LUCY_CONTENT_ROOT;
  previousAuditDb = process.env.LUCY_AUDIT_DB;
  projectRoot = await makeProject();
  process.env.KTX_PROJECT_ROOT = projectRoot;
  process.env.LUCY_CONTENT_ROOT = ".";
  process.env.LUCY_AUDIT_DB = path.join(projectRoot, ".ktx-ui", "audit.sqlite");
  hooks.afterWrite = null;
  hooks.terminalCalls = 0;
  hooks.failTerminalAt = 0;
  hooks.intentUnavailable = false;
  hooks.forceNoAck = false;
});

afterEach(async () => {
  vi.restoreAllMocks();
  const { resetAuditDbForTests } = await import("../admin/audit");
  resetAuditDbForTests();
  const accessConfig = await import("../admin/access-config.js");
  accessConfig.configureAccessWriteGuardSync(undefined);
  if (previousRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
  else process.env.KTX_PROJECT_ROOT = previousRoot;
  if (previousContentRoot === undefined) delete process.env.LUCY_CONTENT_ROOT;
  else process.env.LUCY_CONTENT_ROOT = previousContentRoot;
  if (previousAuditDb === undefined) delete process.env.LUCY_AUDIT_DB;
  else process.env.LUCY_AUDIT_DB = previousAuditDb;
  await rm(projectRoot, { recursive: true, force: true });
});

describe("access configuration durable-audit closure", () => {
  it("CR2: releases the remote guard only after a verified, durable rollback", async () => {
    const { accessConfig } = await loadModules();
    const { config, raw, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    hooks.failTerminalAt = 1;
    let remoteGuardInstalled = false;
    let releaseObservation: { writeStatus: string | undefined; raw: string } | undefined;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => {
      remoteGuardInstalled = true;
      return { status: "active", mode: "installed" };
    });
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async (_guard, auditId) => {
      releaseObservation = {
        writeStatus: (await auditRows()).find((row) => row.id === auditId)?.write_status,
        raw: (await accessConfig.readAccessYamlVersion(projectRoot)).raw
      };
      remoteGuardInstalled = false;
    });
    accessConfig.configureAccessWriteGuardSync({ activate, releaseUncommitted });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    });

    expect(result).toMatchObject({ status: "rolled_back", terminalAudit: "rolled_back", recoveryRequired: false });
    expect(activate).toHaveBeenCalledTimes(1);
    expect(releaseUncommitted).toHaveBeenCalledWith(expect.any(Object), result.auditId);
    expect(releaseObservation).toEqual({ writeStatus: "rolled_back", raw });
    expect(remoteGuardInstalled).toBe(false);
  });

  it("CR2: keeps the remote guard when the rollback terminal is unconfirmed", async () => {
    const { accessConfig } = await loadModules();
    const { config, raw, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    hooks.forceNoAck = true;
    hooks.failTerminalAt = 1;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "active", mode: "installed" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    accessConfig.configureAccessWriteGuardSync({ activate, releaseUncommitted });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    });

    expect(result).toMatchObject({ status: "rolled_back", terminalAudit: "unconfirmed", runtimeAck: false });
    expect(activate).toHaveBeenCalledTimes(1);
    expect(releaseUncommitted).not.toHaveBeenCalled();
    expect((await accessConfig.readAccessYamlVersion(projectRoot)).raw).toBe(raw);
  });

  it("CR2/N-01: pure additions skip the fence but do not claim runtimeAck without Proxy confirm", async () => {
    const { accessConfig } = await loadModules();
    const { config, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users.push({ id: "added_agent", name: "Added Agent", enabled: true, role: "ok_role", tokens: [] });
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "unknown" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    accessConfig.configureAccessWriteGuardSync({ activate, releaseUncommitted });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_create", actor: "tester", expectedVersion: version
    });

    // Persisted without confirmCommittedPolicy ⇒ honesty keeps runtimeAck false (N-01).
    expect(result).toMatchObject({ status: "committed", written: true, runtimeAck: false });
    expect((await accessConfig.readAccessYaml(projectRoot)).config.users).toHaveLength(2);
    expect(activate).not.toHaveBeenCalled();
    expect(releaseUncommitted).not.toHaveBeenCalled();
  });

  it("N-01: narrowing success claims runtimeAck only after confirmCommittedPolicy + cutoff + releaseCommitted", async () => {
    const { accessConfig } = await loadModules();
    const { config, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "active", mode: "installed" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    const confirmCommittedPolicy = vi.fn<NonNullable<AccessWriteGuardSync["confirmCommittedPolicy"]>>(
      async () => ({ runtimeAck: true, policyRev: 1 })
    );
    const confirmCutoff = vi.fn<NonNullable<AccessWriteGuardSync["confirmCutoff"]>>(async () => true);
    const releaseCommitted = vi.fn<NonNullable<AccessWriteGuardSync["releaseCommitted"]>>(async () => undefined);
    accessConfig.configureAccessWriteGuardSync({
      activate, releaseUncommitted, confirmCommittedPolicy, confirmCutoff, releaseCommitted
    });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    });

    expect(result).toMatchObject({ status: "committed", written: true, runtimeAck: true, recoveryRequired: false });
    expect(activate).toHaveBeenCalledTimes(1);
    expect(confirmCommittedPolicy).toHaveBeenCalledTimes(1);
    expect(confirmCutoff).toHaveBeenCalledTimes(1);
    expect(releaseCommitted).toHaveBeenCalledWith(expect.any(Object), result.auditId);
    expect(releaseUncommitted).not.toHaveBeenCalled();
  });

  it("N-01: activated but failed cutoff keeps the remote guard and reports recovery", async () => {
    const { accessConfig } = await loadModules();
    const { config, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "active", mode: "installed" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    const confirmCommittedPolicy = vi.fn<NonNullable<AccessWriteGuardSync["confirmCommittedPolicy"]>>(
      async () => ({ runtimeAck: true, policyRev: 2 })
    );
    const confirmCutoff = vi.fn<NonNullable<AccessWriteGuardSync["confirmCutoff"]>>(async () => false);
    const releaseCommitted = vi.fn<NonNullable<AccessWriteGuardSync["releaseCommitted"]>>(async () => undefined);
    accessConfig.configureAccessWriteGuardSync({
      activate, releaseUncommitted, confirmCommittedPolicy, confirmCutoff, releaseCommitted
    });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    });

    expect(result).toMatchObject({
      status: "recovery_required", written: true, runtimeAck: true, recoveryRequired: true
    });
    expect(confirmCutoff).toHaveBeenCalledTimes(1);
    expect(releaseCommitted).not.toHaveBeenCalled();
    expect(releaseUncommitted).not.toHaveBeenCalled();
    const { getAuditDb } = await import("../admin/audit");
    const row = (await getAuditDb())
      .prepare("SELECT new_summary FROM config_change_log WHERE id = ?")
      .get(result.auditId) as { new_summary: string | null } | undefined;
    const summary = JSON.parse(String(row?.new_summary ?? "{}")) as Record<string, unknown>;
    expect(summary.awlCutoffRecoveryRequired).toBe(true);
    expect(summary.awlProxyPolicyActivated).toBe(true);
    expect(summary.awlDownstreamDrained).not.toBe(true);
    expect(summary.awlNarrowingGuardReleased).not.toBe(true);
  });

  it("N-01 Codex P1: releaseCommitted failure does not durable-mark the guard released", async () => {
    const { accessConfig } = await loadModules();
    const { config, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "active", mode: "installed" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    const confirmCommittedPolicy = vi.fn<NonNullable<AccessWriteGuardSync["confirmCommittedPolicy"]>>(
      async () => ({ runtimeAck: true, policyRev: 3 })
    );
    const confirmCutoff = vi.fn<NonNullable<AccessWriteGuardSync["confirmCutoff"]>>(async () => true);
    const releaseCommitted = vi.fn<NonNullable<AccessWriteGuardSync["releaseCommitted"]>>(async () => {
      throw new Error("access_guard_release_unconfirmed");
    });
    accessConfig.configureAccessWriteGuardSync({
      activate, releaseUncommitted, confirmCommittedPolicy, confirmCutoff, releaseCommitted
    });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    });

    expect(result).toMatchObject({
      status: "recovery_required", written: true, runtimeAck: true, recoveryRequired: true
    });
    expect(releaseCommitted).toHaveBeenCalledTimes(1);
    const { getAuditDb } = await import("../admin/audit");
    const row = (await getAuditDb())
      .prepare("SELECT new_summary FROM config_change_log WHERE id = ?")
      .get(result.auditId) as { new_summary: string | null } | undefined;
    const summary = JSON.parse(String(row?.new_summary ?? "{}")) as Record<string, unknown>;
    expect(summary.awlProxyPolicyActivated).toBe(true);
    expect(summary.awlDownstreamDrained).toBe(true);
    expect(summary.awlNarrowingGuardReleased).not.toBe(true);
  });

  it("CR2: rejects a stale baseline before persisting intent or contacting the remote fence", async () => {
    const { accessConfig } = await loadModules();
    const { config, raw, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "unknown" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    accessConfig.configureAccessWriteGuardSync({ activate, releaseUncommitted });

    await expect(accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: "stale-version"
    })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });

    expect(activate).not.toHaveBeenCalled();
    expect(releaseUncommitted).not.toHaveBeenCalled();
    expect(await auditRows()).toHaveLength(0);
    expect(await accessConfig.readAccessYamlVersion(projectRoot)).toEqual({ raw, version });
  });

  it("CR2: the shared Agent closure uses the default while an explicit sync takes precedence", async () => {
    const { accessConfig } = await loadModules();
    const { stringify } = await import("yaml");
    const { config, raw, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "unknown" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    const configured = { activate, releaseUncommitted };
    accessConfig.configureAccessWriteGuardSync(configured);
    const audit = { enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version };

    const shared = await accessConfig.writeAccessConfigFileWithAuditClosure(
      projectRoot, accessConfig.ACCESS_YAML_REL, stringify(config), audit,
      { source: "admin_agents_api", kind: "agent_save", expectedVersion: version }
    );
    expect(shared.status).toBe("guard_sync_unavailable");
    expect(activate).toHaveBeenCalledTimes(1);

    const explicit = {
      activate: vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "unknown" })),
      releaseUncommitted: vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined)
    };
    const overridden = await accessConfig.writeAccessYaml(projectRoot, config, audit, explicit);
    expect(overridden.status).toBe("guard_sync_unavailable");
    expect(explicit.activate).toHaveBeenCalledTimes(1);
    expect(activate).toHaveBeenCalledTimes(1);
    expect(await accessConfig.readAccessYamlVersion(projectRoot)).toEqual({ raw, version });
  });

  it("R2-W2: uses configured process-wide guardSync without an explicit argument", async () => {
    const { accessConfig } = await loadModules();
    const { config, raw, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    hooks.afterWrite = vi.fn(async () => { throw new Error("candidate reached the write step"); });
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => ({ status: "unknown" }));
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);
    accessConfig.configureAccessWriteGuardSync({ activate, releaseUncommitted });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    });

    expect(activate).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("guard_sync_unavailable");
    expect(await accessConfig.readAccessYamlVersion(projectRoot)).toEqual({ raw, version });
  });

  it("R2-W2: does not install a local narrowing guard before remote ACK", async () => {
    const { accessConfig } = await loadModules();
    const liveness = await import("../runtime/authorization-write-liveness.js");
    const putSpy = vi.spyOn(liveness, "putNarrowingGuard");
    const { config, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    hooks.afterWrite = vi.fn(async () => { throw new Error("candidate reached the write step"); });
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async () => {
      expect(putSpy).not.toHaveBeenCalled();
      return { status: "unknown" };
    });
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async () => undefined);

    await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    }, { activate, releaseUncommitted });

    expect(activate).toHaveBeenCalledTimes(1);
    expect(putSpy).not.toHaveBeenCalled();
    putSpy.mockRestore();
  });

  it("fences an unacknowledged narrowing before replacing the access file", async () => {
    const { accessConfig, acl } = await loadModules();
    const before = await acl.commitEffectivePolicy();
    const { config, raw, version } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.enabled = false;
    const forbiddenWrite = vi.fn(async () => { throw new Error("candidate reached the write step"); });
    hooks.afterWrite = forbiddenWrite;
    const observations: { stage: string; audit?: AuditRow; version?: string }[] = [];
    const releaseUncommitted = vi.fn<AccessWriteGuardSync["releaseUncommitted"]>(async (_guard, auditId) => {
      observations.push({ stage: "release", audit: (await auditRows()).find((row) => row.id === auditId) });
    });
    const activate = vi.fn<AccessWriteGuardSync["activate"]>(async (_guard, auditId) => {
      observations.push({
        stage: "activate", audit: (await auditRows()).find((row) => row.id === auditId),
        version: (await accessConfig.readAccessYamlVersion(projectRoot)).version
      });
      return { status: "unknown" };
    });

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester", expectedVersion: version
    }, { activate, releaseUncommitted });

    expect(activate).toHaveBeenCalledTimes(1);
    expect(releaseUncommitted).toHaveBeenCalledWith(expect.any(Object), result.auditId);
    expect(observations).toMatchObject([
      { stage: "activate", audit: { id: result.auditId, write_status: "pending" }, version },
      { stage: "release", audit: { id: result.auditId, write_status: "rolled_back", error_reason: "ACCESS_GUARD_SYNC_UNAVAILABLE" } }
    ]);
    expect(result).toMatchObject({ status: "guard_sync_unavailable", written: false, runtimeAck: false, recoveryRequired: false });
    expect(forbiddenWrite).not.toHaveBeenCalled();
    expect(await accessConfig.readAccessYamlVersion(projectRoot)).toEqual({ raw, version });
    expect(acl.getPolicyRuntimeStatus().accessConfigDigest).toBe(before.accessConfigDigest);
  });

  it("keeps the confirmed policy visible until the new audit terminal succeeds", async () => {
    const { accessConfig } = await loadModules();
    const acl = await import("../proxy/acl.js");
    const before = await acl.commitEffectivePolicy();
    let visibleAtWrite: string | undefined;
    hooks.afterWrite = async () => {
      visibleAtWrite = acl.getPolicyRuntimeStatus().accessConfigDigest;
    };
    const { config } = await accessConfig.readAccessYaml(projectRoot);
    config.users[0]!.allow = { tables: [], tools: ["lucy_catalog"] };
    config.users[0]!.role = undefined;
    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true, changeType: "agent_patch", actor: "tester"
    });
    expect(result.status).toBe("committed");
    expect(visibleAtWrite).toBe(before.accessConfigDigest);
    const after = acl.getPolicyRuntimeStatus().accessConfigDigest;
    expect(after).toBe(result.effectiveDigest);
    expect(after).not.toBe(before.accessConfigDigest);
  });

  it("persists the durable intent before the configuration is written", async () => {
    const { accessConfig } = await loadModules();
    let statusAtWriteTime: string | null = null;
    let rowsAtWriteTime = 0;

    hooks.afterWrite = async () => {
      const rows = await auditRows();
      statusAtWriteTime = rows[rows.length - 1]?.write_status ?? null;
      rowsAtWriteTime = rows.length;
    };

    const { parse } = await import("yaml");
    const { readFile: read } = await import("node:fs/promises");
    const raw = await read(path.join(projectRoot, "webui", "config", "access.yaml"), "utf8");
    const config = parse(raw) as Parameters<typeof accessConfig.writeAccessYaml>[1];
    config.users[0]!.name = "Renamed Agent";

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true,
      changeType: "role_patch",
      targetId: "ok_role",
      actor: "tester",
      source: "admin_roles_api"
    });

    expect(result.runtimeAck).toBe(true);
    // The intent row already existed while the file was being written.
    expect(statusAtWriteTime).toBe("pending");
    expect(rowsAtWriteTime).toBe(1);

    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      change_type: "role_patch",
      write_status: "committed",
      actor: "tester"
    });
    expect(rows[0]!.error_reason).toBeNull();
  });

  it("writes no configuration at all when the durable intent cannot be persisted", async () => {
    const { accessConfig } = await loadModules();
    const { parse } = await import("yaml");
    const { readFile: read } = await import("node:fs/promises");
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const before = await read(accessPath, "utf8");

    hooks.intentUnavailable = true;

    const raw = await read(accessPath, "utf8");
    const config = parse(raw) as Parameters<typeof accessConfig.writeAccessYaml>[1];
    config.users[0]!.name = "Should Not Persist";

    await expect(
      accessConfig.writeAccessYaml(projectRoot, config, {
        enabled: true,
        changeType: "role_patch",
        targetId: "ok_role"
      })
    ).rejects.toThrow(/audit_intent_unavailable/);

    expect(await read(accessPath, "utf8")).toBe(before);
    expect(await auditRows()).toHaveLength(0);
  });

  it("reverts the configuration and records `rolled_back` when the terminal record cannot be persisted", async () => {
    const { accessConfig, acl } = await loadModules();
    const { parse } = await import("yaml");
    const { readFile: read } = await import("node:fs/promises");
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const before = await read(accessPath, "utf8");
    const beforeStatus = await acl.commitEffectivePolicy();

    // The first terminal write (the "committed" one) fails.
    hooks.failTerminalAt = 1;

    const raw = await read(accessPath, "utf8");
    const config = parse(raw) as Parameters<typeof accessConfig.writeAccessYaml>[1];
    config.users[0]!.name = "Must Not Persist";

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true,
      changeType: "role_patch",
      targetId: "ok_role"
    });

    expect(result.rolledBack).toBe(true);
    expect(result.runtimeAck).toBe(false);
    // The configuration is back to its previous content and the previous policy is live.
    expect(await read(accessPath, "utf8")).toBe(before);
    const afterStatus = await acl.commitEffectivePolicy();
    expect(afterStatus.accessConfigDigest).toBe(beforeStatus.accessConfigDigest);
    expect(afterStatus.degradedGlobal).toBe(false);

    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.write_status).toBe("rolled_back");
    expect(rows[0]!.error_reason).toContain("terminal audit write failed");
  });

  it("rolls the configuration back when the runtime does not acknowledge the write", async () => {
    const { accessConfig } = await loadModules();
    const { parse } = await import("yaml");
    const { readFile: read } = await import("node:fs/promises");
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const before = await read(accessPath, "utf8");

    hooks.forceNoAck = true;

    const raw = await read(accessPath, "utf8");
    const config = parse(raw) as Parameters<typeof accessConfig.writeAccessYaml>[1];
    config.users[0]!.name = "Must Not Persist";

    const result = await accessConfig.writeAccessYaml(projectRoot, config, {
      enabled: true,
      changeType: "role_patch",
      targetId: "ok_role"
    });

    expect(result.rolledBack).toBe(true);
    expect(result.runtimeAck).toBe(false);
    expect(await read(accessPath, "utf8")).toBe(before);

    const rows = await auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.write_status).toBe("rolled_back");
  });

  it("closes the recovery gate when a revert cannot be verified: further writes are rejected and the runtime degrades", async () => {
    const { accessConfig, acl } = await loadModules();
    const { parse } = await import("yaml");
    const { readFile: read } = await import("node:fs/promises");
    const accessPath = path.join(projectRoot, "webui", "config", "access.yaml");
    const raw = await read(accessPath, "utf8");
    const config = parse(raw) as Parameters<typeof accessConfig.writeAccessYaml>[1];
    config.users[0]!.name = "Must Not Persist";

    // Force an unverifiable revert: the runtime digest will not match the restored bytes.
    const { markAccessRecoveryRequired } = await import("../access-recovery");
    await markAccessRecoveryRequired(projectRoot, { reason: "test_injected" });

    await expect(
      accessConfig.writeAccessYaml(projectRoot, config, {
        enabled: true,
        changeType: "role_patch",
        targetId: "ok_role"
      })
    ).rejects.toThrow(/待恢复状态/);

    const status = await acl.commitEffectivePolicy();
    expect(status.degradedGlobal).toBe(true);
    expect(await read(accessPath, "utf8")).toBe(raw);
  });
});
