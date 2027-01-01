import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createUdsIpcClient, createUdsIpcServer } from "../ipc/uds-provider.js";
import { opsOk } from "../ops/ops-envelope.js";
import { createSnapshotOpsAuthority } from "../ops/ops-tools.js";
import { hashRequestBearer } from "../proxy/identity.js";
import {
  createControlToolHandlers,
  forwardControlTool,
  INVOKE_CONTROL_TOOL,
  type ControlToolAuthorityResolution
} from "./control-tool-channel.js";

async function withPeer(
  deps: Parameters<typeof createControlToolHandlers>[0],
  run: (client: ReturnType<typeof createUdsIpcClient>) => Promise<void>
) {
  const directory = await mkdtemp("/tmp/lucy-control-tool-");
  const socketPath = join(directory, "control.sock");
  try {
    const server = await createUdsIpcServer({ socketPath, handlers: createControlToolHandlers(deps) });
    try {
      await run(createUdsIpcClient({ socketPath }));
    } finally {
      await server.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const tokenHash = hashRequestBearer("Bearer local-test-credential")!;
const projectRoot = "/internal/lucy";
const read = { toolName: "lucy_ops_concept_list", userId: "a", tokenHash, args: {}, projectRoot };
const write = {
  ...read, toolName: "lucy_ops_connection_tables",
  args: { idempotency_key: "stable-original-key", targets: [] }
};

describe("private control tool forwarding", () => {
  it("rechecks current identity and refuses writes on the read-only test runtime", async () => {
    let owner: string | null = "a";
    const authenticate = vi.fn(async () => owner);
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    await withPeer({ projectRoot, excludeWrites: true, authenticate, dispatch }, async (client) => {
      const forward = forwardControlTool(client);
      await expect(forward(read)).resolves.toEqual(opsOk({ entries: [] }));
      expect(authenticate).toHaveBeenCalledWith(tokenHash);
      expect(dispatch).toHaveBeenCalledWith({
        toolName: read.toolName, userId: "a", projectRoot, args: {},
        signal: expect.any(AbortSignal)
      });
      await expect(forward({ ...read, userId: "another" })).resolves.toMatchObject({ error: { code: "ops_actor_unconfirmed" } });
      owner = null;
      await expect(forward(read)).resolves.toMatchObject({ error: { code: "ops_actor_unconfirmed" } });
      owner = "a";
      await expect(forward(write)).resolves.toMatchObject({ error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE", detail: { retryable: true, idempotency_key: "stable-original-key" }
      } });
      await expect(client.call(INVOKE_CONTROL_TOOL, read)).resolves.toMatchObject({ error: { code: "ops_actor_unconfirmed" } });
      expect(dispatch).toHaveBeenCalledTimes(1);
    });
  });

  it("retains the IPC caller's original idempotency key on ambiguous transport failure", async () => {
    const call = vi.fn(async () => { throw new Error("private diagnostic detail"); });
    const result = await forwardControlTool({ call })(write);
    expect(result).toMatchObject({ error: {
      code: "ACCESS_CONTROL_WRITER_UNAVAILABLE", detail: { idempotency_key: "stable-original-key", retryable: true }
    } });
    expect(JSON.stringify(result)).not.toContain("private diagnostic detail");
    expect(call).toHaveBeenCalledWith(INVOKE_CONTROL_TOOL, {
      toolName: write.toolName, userId: "a", tokenHash, args: write.args
    });
  });

  it("private UDS lost-reply after sole-writer dispatch: retry keeps original key and does not double-commit", async () => {
    let dropNextWriteReply = true;
    let commits = 0;
    const receipts = new Map<string, { attempt: number; payload: ReturnType<typeof opsOk> }>();
    const authenticate = vi.fn(async () => "a");
    const dispatch = vi.fn(async (invocation) => {
      const key = typeof invocation.args.idempotency_key === "string"
        ? invocation.args.idempotency_key
        : "";
      const prior = receipts.get(key);
      if (prior) {
        return {
          ...prior.payload,
          data: { ...(prior.payload as { data: Record<string, unknown> }).data, replayed: true, attempt: prior.attempt }
        };
      }
      commits += 1;
      const payload = opsOk({
        operation_state: "succeeded",
        succeeded: 1,
        persisted: true,
        runtimeAck: true,
        operationId: key,
        attempt: commits
      });
      receipts.set(key, { attempt: commits, payload });
      return payload;
    });

    const directory = await mkdtemp("/tmp/lucy-control-tool-uds-drop-");
    const socketPath = join(directory, "control.sock");
    try {
      const server = await createUdsIpcServer({
        socketPath,
        shouldDropSuccessfulReply: ({ method, params }) => {
          if (!dropNextWriteReply || method !== INVOKE_CONTROL_TOOL) return false;
          if (!params || typeof params !== "object" || Array.isArray(params)) return false;
          const args = (params as { args?: unknown }).args;
          if (!args || typeof args !== "object" || Array.isArray(args)) return false;
          if ((args as { dry_run?: unknown }).dry_run === true) return false;
          dropNextWriteReply = false;
          return true;
        },
        handlers: createControlToolHandlers({
          projectRoot,
          excludeWrites: false,
          authenticate,
          dispatch
        })
      });
      try {
        const forward = forwardControlTool(createUdsIpcClient({ socketPath, timeoutMs: 5_000 }));
        const lost = await forward(write);
        expect(lost).toMatchObject({
          error: {
            code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
            detail: { retryable: true, idempotency_key: "stable-original-key" }
          }
        });
        expect(commits).toBe(1);
        expect(dispatch).toHaveBeenCalledTimes(1);

        const retry = await forward(write);
        expect(retry).toMatchObject({
          ok: true,
          data: {
            operation_state: "succeeded",
            replayed: true,
            persisted: true,
            runtimeAck: true,
            operationId: "stable-original-key",
            attempt: 1
          }
        });
        expect(commits).toBe(1);
        expect(dispatch).toHaveBeenCalledTimes(2);
      } finally {
        await server.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("snapshot authority path (REQ-0171 T08)", () => {
  const SNAPSHOT = `roles:
  ops_writer:
    allow:
      ops:
        - tools:
            - lucy_ops_connection_tables
          asset_kinds:
            - governance
users:
  - id: a
    enabled: true
    roles:
      - ops_writer
    tokens:
      - value: local-test-credential
defaults:
  deny_tools: []
`;

  // 直接调用控制面侧 handler：权威分支的行为覆盖不依赖真实 UDS 传输
  // （传输与旧 authenticate 链路的事实在上面的 withPeer 用例中已有覆盖）。
  function handlerFor(deps: Parameters<typeof createControlToolHandlers>[0]) {
    const handlers = createControlToolHandlers(deps);
    return handlers[INVOKE_CONTROL_TOOL];
  }

  const context = { id: "req-1", method: INVOKE_CONTROL_TOOL, signal: new AbortController().signal };
  // 直接调 handler：载荷必须恰为 `{ toolName, userId, tokenHash, args }`（多余键被拒）。
  const readPayload = { toolName: read.toolName, userId: "a", tokenHash, args: {} };
  const writePayload = {
    toolName: write.toolName,
    userId: "a",
    tokenHash,
    args: write.args
  };

  it("同一快照解析身份与授权：dispatch 收到带 authority 的调用，IPC 载荷不含权威字段", async () => {
    let resolution: ControlToolAuthorityResolution = {
      ok: true,
      userId: "a",
      authority: createSnapshotOpsAuthority({ raw: SNAPSHOT, revokedTokenHashes: [] }),
      writeActiveProof: true
    };
    const resolve = vi.fn(async () => resolution);
    const authenticate = vi.fn(async () => {
      throw new Error("legacy path must not be used when authority is supplied");
    });
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const handler = handlerFor({ projectRoot, excludeWrites: false, authenticate, authority: resolve, dispatch });
    await expect(handler({ ...readPayload }, context)).resolves.toEqual(opsOk({ entries: [] }));
    expect(resolve).toHaveBeenCalledWith(tokenHash);
    expect(authenticate).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({
      toolName: read.toolName,
      userId: "a",
      projectRoot,
      args: {},
      signal: context.signal,
      authority: (resolution as { ok: true; authority: unknown }).authority
    });
    // IPC 载荷拒绝外部权威字段（不扩工具可见面）。
    await expect(handler({ ...readPayload, authority: {} }, context)).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("limits writes to the profile's registered tools while keeping authorized reads available", async () => {
    const authority = createSnapshotOpsAuthority({ raw: SNAPSHOT, revokedTokenHashes: [] });
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const handler = handlerFor({
      projectRoot, excludeWrites: false, writeTools: new Set([write.toolName]),
      authenticate: async () => "a",
      authority: async () => ({ ok: true, userId: "a", authority, writeActiveProof: true }),
      dispatch
    });
    await expect(handler(writePayload, context)).resolves.toMatchObject({ ok: true });
    await expect(handler(readPayload, context)).resolves.toMatchObject({ ok: true });
    await expect(handler({ ...writePayload, toolName: "lucy_ops_concept_reject" }, context)).resolves.toMatchObject({
      error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE" }
    });
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("身份不匹配 / 撤销 / 权威不可用的分支语义", async () => {
    let resolution: ControlToolAuthorityResolution = {
      ok: true,
      userId: "a",
      authority: createSnapshotOpsAuthority({ raw: SNAPSHOT, revokedTokenHashes: [] }),
      writeActiveProof: true
    };
    const resolve = vi.fn(async () => resolution);
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const handler = handlerFor({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => "a",
      authority: resolve,
      dispatch
    });
    // 快照身份与调用声称不一致 → unconfirmed，不 dispatch。
    await expect(handler({ ...readPayload, userId: "another" }, context)).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    // 快照判定身份无效（token 吊销 / 未知）→ unconfirmed。
    resolution = { ok: false, reason: "unconfirmed" };
    await expect(handler({ ...readPayload }, context)).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    // 权威不可用 → fail closed，可重试；写保留原幂等键。
    resolution = { ok: false, reason: "unavailable" };
    await expect(handler({ ...writePayload }, context)).resolves.toMatchObject({
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: "stable-original-key" }
      }
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("权威路径同样保留只读实验镜像的写阻断", async () => {
    const resolution: ControlToolAuthorityResolution = {
      ok: true,
      userId: "a",
      authority: createSnapshotOpsAuthority({ raw: SNAPSHOT, revokedTokenHashes: [] }),
      writeActiveProof: true
    };
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const handler = handlerFor({
      projectRoot,
      excludeWrites: true,
      authenticate: async () => "a",
      authority: async () => resolution,
      dispatch
    });
    await expect(handler({ ...readPayload }, context)).resolves.toEqual(opsOk({ entries: [] }));
    await expect(handler({ ...writePayload }, context)).resolves.toMatchObject({
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: "stable-original-key" }
      }
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("精确活跃证明缺失 → 只阻断写（写不可用可重试），授权读照常 dispatch", async () => {
    let writeActiveProof = false;
    const resolution = (): ControlToolAuthorityResolution => ({
      ok: true,
      userId: "a",
      authority: createSnapshotOpsAuthority({ raw: SNAPSHOT, revokedTokenHashes: [] }),
      writeActiveProof
    });
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const handler = handlerFor({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => "a",
      authority: async () => resolution(),
      dispatch
    });
    // 证明缺失：读路径不受影响，写被阻断并可带原幂等键重试。
    await expect(handler({ ...readPayload }, context)).resolves.toEqual(opsOk({ entries: [] }));
    await expect(handler({ ...writePayload }, context)).resolves.toMatchObject({
      error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE", detail: { retryable: true, idempotency_key: "stable-original-key" } }
    });
    expect(dispatch).toHaveBeenCalledTimes(1);
    // 证明在场：写照常 dispatch（只读实验镜像的 excludeWrites 阻断另有上一条覆盖）。
    writeActiveProof = true;
    await expect(handler({ ...writePayload }, context)).resolves.toEqual(opsOk({ entries: [] }));
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("权威解析自身抛错 → fail closed（可重试），不回落 legacy authenticate", async () => {
    const authenticate = vi.fn(async () => "a");
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const handler = handlerFor({
      projectRoot,
      excludeWrites: false,
      authenticate,
      authority: async () => {
        throw new Error("authority backend lost");
      },
      dispatch
    });
    await expect(handler({ ...readPayload }, context)).resolves.toMatchObject({
      error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE", detail: { retryable: true } }
    });
    expect(authenticate).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("REQ-0228 A1.2 L3 探针的控制面不可用码", () => {
  const probe = { ...read, toolName: "lucy_ops_runtime_status" };

  it("传输丢失 → 探针得到稳定码 control_plane_unavailable（可重试，非 forbidden、非空数据）；写工具码不变", async () => {
    const broken = forwardControlTool({ call: async () => { throw new Error("socket closed"); } });
    await expect(broken(probe)).resolves.toEqual({
      ok: false,
      error: { code: "control_plane_unavailable", message: expect.any(String), detail: { retryable: true } }
    });
    await expect(broken(write)).resolves.toMatchObject({ error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE" } });
    // 概念只读工具不改（既有基线）。
    await expect(broken(read)).resolves.toMatchObject({ error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE" } });
  });

  it("控制面侧权威不可用 → 探针同样返回 control_plane_unavailable；其它分支不变", async () => {
    const authority = vi.fn(async (): Promise<ControlToolAuthorityResolution> => ({ ok: false, reason: "unavailable" }));
    const dispatch = vi.fn(async () => opsOk({}));
    await withPeer({ projectRoot, excludeWrites: false, authenticate: async () => "a", authority, dispatch }, async (client) => {
      const forward = forwardControlTool(client);
      await expect(forward(probe)).resolves.toMatchObject({ error: { code: "control_plane_unavailable", detail: { retryable: true } } });
      await expect(forward(read)).resolves.toMatchObject({ error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE" } });
      expect(dispatch).not.toHaveBeenCalled();
    });
  });
});

describe("REQ-0375 v0.5 profile / signal 控制通道", () => {
  const prepare = {
    ...read,
    toolName: "gov_config_prepare",
    args: { intent: "review", targets: [{ kind: "wiki", wiki_key: "sales/refund.md" }] }
  };

  it("只为准备和作者预览保留执行预算，提交仍使用原通道时限", async () => {
    const call = vi.fn(async () => opsOk({}));
    const invoke = forwardControlTool({ call });
    await invoke(prepare);
    await invoke({ ...write, args: { dry_run: true } });
    await invoke(write);
    expect(call).toHaveBeenNthCalledWith(1, INVOKE_CONTROL_TOOL, expect.anything(), expect.objectContaining({ timeoutMs: 11000 }));
    expect(call).toHaveBeenNthCalledWith(2, INVOKE_CONTROL_TOOL, expect.anything(), expect.objectContaining({ timeoutMs: 6000 }));
    expect(call).toHaveBeenNthCalledWith(3, INVOKE_CONTROL_TOOL, expect.anything());
  });

  it("外部取消信号与真实 profile 经 IPC 传递到 dispatch；信号不进序列化载荷", async () => {
    const controller = new AbortController();
    let seen: Record<string, unknown> | undefined;
    const call = vi.fn(async (method: string, payload: unknown, options?: { signal?: AbortSignal }) => {
      expect(method).toBe(INVOKE_CONTROL_TOOL);
      seen = payload as Record<string, unknown>;
      expect(options?.signal).toBe(controller.signal);
      return opsOk({ entries: [] });
    });
    const forward = forwardControlTool({ call });
    await expect(forward({ ...read, profile: "legacy", signal: controller.signal })).resolves.toEqual(opsOk({ entries: [] }));
    expect(seen).toEqual({ toolName: read.toolName, userId: "a", tokenHash, args: {}, profile: "legacy" });
    expect(Object.hasOwn(seen!, "signal")).toBe(false);
  });

  it("控制面 handler 校验 profile 白名单并把 signal/profile 传给 dispatch；伪造身份仍被拒", async () => {
    const dispatch = vi.fn(async () => opsOk({ entries: [] }));
    const secured = createControlToolHandlers({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => "a",
      dispatch
    })[INVOKE_CONTROL_TOOL];
    const readPayload = { toolName: read.toolName, userId: "a", tokenHash, args: {} };
    const signal = new AbortController().signal;
    const context = { id: "req-profile", method: INVOKE_CONTROL_TOOL, signal };
    await expect(secured({ ...readPayload, profile: "legacy" }, context)).resolves.toEqual(opsOk({ entries: [] }));
    expect(dispatch).toHaveBeenCalledWith({
      toolName: read.toolName,
      userId: "a",
      projectRoot,
      args: {},
      signal,
      profile: "legacy"
    });
    dispatch.mockClear();
    await expect(secured({ ...readPayload, profile: "bogus" }, context)).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    await expect(secured({ ...readPayload, profile: "legacy", userId: "other" }, context)).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    await expect(secured({ ...readPayload, profile: "legacy", signal }, context)).resolves.toMatchObject({
      error: { code: "ops_actor_unconfirmed" }
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("外部取消跨越 UDS 中止控制面执行并禁止新建计划（只读准备返回 control_plane_unavailable）", async () => {
    const directory = await mkdtemp("/tmp/lucy-control-tool-cancel-");
    const socketPath = join(directory, "control.sock");
    let seenSignal: AbortSignal | undefined;
    const dispatch = vi.fn(async (invocation: { signal?: AbortSignal }) => {
      seenSignal = invocation.signal;
      await new Promise<void>((resolve) => {
        if (invocation.signal?.aborted) return resolve();
        invocation.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      return opsOk({ never: true });
    });
    try {
      const server = await createUdsIpcServer({
        socketPath,
        handlers: createControlToolHandlers({
          projectRoot,
          excludeWrites: false,
          authenticate: async () => "a",
          dispatch
        })
      });
      try {
        const forward = forwardControlTool(createUdsIpcClient({ socketPath, timeoutMs: 5_000 }));
        const controller = new AbortController();
        const pending = forward({ ...prepare, profile: "legacy", signal: controller.signal });
        for (let i = 0; i < 200 && seenSignal === undefined; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        expect(seenSignal).toBeInstanceOf(AbortSignal);
        expect(seenSignal!.aborted).toBe(false);
        controller.abort();
        await expect(pending).resolves.toMatchObject({
          error: { code: "control_plane_unavailable", detail: { retryable: true } }
        });
        for (let i = 0; i < 200 && seenSignal!.aborted === false; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        expect(seenSignal!.aborted).toBe(true);
        expect(dispatch).toHaveBeenCalledTimes(1);
      } finally {
        await server.close();
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("已取消的调用不再启动 IPC/执行；只读准备与探针返回 control_plane_unavailable（不提示写幂等键）", async () => {
    const call = vi.fn(async () => {
      throw new Error("must not be called");
    });
    const forward = forwardControlTool({ call });
    const controller = new AbortController();
    controller.abort();
    await expect(forward({ ...prepare, profile: "legacy", signal: controller.signal })).resolves.toEqual({
      ok: false,
      error: {
        code: "control_plane_unavailable",
        message: expect.any(String),
        detail: { retryable: true }
      }
    });
    await expect(forward({ ...write, signal: controller.signal })).resolves.toMatchObject({
      error: {
        code: "ACCESS_CONTROL_WRITER_UNAVAILABLE",
        detail: { retryable: true, idempotency_key: "stable-original-key" }
      }
    });
    expect(call).not.toHaveBeenCalled();
    // 控制面侧已取消同样不 dispatch；只读准备不报写者码。
    const dispatch = vi.fn(async () => opsOk({}));
    const handler = createControlToolHandlers({
      projectRoot,
      excludeWrites: false,
      authenticate: async () => "a",
      dispatch
    })[INVOKE_CONTROL_TOOL];
    await expect(handler(
      { toolName: prepare.toolName, userId: "a", tokenHash, args: prepare.args, profile: "canonical" },
      { id: "req-cancelled", method: INVOKE_CONTROL_TOOL, signal: controller.signal }
    )).resolves.toMatchObject({
      error: { code: "control_plane_unavailable", detail: { retryable: true } }
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("只读准备 IPC 传输失败返回 control_plane_unavailable；写工具码与探针基线不变", async () => {
    const broken = forwardControlTool({ call: async () => { throw new Error("socket closed"); } });
    await expect(broken(prepare)).resolves.toEqual({
      ok: false,
      error: { code: "control_plane_unavailable", message: expect.any(String), detail: { retryable: true } }
    });
    const result = await broken(prepare);
    expect(JSON.stringify(result)).not.toContain("idempotency_key");
    await expect(broken(write)).resolves.toMatchObject({
      error: { code: "ACCESS_CONTROL_WRITER_UNAVAILABLE", detail: { retryable: true, idempotency_key: "stable-original-key" } }
    });
  });
});
