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
