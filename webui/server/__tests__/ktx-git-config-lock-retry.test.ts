import { describe, expect, it } from "vitest";
import type { ExecFileException } from "node:child_process";
import { KtxCliError, runSql, testConnection } from "../ktx";

const GIT_CONFIG_LOCK_STDERR =
  "Failed to initialize git repository: error: could not lock config file .git/config: File exists\n";

function fakeExecFile(
  outcomes: Array<{ error?: Partial<ExecFileException> | null; stdout?: string; stderr?: string }>
) {
  let calls = 0;
  const impl = ((_file: string, _args: readonly string[], _opts: unknown, cb: Function) => {
    const next = outcomes[Math.min(calls, outcomes.length - 1)];
    calls += 1;
    const err = next.error ? Object.assign(new Error(next.error.message ?? "exit 1"), next.error) : null;
    queueMicrotask(() => cb(err, next.stdout ?? "", next.stderr ?? ""));
    return {} as never;
  }) as unknown as Parameters<typeof testConnection>[2];
  return { impl, getCalls: () => calls };
}

describe("REQ-0310 KTX transient .git/config.lock retry for read-only probes", () => {
  it("retries testConnection once on transient .git/config.lock contention and succeeds", async () => {
    const stub = fakeExecFile([
      { error: { code: 1 }, stderr: GIT_CONFIG_LOCK_STDERR },
      { error: null, stdout: "Connection OK\n" }
    ]);
    const res = await testConnection("/tmp/project", "slow-mysql", stub.impl);
    expect(stub.getCalls()).toBe(2);
    expect(res.status).toBe("ok");
    expect(res.exitCode).toBe(0);
  });

  it("retries runSql on transient .git/config.lock contention and parses JSON", async () => {
    const stub = fakeExecFile([
      { error: { code: 1 }, stderr: GIT_CONFIG_LOCK_STDERR },
      { error: { code: 1 }, stderr: GIT_CONFIG_LOCK_STDERR },
      { error: null, stdout: JSON.stringify({ rows: [{ schema: "demo" }] }) }
    ]);
    const res = await runSql("/tmp/project", "slow-mysql", "SHOW DATABASES", {
      execFileImpl: stub.impl
    });
    expect(stub.getCalls()).toBe(3);
    expect(res.ok).toBe(true);
    expect(res.json).toEqual({ rows: [{ schema: "demo" }] });
  });

  it("stops after bounded retries and returns the real error when .git/config.lock persists", async () => {
    const stub = fakeExecFile([
      { error: { code: 1 }, stderr: GIT_CONFIG_LOCK_STDERR }
    ]);
    const res = await testConnection("/tmp/project", "slow-mysql", stub.impl);
    expect(stub.getCalls()).toBe(3);
    expect(res.status).toBe("error");
    expect(res.exitCode).toBe(1);
    expect(res.reason).toContain("could not lock config file");
  });

  it("never retries non-lock errors in testConnection or runSql", async () => {
    const connStub = fakeExecFile([
      { error: { code: 1 }, stderr: "connect ECONNREFUSED 127.0.0.1:3306" }
    ]);
    const connRes = await testConnection("/tmp/project", "slow-mysql", connStub.impl);
    expect(connStub.getCalls()).toBe(1);
    expect(connRes.status).toBe("error");

    const sqlStub = fakeExecFile([
      { error: { code: 1 }, stderr: "Access denied for user" }
    ]);
    const sqlRes = await runSql("/tmp/project", "slow-mysql", "SHOW DATABASES", {
      execFileImpl: sqlStub.impl
    });
    expect(sqlStub.getCalls()).toBe(1);
    expect(sqlRes.ok).toBe(false);

    const enoentStub = fakeExecFile([{ error: { code: "ENOENT" } }]);
    await expect(testConnection("/tmp/project", "slow-mysql", enoentStub.impl)).rejects.toBeInstanceOf(KtxCliError);
    expect(enoentStub.getCalls()).toBe(1);
  });
});
