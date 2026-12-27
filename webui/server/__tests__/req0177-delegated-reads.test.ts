import { describe, it, expect, vi } from "vitest";
import { projectGovernanceRead } from "../ops/delegated-governance.js";
import { normalizeOpsGrant } from "../ops/ops-grants.js";
import { resolveToolOrAlias } from "../mcp/tool-registry.js";
import { translateIncomingToolCall } from "../mcp/tool-profile.js";
import type { AccessConfig } from "../proxy/identity.js";
import { opsToolDescriptors } from "../ops/ops-tools.js";

function fixture(tool: string) {
  const ops = [{ tools: [tool], asset_kinds: ["governance"], actions: ["read"] }];
  const config: AccessConfig = {
    roles: {
      assistant: { allow: { ops } },
      sales: { allow: { connections: ["shop"], tableSelectors: [
        { schema: "sales", names: ["orders"], row_policy: { template: "east", predicates: ["private"] } }
      ] } },
      other: { allow: { connections: ["lucy-ops"] } }
    },
    users: [
      { id: "helper", role: "assistant", tokens: [] },
      { id: "customer", role: "sales", tokens: [
        { label: "private", value: "private", hash: "sha256:" + "a".repeat(64) }
      ] }
    ]
  };
  const ticket = { delegation_id: "d1", revision: 1,
    scope: { role_ids: ["sales"], agent_ids: ["customer"], allowed_row_policy_templates: ["east"] } };
  const reader = {
    current: vi.fn(async () => true), config: async () => config, keys: async () => ["sales", "customer"],
    authorize: vi.fn(async () => [ticket])
  };
  return { reader, config, ticket, run: (args = {}) => projectGovernanceRead("helper", tool.replace(/^ops_/, "gov_"), args, reader) };
}

describe("delegated governance read", () => {
  it.each(["role", "agent", "token", "row_policy"])("canonical and legacy %s are read only", async kind => {
    const tool = "gov_" + kind + "_read";
    const legacy = "ops_" + kind + "_read";
    const { run } = fixture(legacy);
    expect(resolveToolOrAlias("lucy_" + legacy)).toBeUndefined();
    const unknown = fixture(tool);
    unknown.config.roles!.assistant.allow!.ops = [{ tools: ["lucy_" + legacy], asset_kinds: ["governance"] }];
    expect(await unknown.run()).toMatchObject({ ok: false });
    expect(opsToolDescriptors().some(t => t.name === tool)).toBe(true);
    expect(translateIncomingToolCall(legacy, {})).toMatchObject({ executionToolName: tool });
    const result = await run();
    expect(result.ok).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(/private|sha256|confirm_digest|plan_id|aaaaaa/);
    expect(await run({ action: "issue" })).toMatchObject({ ok: false });
    expect(await run({ target_id: "other" })).toMatchObject({ ok: false });
    expect(normalizeOpsGrant({ tools: [legacy], actions: ["revoke"], asset_kinds: ["governance"] }).ok).toBe(false);
  });
  it("checks the authority after the last object, including lists larger than 100", async () => {
    const { reader, run } = fixture("gov_role_read");
    reader.keys = async () => ["sales", ...Array.from({ length: 100 }, (_, i) => "id" + i)];
    expect(await run()).toMatchObject({ ok: true });
    reader.current.mockResolvedValueOnce(false);
    expect(await run()).toMatchObject({ ok: false });
  });
  it("projects legacy and uppercase token records without serializing the source", async () => {
    const { config, run } = fixture("gov_token_read");
    config.users[1].tokens = [{ label: "old", value: "private" }, { label: "new", hash: "A".repeat(64) }];
    const result = await run({ target_id:"customer" });
    expect(result).toMatchObject({ok:true, data:{items:[{tokens:[{status:"configured"},{status:"configured"}]}]}});
    expect(JSON.stringify(result)).not.toMatch(/private|AAAAAA|sha256:/);
  });
  it("rejects changed delegation and disjoint grants before delivery", async () => {
    const { run, reader, config, ticket } = fixture("gov_token_read");
    reader.authorize.mockResolvedValueOnce([ticket]).mockResolvedValueOnce([]);
    expect(await run({ target_id: "customer" })).toMatchObject({ ok: false });
    config.roles!.assistant.allow!.ops = [
      { tools: ["gov_token_read"], asset_kinds: ["wiki"] },
      { tools: ["gov_role_read"], asset_kinds: ["governance"] }
    ];
    expect(await run()).toMatchObject({ ok: false });
  });
  it("withholds impact when one affected identity falls outside the same delegation", async () => {
    const { run, config } = fixture("gov_role_read");
    const args = { view: "impact", target_id: "sales" };
    expect(await run(args)).toMatchObject({ ok: true, data: { items: [{ agent_ids: ["customer"] }] } });
    config.users.push({ id: "hidden", role: "sales", tokens: [] });
    expect(await run(args)).toMatchObject({ ok: false });
  });
  it("rejects mixed high privilege roles and unknown authority", async () => {
    const { run, config, reader } = fixture("gov_agent_read");
    delete config.users[1].role;
    config.users[1].roles = ["sales", "other"];
    expect(await run()).toMatchObject({ ok: false });
    reader.config = async () => { throw new Error("private"); };
    expect(await run()).toMatchObject({ ok: false, error: { code: "ops_authority_unavailable" } });
  });
});
