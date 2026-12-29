import { describe, expect, it, vi } from "vitest";
import { buildSourceGraph, checkSourceEdits } from "../semantic-source-graph";
import { verifySources } from "../semantic-execution-proof";

const manifest = "semantic-layer/db/_schema/dw.yaml";
const overlay = "semantic-layer/db/fact.yaml";
const base = "tables:\n  fact: {table: dw.fact}\n  other: {table: dw.other}\n";
const files = new Map([
  [manifest, Buffer.from(base)],
  [overlay, Buffer.from("name: fact\ngrain: [id]")]
]);
describe("REQ-0363 proposed identities", () => {
  it("rejects new orphans, aliases, ambiguous bases and unresolved joins but admits a repair", () => {
    const edit = (targetPath: string, text: string | null) => checkSourceEdits(files, [{ targetPath, text }]);
    expect(edit(manifest, base.replace("fact:", "renamed:"))).toMatch(/主定义/);
    expect(edit(manifest, base.replace("dw.fact", "dw.x"))).toMatch(/物理映射/);
    expect(edit(manifest.replace("dw", "other"), base)).toMatch(/不唯一/);
    expect(edit(overlay.replace("fact", "alias"), "name: fact\ngrain: [id]")).toMatch(/不唯一/);
    expect(edit(overlay, "name: fact\njoins: [{to: missing}]")).toMatch(/关联目标/);
    expect(edit(overlay, "name: fact\nmeasures: [")).toMatch(/解析/);
    expect(edit(overlay.replace("fact", "other"), "name: other\ntable: dw.fact")).toBeNull();
    expect(edit(overlay.replace("fact", "independent"), "name: independent\nsql: select 1")).toBeNull();
    const old = new Map(files);
    old.delete(manifest);
    expect(checkSourceEdits(old, [{ targetPath: overlay, text: null }])).toBeNull();
    expect(checkSourceEdits(old, [{ targetPath: manifest, text: base }])).toBeNull();
    expect(
      checkSourceEdits(old, [{ targetPath: overlay.replace("fact", "ok"), text: "name: ok\ntable: db.ok" }])
    ).toBeNull();
  });
  it("computes the whole cycle without treating unrelated neighbours as dependencies", () => {
    const cycle = new Map(files);
    cycle.set(overlay, Buffer.from("name: fact\njoins: [{to: other}]"));
    cycle.set(overlay.replace("fact", "other"), Buffer.from("name: other\njoins: [{to: fact}]"));
    expect(buildSourceGraph(cycle).closure("db/other")).toEqual(["db/fact", "db/other"]);
  });
});
const keys = Array.from({ length: 11 }, (_, i) => ["a", "b", "c", "d"][Math.min(i, 3)] + "/s" + i);
const yaml = (name: string) => "name: " + name + "\ntable: dw." + name + "\nmeasures: []";
const tree = new Map(keys.map((k) => ["semantic-layer/" + k + ".yaml", Buffer.from(yaml(k.split("/")[1]))]));
const project = async (_: unknown, { connectionId }: { connectionId: string }) =>
  keys
    .filter((k) => k.startsWith(connectionId + "/"))
    .map((k) => ({ name: k.split("/")[1], yaml: yaml(k.split("/")[1]) }));
const read = async (_: string, args: Record<string, unknown>) => ({
  ok: true as const,
  payload: { sourceName: args.sourceName, yaml: yaml(String(args.sourceName)) }
});
const miss = { ok: false as const, kind: "error" as const, detail: "missing", missingCandidate: true };
describe("REQ-0363 readback and retirement", () => {
  it.each([[0], [5], [10], [3, 9]])(
    "continues through source failure at %s",
    async (...positions: number[]) => {
      const results = await verifySources(
        tree,
        keys,
        [],
        Date.now() + 5000,
        project,
        async (tool, args) =>
          positions.some((i) => keys[i] === args.connectionId + "/" + args.sourceName)
            ? miss
            : read(tool, args),
        () => {}
      );
      expect(Object.values(results).filter((r) => r.status === "confirmed")).toHaveLength(
        11 - positions.length
      );
      for (const index of positions) expect(results[keys[index]].status).toBe("failed");
    }
  );
  it("requires both an absent member and a healthy control on the same connection", async () => {
    const run = (data: Map<string, Buffer>, intent: string[], candidate: boolean) =>
      verifySources(
        data,
        ["d/gone"],
        intent,
        Date.now() + 5000,
        project,
        async (tool, args) =>
          args.sourceName === "gone" ? { ...miss, missingCandidate: candidate } : read(tool, args),
        () => {}
      );
    expect((await run(tree, ["d/gone"], true))["d/gone"].status).toBe("retired");
    expect((await run(tree, [], true))["d/gone"].status).toBe("pending");
    expect((await run(tree, ["d/gone"], false))["d/gone"].status).toBe("pending");
    const dirty = new Map(tree);
    dirty.set("semantic-layer/d/gone.yaml", Buffer.from("name: gone\ngrain: [id]"));
    expect((await run(dirty, ["d/gone"], true))["d/gone"].status).toBe("failed");
    const result = await verifySources(
      new Map(),
      ["d/gone"],
      ["d/gone"],
      Date.now() + 5000,
      async () => [],
      async () => miss,
      () => {}
    );
    expect(result["d/gone"].status).toBe("pending");
  });
  it.each([
    "name: s0\nmeasures: [",
    "name: other",
    "name: s0\ntable: dw.s0\nmeasures: [{name: old, expr: count(*)}]"
  ])("rejects stale or malformed bodies", async (text) => {
    const results = await verifySources(
      tree,
      keys,
      [],
      Date.now() + 5000,
      project,
      async () => ({ ok: true, payload: { sourceName: "s0", yaml: text } }),
      () => {}
    );
    expect(results["a/s0"].status).toBe("failed");
  });
  it("keeps unattempted sources pending on deadline", async () => {
    const results = await verifySources(tree, keys, [], 0, project, read, () => {});
    expect(Object.values(results).every((r) => r.status === "pending")).toBe(true);
  });
  it("protects a failed connection and preserves independent ones", async () => {
    const results = await verifySources(
      tree,
      keys,
      [],
      Date.now() + 5000,
      async (p, o) => {
        if (o.connectionId === "d") throw Error("connection invalid");
        return project(p, o);
      },
      read,
      () => {}
    );
    expect(Object.values(results).filter((r) => r.status === "confirmed")).toHaveLength(3);
  });
});

describe("REQ-0363 typed missing-source response", () => {
  it.each([
    "exact",
    "wrong-source",
    "wrong-id",
    "unknown-version",
    "multiple",
    "rpc-error",
    "text-only",
    "http-error"
  ])("checks transport, identity and exact local protocol for %s", async (mode) => {
    const { callUpstreamTool } = await import("../admin/mcp-runtime-reload.js");
    vi.stubEnv("LUCY_EXECUTION_VIEWS", "1");
    vi.stubEnv("LUCY_BUNDLED_KTX_VERSION", mode === "unknown-version" ? "other" : "0.16.0");
    vi.stubEnv("LUCY_PROXY_UPSTREAM_HOST", "127.0.0.1");
    vi.stubEnv("LUCY_PROXY_UPSTREAM_PORT", "7878");
    vi.stubEnv("KTX_MCP_PORT", "7878");
    try {
      const content = {
        type: "text",
        text: 'Semantic-layer source "' + (mode === "wrong-source" ? "other" : "gone") + '" was not found.'
      };
      const envelope = {
        jsonrpc: "2.0",
        id: mode === "wrong-id" ? "old" : "lucy-reload-verify-call",
        ...(mode === "rpc-error"
          ? { error: { message: content.text } }
          : {
              result: {
                isError: mode !== "text-only",
                content: mode === "multiple" ? [content, content] : [content]
              }
            })
      };
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(
            Response.json(
              { jsonrpc: "2.0", id: "lucy-reload-verify-initialize", result: {} },
              { headers: { "mcp-session-id": "test" } }
            )
          )
          .mockResolvedValueOnce(new Response(null, { status: 202 }))
          .mockResolvedValueOnce(Response.json(envelope, { status: mode === "http-error" ? 503 : 200 }))
      );
      const response = await callUpstreamTool("sl_read_source", { connectionId: "d", sourceName: "gone" });
      expect(!response.ok && response.missingCandidate === true).toBe(mode === "exact");
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});
