import { expect, it } from "vitest";
import { applyRoleActions, editableActions } from "./delegatedRoleActions";
import { rolePermissionDraftHash, type RolePermissionDraft } from "./rolePermissionDraft";
import { normalizeOpsGrant } from "../../server/ops/ops-grants";

it("adds only the requested action to a new role and keeps reads independent", () => {
  const grants = applyRoleActions([], ["gov_role_apply/update","gov_agent_read/read"]);
  expect(grants).toHaveLength(2);
  expect(grants.every(g => normalizeOpsGrant(g).ok)).toBe(true);
  expect(grants.flatMap(editableActions)).toEqual(["gov_agent_read/read","gov_role_apply/update"]);
  expect(() => applyRoleActions([], ["gov_role_apply/delete"])).toThrow();
});
it("does not turn scoped, multi-tool or unrelated grants into blanket grants", () => {
  const original = {tools:["gov_role_apply"],asset_kinds:["governance"],actions:["create","update"]};
  const scoped = {...original, connections:["sales"]};
  const multi = {...original, tools:["gov_role_apply","gov_agent_apply"]};
  const other = {tools:["gov_wiki_content_apply"],asset_kinds:["governance"],wiki_keys:["a"]};
  expect(applyRoleActions([original, scoped, multi, other], ["gov_role_apply/create"]))
    .toEqual([scoped,multi,other,{...original, actions:["create"]}]);
  expect(applyRoleActions([original], [])).toEqual([]);
});
it("invalidates an old preview when an action changes or is explicitly removed", () => {
  const draft: RolePermissionDraft = {roleId:"manager",description:"",scope:{mode:"names",tables:[]},tools:[]};
  expect(new Set([draft,{...draft,assistantActions:[]},{...draft,assistantActions:["gov_role_apply/create"]}]
    .map(rolePermissionDraftHash)).size).toBe(3);
});

it("changes only dedicated publish connections and invalidates the role review", async () => {
  const { withPublicationScope, publicationScope } = await import("./delegatedRoleActions");
  const old = {tools:["lucy_ops_semantic_publish"],asset_kinds:["publish","semantic"],connections:["sales"]};
  const combo = {...old, tools:[...old.tools,"gov_role_apply"]};
  expect(publicationScope(old)).toEqual(["sales"]);
  expect(publicationScope(combo)).toBeNull();
  expect(withPublicationScope([combo,old],[])).toEqual([combo]);
  const added = withPublicationScope([old],["other","people","other"]);
  expect(added[0].connections).toEqual(["other","people"]);
  expect(() => withPublicationScope([old],["*"])).toThrow();
  const base: RolePermissionDraft = {roleId:"manager",description:"",scope:{mode:"names",tables:[]},tools:[]};
  expect(new Set([base,{...base,publishConnections:[]},{...base,publishConnections:["sales"]}]
    .map(rolePermissionDraftHash)).size).toBe(3);
});
