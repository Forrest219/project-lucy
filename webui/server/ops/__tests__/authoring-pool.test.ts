import { access } from "node:fs/promises";
import os from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTHORING_POOL_QUEUE_LIMIT,
  AUTHORING_POOL_SIZE,
  AUTHORING_PREPARE_EXEC_TIMEOUT_MS,
  AUTHORING_PREPARE_QUEUE_TIMEOUT_MS,
  AUTHORING_PREPARE_TOTAL_BUDGET_MS,
  AUTHORING_PREVIEW_TIMEOUT_MS,
  AUTHORING_WORKER_MAX_OLD_GENERATION_MB,
  AUTHORING_WORKER_MAX_YOUNG_GENERATION_MB,
  AUTHORING_WORKER_TERMINATE_GRACE_MS,
  resetAuthoringPoolForTests,
  runAuthor,
  setAuthoringEngineModuleForTests,
  type AuthorInput
} from "../authoring-pool.js";

function authorInput(
  materials: Record<string, unknown> = {},
  extra: Partial<AuthorInput> = {}
): AuthorInput {
  return {
    intent: "create",
    target: { kind: "semantic" },
    materials,
    ...extra
  } as AuthorInput;
}

beforeEach(async () => {
  await resetAuthoringPoolForTests();
  setAuthoringEngineModuleForTests(
    new URL("./fixtures/authoring-engine-fixture.ts", import.meta.url).href
  );
});

afterEach(async () => {
  await resetAuthoringPoolForTests();
  vi.unstubAllEnvs();
});

describe("authoring-pool", () => {
  it("freezes the Spec pool, queue, memory and time limits", () => {
    expect(AUTHORING_POOL_SIZE).toBe(2);
    expect(AUTHORING_POOL_QUEUE_LIMIT).toBe(16);
    expect(AUTHORING_WORKER_MAX_OLD_GENERATION_MB).toBe(128);
    expect(AUTHORING_WORKER_MAX_YOUNG_GENERATION_MB).toBe(32);
    expect(AUTHORING_PREPARE_QUEUE_TIMEOUT_MS).toBe(2_000);
    expect(AUTHORING_PREPARE_EXEC_TIMEOUT_MS).toBe(5_000);
    expect(AUTHORING_PREPARE_TOTAL_BUDGET_MS).toBe(8_000);
    expect(AUTHORING_PREVIEW_TIMEOUT_MS).toBe(3_000);
    expect(AUTHORING_WORKER_TERMINATE_GRACE_MS).toBe(1_000);
  });

  it("runs the engine in an isolated worker with a per-request temp dir that is cleaned up", async () => {
    const result = (await runAuthor(
      authorInput({ mode: "echo", secret: "SENSITIVE_BODY_TOKEN" })
    )) as unknown as Record<string, unknown>;
    expect(result.status).toBe("ready");
    expect(result.revision).toBe("fixture-revision");
    expect(result.rules_digest).toBe("fixture-rules-digest");
    const echoed = result.echo as Record<string, unknown>;
    expect((echoed.materials as Record<string, unknown>).secret).toBe("SENSITIVE_BODY_TOKEN");

    const tmpDir = result.tmpDir as string;
    expect(typeof tmpDir).toBe("string");
    expect(tmpDir.startsWith(os.tmpdir())).toBe(true);
    expect(tmpDir).toContain("lucy-authoring-");
    await expect(access(tmpDir)).rejects.toThrow();
  });

  it("rejects immediately for an already-aborted signal without producing a result", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(runAuthor(authorInput(), controller.signal)).rejects.toMatchObject({
      code: "ops_authoring_timeout",
      retryable: true
    });
  });

  it("aborts active work, releases the slot and serves the next request on a fresh worker", async () => {
    const controller = new AbortController();
    const running = runAuthor(authorInput({ mode: "hang", ms: 2_000 }), controller.signal);
    await wait(30);
    controller.abort();
    await expect(running).rejects.toMatchObject({ code: "ops_authoring_timeout" });
    await expect(runAuthor(authorInput())).resolves.toMatchObject({ status: "ready" });
  });

  it("times out a non-converging worker and replaces it", async () => {
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "80");
    await expect(runAuthor(authorInput({ mode: "hang", ms: 2_000 }))).rejects.toMatchObject({
      code: "ops_authoring_timeout",
      retryable: true
    });
    vi.stubEnv("LUCY_AUTHORING_EXEC_TIMEOUT_MS", "5000");
    await expect(runAuthor(authorInput())).resolves.toMatchObject({ status: "ready" });
  });

  it("applies the shorter direct-preview budget", async () => {
    vi.stubEnv("LUCY_AUTHORING_PREVIEW_TIMEOUT_MS", "60");
    await expect(
      runAuthor(authorInput({ mode: "hang", ms: 2_000 }, { preview: true }))
    ).rejects.toMatchObject({ code: "ops_authoring_timeout" });
  });

  it("propagates engine error codes without leaking raw error text", async () => {
    await expect(
      runAuthor(authorInput({ mode: "fail", code: "ops_authoring_unavailable" }))
    ).rejects.toMatchObject({ code: "ops_authoring_unavailable" });

    const plain = await runAuthor(authorInput({ mode: "fail" })).catch((error: Error) => error);
    expect(plain).toBeInstanceOf(Error);
    const plainError = plain as Error & { code?: string };
    expect(plainError.code).toBe("ops_authoring_unavailable");
    expect(String(plainError.message)).not.toContain("SECRET_BODY_TOKEN");
  });

  it("recovers after a worker exits unexpectedly", async () => {
    await expect(runAuthor(authorInput({ mode: "crash" }))).rejects.toMatchObject({
      code: "ops_authoring_unavailable"
    });
    await expect(runAuthor(authorInput())).resolves.toMatchObject({ status: "ready" });
  });

  it("caps concurrency at 2 and queue at 16, rejecting overflow with busy", async () => {
    const controllers = Array.from({ length: 18 }, () => new AbortController());
    const active = controllers.slice(0, 2).map((controller) =>
      runAuthor(authorInput({ mode: "delay", ms: 400 }), controller.signal)
    );
    const queued = controllers.slice(2).map((controller) =>
      runAuthor(authorInput({ mode: "delay", ms: 400 }), controller.signal)
    );
    await expect(runAuthor(authorInput())).rejects.toMatchObject({
      code: "ops_authoring_busy",
      retryable: true
    });
    for (const controller of controllers) controller.abort();
    const settled = await Promise.allSettled([...active, ...queued]);
    for (const outcome of settled) expect(outcome.status).toBe("rejected");
    await expect(runAuthor(authorInput())).resolves.toMatchObject({ status: "ready" });
  }, 15_000);

  it("dispatches queued work onto freed slots and returns each caller's own result", async () => {
    const results = (await Promise.all([
      runAuthor(authorInput({ mode: "delay", ms: 80 }, { target: { order: 1 } })),
      runAuthor(authorInput({ mode: "delay", ms: 80 }, { target: { order: 2 } })),
      runAuthor(authorInput({ mode: "delay", ms: 80 }, { target: { order: 3 } }))
    ])) as unknown as Array<Record<string, unknown>>;
    expect(results.map((item) => ((item.echo as { target: { order: number } }).target).order)).toEqual([
      1, 2, 3
    ]);
  }, 10_000);

  it("expires queued work after the queue deadline", async () => {
    vi.stubEnv("LUCY_AUTHORING_QUEUE_TIMEOUT_MS", "40");
    const first = new AbortController();
    const second = new AbortController();
    const holding = [
      runAuthor(authorInput({ mode: "delay", ms: 400 }), first.signal),
      runAuthor(authorInput({ mode: "delay", ms: 400 }), second.signal)
    ];
    const queued = runAuthor(authorInput({ mode: "delay", ms: 50 }));
    await expect(queued).rejects.toMatchObject({ code: "ops_authoring_timeout" });
    first.abort();
    second.abort();
    await Promise.allSettled(holding);
  }, 10_000);
});
