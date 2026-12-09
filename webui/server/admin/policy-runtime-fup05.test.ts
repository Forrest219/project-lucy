import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readMcpProxyCircuitOpen } from "./policy-runtime.js";

describe("RWD-FUP-05 policy-runtime MCP circuit", () => {
  it("reports circuit open from the supervisor state file", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "fup05-pr-"));
    await mkdir(path.join(root, ".ktx-ui", "supervisor"), { recursive: true });
    await writeFile(
      path.join(root, ".ktx-ui", "supervisor", "lucy-mcp-proxy.state.json"),
      JSON.stringify({ phase: "circuit-open", circuit: { open: true } })
    );
    expect(await readMcpProxyCircuitOpen(root)).toBe(true);
  });

  it("reports closed when the state file is missing", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "fup05-pr-"));
    expect(await readMcpProxyCircuitOpen(root)).toBe(false);
  });
});
