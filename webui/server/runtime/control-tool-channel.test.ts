import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createUdsIpcClient, createUdsIpcServer } from "../ipc/uds-provider.js";
import { opsOk } from "../ops/ops-envelope.js";
import { hashRequestBearer } from "../proxy/identity.js";
import { createControlToolHandlers, forwardControlTool, INVOKE_CONTROL_TOOL } from "./control-tool-channel.js";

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
      expect(dispatch).toHaveBeenCalledWith({ toolName: read.toolName, userId: "a", projectRoot, args: {} });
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
});
