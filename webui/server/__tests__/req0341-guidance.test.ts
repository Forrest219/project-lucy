import { expect, it } from "vitest";
import { ToolGuidance } from "../mcp/tool-guidance.js";
import { resolveRequestToolProfile, bindSessionToolProfile, translateIncomingToolCall } from "../mcp/tool-profile.js";

it("pinned defaults, explicit initialization and session lock have distinct precedence", () => {
  expect(resolveRequestToolProfile(null,undefined,"legacy")).toEqual({ok:true,profile:"legacy"});
  expect(resolveRequestToolProfile(null,"canonical","legacy")).toEqual({ok:true,profile:"canonical"});
  bindSessionToolProfile("test-341","legacy");
  expect(resolveRequestToolProfile("test-341","canonical").ok).toBe(false);
  expect(resolveRequestToolProfile("test-341",undefined,"canonical")).toEqual({ok:true,profile:"legacy"});
});
it("keeps merged views distinct, checks reverse dispatch and invalidates stale guidance", () => {
  let live = true;
  const g = new ToolGuidance("canonical",new Set(["lucy_freshness","lucy_query"]),["data_schema_get"],()=>live);
  expect(g.names(["lucy_read_source","lucy_query","unpublished"])).toEqual([]);
  const call = g.suggest("lucy_freshness",{sourceName:"lucy_query"})!;
  expect(call).toEqual({tool:"data_schema_get", arguments:{view:"freshness_only",sourceName:"lucy_query"}});
  expect(translateIncomingToolCall(call.tool,call.arguments)).toMatchObject({executionToolName:"lucy_freshness"});
  expect(g.text("Use lucy_freshness.")).toContain("data_schema_get (view=freshness_only)");
  expect(g.suggest("lucy_freshness",{view:"definition"})).toBeUndefined();
  expect(g.bridge()).not.toContain("lucy_read_source");
  live=false;
  expect(g.suggest("lucy_freshness")).toBeUndefined();
});
it("keeps legacy calls usable and removes unknown and call-only recommendations", () => {
  const legacy = new ToolGuidance("legacy",new Set(["lucy_read_source","metric_get","lucy_metric_read"]));
  expect(legacy.text("Use data_schema_get")).toBe("Use lucy_read_source");
  expect(legacy.bridge()).toBe("");
  expect(legacy.suggest("lucy_metric_read")).toBeUndefined();
  for (const grants of [[],["lucy_metric_read"],["lucy_fake"],["lucy_read_source"],["lucy_freshness"]]) {
    const g = new ToolGuidance("canonical",new Set(grants));
    expect(g.bridge().split("\n")).toHaveLength(1);
    expect(g.bridge().split(/\s+/).length).toBeLessThanOrEqual(80);
    expect(g.bridge()).not.toMatch(/lucy_(fake|metric_read)/);
    const def = {name:"test",inputSchema:{properties:{source:{description:"Call lucy_"+"query",default:"lucy_query"}}}};
    const wire = g.descriptions([def]);
    expect(wire[0].inputSchema).toMatchObject({properties:{source:{description:"Call a tool listed in tools/list",default:"lucy_query"}}});
    expect(def.inputSchema.properties.source.description).toBe("Call lucy_query");
  }
});

it("checks already rendered guidance at the HTTP send boundary and permits a fresh request after restoration", async () => {
  const { createServer } = await import("node:http");
  const barrier = await import("../proxy/authorization-barrier.js");
  const state = await import("../runtime/authorization-write-liveness.js");
  const operationId = "req0341-send";
  const rendered: string[] = [];
  const server = createServer((req, res) => {
    const subjectId = req.url === "/other" ? "other-reader" : "reader";
    const ref = { subjectId, tool: "lucy_freshness", sourceKey: "c|shop|orders|shop.orders", rowGrantRef: "all" };
    const handle = barrier.beginGuardedRequest({ userId: subjectId, tokenHashPrefix: subjectId },
      res, barrier.currentAuthorizationSequence());
    barrier.runWithBarrier(handle, () => {
      barrier.bindMcpAuthorizationRefs([ref]);
      const guidance = new ToolGuidance("canonical", new Set([ref.tool]), ["data_schema_get"]);
      const body = JSON.stringify({ next: guidance.suggest(ref.tool, { sourceName: "shop.orders" }) });
      rendered.push(body);
      if (req.url === "/revoke") {
        state.putNarrowingGuard({
          schemaVersion: "awl-guard-v1", operationId, writerGeneration: 1,
          versionRef: "v1", policyRef: "p1", effect: "revoke", affected: [ref]
        });
      }
      res.writeHead(200);
      res.end(body);
    });
  });
  try {
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (!addr || typeof addr === "string") throw new Error("no HTTP test port");
    const read = async (path: string) => {
      const response = await fetch(`http://127.0.0.1:${addr.port}/${path}`);
      return { status: response.status, body: await response.text() };
    };
    const allowed = await read("allowed");
    expect(allowed.status).toBe(200);
    expect(JSON.parse(allowed.body).next).toEqual({
      tool: "data_schema_get", arguments: { sourceName: "shop.orders", view: "freshness_only" }
    });
    const denied = await read("revoke");
    expect(rendered[1]).toBe(allowed.body);
    expect(denied.status).toBe(403);
    expect(denied.body).not.toMatch(/shop\.orders|data_schema_get|freshness_only/);
    expect(await read("other")).toEqual(allowed);
    expect(state.releaseNarrowingGuard(operationId, 1)).toBe(true);
    expect(await read("restored")).toEqual(allowed);
  } finally {
    server.closeAllConnections();
    server.close();
    state.resetAuthorizationWriteLivenessForTests();
  }
});
