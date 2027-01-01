/**
 * 测试专用作者引擎夹具：模拟确定性 TS 执行器的成功/延迟/阻塞/失败/崩溃行为。
 * 仅由 authoring-pool.test.ts 通过测试接缝注入 worker。
 */

interface FixtureInput {
  intent?: string;
  target?: Record<string, unknown>;
  materials?: { mode?: string; ms?: number; code?: string; secret?: string } & Record<string, unknown>;
  candidate?: unknown;
}

function busyWait(ms: number): void {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    /* spin: worker termination interrupts the JS loop */
  }
}

export function executeAuthoring(input: FixtureInput): Record<string, unknown> {
  const mode = input?.materials?.mode ?? "echo";
  if (mode === "hang") {
    busyWait(Number(input?.materials?.ms) > 0 ? Number(input.materials?.ms) : 5_000);
    return { status: "unavailable" };
  }
  if (mode === "delay") {
    busyWait(Number(input?.materials?.ms) > 0 ? Number(input.materials?.ms) : 100);
    return { status: "ready", delayed: true, echo: input };
  }
  if (mode === "fail") {
    const error = new Error("SECRET_BODY_TOKEN") as Error & { code?: string };
    if (typeof input?.materials?.code === "string") error.code = input.materials.code;
    throw error;
  }
  if (mode === "crash") {
    process.exit(7);
  }
  return {
    status: "ready",
    revision: authorRevision(),
    rules_digest: rulesDigest(),
    tmpDir: process.env.TMPDIR ?? null,
    echo: input
  };
}

export function authorRevision(): string {
  return "fixture-revision";
}

export function rulesDigest(): string {
  return "fixture-rules-digest";
}
