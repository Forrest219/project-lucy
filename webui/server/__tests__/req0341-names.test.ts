import { describe, expect, it } from "vitest";
import { TOOL_REGISTRY, resolveToolOrAlias, validateToolRegistry } from "../mcp/tool-registry.js";
import { projectToolsListForProfile, translateIncomingToolCall } from "../mcp/tool-profile.js";

// Independently reviewed dispatch inventory. Do not derive from the registry.
const expected = `
data_catalog_list lucy_catalog connection_list:scope=connections kx_catalog:scope=kx
data_schema_get lucy_read_source lucy_freshness:view=freshness_only
data_query_run lucy_query
data_detail_fetch lucy_fetch_detail
data_query_explain lucy_explain_query
data_template_run lucy_certified_route lucy_report_template:view=template
data_session_continue lucy_continue_question
data_session_begin lucy_begin_question
data_handoff_prepare
data_modeling_status
data_modeling_preview
gov_staging_submit
metric_search
metric_get
wiki_search
wiki_get wiki_read
skill_search lucy_skill_search
skill_get lucy_skill_read
gov_semantic_validate sl_validate
gov_connection_tables_apply lucy_ops_connection_tables
gov_semantic_publish ops_semantic_publish
gov_source_semantic_apply lucy_ops_source_import
gov_concept_get lucy_ops_concept_list:view=list lucy_ops_concept_show:view=detail lucy_ops_concept_summary:view=summary
gov_concept_scan lucy_ops_concept_scan
gov_concept_binding_apply lucy_ops_concept_set_canonical:action=set_canonical lucy_ops_concept_reject:action=reject
gov_role_apply
gov_row_policy_apply
gov_role_read
gov_row_policy_read
gov_agent_apply
gov_token_apply
gov_agent_read
gov_token_read
gov_wiki_content_apply
gov_wiki_access_apply
gov_schema_manifest_apply
gov_source_semantic_get
obs_status_get lucy_ops_runtime_status:scope=runtime lucy_ops_publish_status:scope=publish lucy_ops_connection_status:scope=connections
obs_inventory_list lucy_ops_semantic_inventory:scope=semantic lucy_ops_skill_inventory:scope=skill
obs_wiki_inventory_list lucy_ops_wiki_inventory
obs_diagnose_run lucy_ops_diagnose`.trim().split("\n").map(line => line.split(" "));
describe("REQ-0341 dispatch contract", () => {
  it("matches the complete independent inventory in both directions", () => {
    expect(TOOL_REGISTRY.map(t => t.canonicalName).sort()).toEqual(expected.map(([n]) => n).sort());
    const published = expected.flatMap(([, ...choices]) => choices.map(choice => choice.split(":")[0]));
    const compatibility = ["discover_data","dictionary_search","entity_details","lucy_metric_search",
      "lucy_metric_read","wiki_search","ops_role_apply","ops_row_policy_apply","ops_role_read","ops_row_policy_read",
      "ops_agent_apply","ops_token_issue","ops_agent_read","ops_token_read"];
    expect(TOOL_REGISTRY.flatMap(t=>t.legacyAliases.map(a=>a.alias)).sort()).toEqual([...published,...compatibility].sort());
    for (const [name, ...choices] of expected) {
      for (const choice of choices.length ? choices : [name]) {
        const [handler, lock] = choice.split(":");
        const [key,value] = lock?.split("=") ?? [];
        expect(translateIncomingToolCall(name, key ? { [key]: value } : {})).toMatchObject({ok:true, executionToolName: handler});
        expect(resolveToolOrAlias(handler)?.entry.canonicalName).toBe(name);
        if (key) expect(translateIncomingToolCall(handler, { [key]: "wrong" }).ok).toBe(false);
      }
    }
  });
  it("rejects duplicate, cross-binding, missing target and lost lock without mutating live bindings", () => {
    const [a,b,...rest] = TOOL_REGISTRY;
    expect(validateToolRegistry([...TOOL_REGISTRY,{...a, capabilityId:"unbound", canonicalName:"unbound",
      minLegacyGrant:["unbound"], legacyAliases:[]}]).ok).toBe(false);
    expect(validateToolRegistry([a,...rest]).ok).toBe(false);
    for (const mutation of [
      {legacyAliases:[...b.legacyAliases,b.legacyAliases[0]]},
      {legacyAliases:[...b.legacyAliases,{alias:a.canonicalName}]},
      {minLegacyGrant:["unpublished"]},
      {legacyAliases:[...b.legacyAliases,{alias:"lucy_unwired"}]},
      {legacyAliases:b.legacyAliases.map(x=>({...x,lockedView:undefined}))}
    ]) expect(validateToolRegistry([a,{...b,...mutation},...rest]).ok).toBe(false);
    expect(validateToolRegistry().ok).toBe(true);
  });
  it("keeps the explicit publisher grant distinct from every callable tool", () => {
    const grant = "data_modeling_publisher";
    const submit = TOOL_REGISTRY.find(e => e.canonicalName === "gov_staging_submit")!;
    expect(submit.minLegacyGrant).toEqual([grant]);
    expect(resolveToolOrAlias(grant)).toBeUndefined();
    expect(validateToolRegistry([...TOOL_REGISTRY]).ok).toBe(true);
    const mutate = (name: string, grants: string[]) => validateToolRegistry(TOOL_REGISTRY.map(
      e => e.canonicalName === name ? {...e, minLegacyGrant: grants} : e
    )).ok;
    expect(mutate("data_modeling_status", [grant])).toBe(false);
    expect(mutate(submit.canonicalName, ["data_modeling_status"])).toBe(false);
    expect(mutate(submit.canonicalName, [])).toBe(false);
    expect(mutate(submit.canonicalName, [grant, "data_modeling_status"])).toBe(false);
    expect(mutate(submit.canonicalName, ["unpublished"])).toBe(false);
  });
  it("rejects ambiguous, malformed and freshness-only batches", () => {
    const schema = projectToolsListForProfile([{name:"lucy_read_source"}],"canonical")[0].inputSchema!;
    for (const keyword of ["allOf","anyOf","oneOf"]) expect(schema).not.toHaveProperty(keyword);
    expect(schema).toMatchObject({then:{properties:{sourceName:false,view:false}},else:{required:["sourceName"]}});
    for (const args of [{sources:["a"],sourceName:"b"},{sources:[null]},{sources:[" "]},
      {sources:["a"],view:"freshness_only"},{sources:["a"],source_names:["b"]}]) {
      expect(translateIncomingToolCall("data_schema_get",args).ok).toBe(false);
    }
  });
  it("does not promote call-only aliases or widen a freshness-only grant", () => {
    for (const [handler, name, scope] of [["lucy_ops_publish_status","obs_status_get","publish"],
      ["lucy_ops_skill_inventory","obs_inventory_list","skill"],["kx_catalog","data_catalog_list","kx"]]) {
      expect(projectToolsListForProfile([{name:handler}], "canonical")[0]).toMatchObject({
        name, inputSchema:{required:["scope"],properties:{scope:{enum:[scope]}}}
      });
      expect(translateIncomingToolCall(name,{scope})).toEqual({
        ok:true, isCanonicalInput:true, canonicalName:name, executionToolName:handler, executionArgs:{}
      });
    }
    for (const p of ["canonical","legacy"] as const) {
      expect(projectToolsListForProfile([{name:"lucy_metric_read"}],p)).toEqual([]);
    }
    expect(projectToolsListForProfile([{name:"connection_list"}],"canonical")[0]).toMatchObject({
      name:"data_catalog_list",inputSchema:{required:["scope"],properties:{scope:{enum:["connections"]}}}
    });
    expect(projectToolsListForProfile([{name:"lucy_freshness"}],"canonical")[0]).toMatchObject({
      name:"data_schema_get",inputSchema:{required:["view"],properties:{view:{enum:["freshness_only"]}}}
    });
  });
});
