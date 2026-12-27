import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkToolChannelOnly, resetEffectivePolicyForTests } from "../proxy/acl.js";
import { invalidateAccessConfigCache, type Identity } from "../proxy/identity.js";

const ACCESS_YAML = `version: 2
roles:
  catalog_only:
    description: Catalog only (no lucy_query, no wiki, no ops)
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: pub
          names:
            - pub_orders
      tools:
        - lucy_catalog
  query_role:
    description: Query role
    allow:
      connections:
        - warehouse
      tableSelectors:
        - connection: warehouse
          schema: pub
          names:
            - pub_orders
      tools:
        - lucy_catalog
        - lucy_query
  partial_ops_role:
    description: Partial ops role (only set_canonical and runtime probe)
    allow:
      ops:
        - tools:
            - lucy_ops_concept_set_canonical
            - lucy_ops_runtime_status
          asset_kinds:
            - governance
          connections:
            - warehouse
users:
  - id: agent_catalog_only
    role: catalog_only
    enabled: true
  - id: agent_query
    role: query_role
    enabled: true
  - id: agent_partial_ops
    role: partial_ops_role
    enabled: true
  - id: agent_disabled
    role: query_role
    enabled: false
`;

const KTX_YAML = `connections:
  warehouse:
    type: sqlite
    path: ":memory:"
    enabled_tables:
      - pub.pub_orders
`;

const SCHEMA_YAML = `tables:
  pub_orders:
    table: pub.pub_orders
`;

function makeIdentity(userId: string): Identity {
  return {
    userId,
    client: "mcp-test",
    tokenFingerprint: `fp-${userId}`,
    workload: "interactive",
  } as unknown as Identity;
}

describe("REQ-0200: checkToolChannelOnly pre-argument tool & static sub-action channel guard", () => {
  let tmpRoot: string;
  let prevProjectRoot: string | undefined;
  let prevAccessPath: string | undefined;

  beforeEach(async () => {
    prevProjectRoot = process.env.KTX_PROJECT_ROOT;
    prevAccessPath = process.env.LUCY_ACCESS_CONFIG_PATH;
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0200-"));
    const accessPath = path.join(tmpRoot, "webui", "config", "access.yaml");
    await mkdir(path.dirname(accessPath), { recursive: true });
    await mkdir(path.join(tmpRoot, "config", "semantic-layer", "warehouse", "_schema"), { recursive: true });
    await writeFile(accessPath, ACCESS_YAML, "utf8");
    await writeFile(path.join(tmpRoot, "ktx.yaml"), KTX_YAML, "utf8");
    await writeFile(path.join(tmpRoot, "config", "semantic-layer", "warehouse", "_schema", "pub.yaml"), SCHEMA_YAML, "utf8");
    process.env.KTX_PROJECT_ROOT = tmpRoot;
    process.env.LUCY_ACCESS_CONFIG_PATH = accessPath;
    invalidateAccessConfigCache();
    resetEffectivePolicyForTests();
  });

  afterEach(async () => {
    if (prevProjectRoot === undefined) delete process.env.KTX_PROJECT_ROOT;
    else process.env.KTX_PROJECT_ROOT = prevProjectRoot;
    if (prevAccessPath === undefined) delete process.env.LUCY_ACCESS_CONFIG_PATH;
    else process.env.LUCY_ACCESS_CONFIG_PATH = prevAccessPath;
    invalidateAccessConfigCache();
    resetEffectivePolicyForTests();
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it("SC-01/SC-04: denies unauthorized lucy_query before arg validation while allowing granted lucy_catalog & query_role", async () => {
    const denied = await checkToolChannelOnly(makeIdentity("agent_catalog_only"), "lucy_query");
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("tool_forbidden");

    const allowedCatalog = await checkToolChannelOnly(makeIdentity("agent_catalog_only"), "lucy_catalog");
    expect(allowedCatalog.allowed).toBe(true);

    const allowedQuery = await checkToolChannelOnly(makeIdentity("agent_query"), "lucy_query");
    expect(allowedQuery.allowed).toBe(true);
  });

  it("SC-03: preserves AbsoluteDeny, tool_unclassified, and agent_disabled original reasons", async () => {
    const absDeny = await checkToolChannelOnly(makeIdentity("agent_query"), "sql_execution");
    expect(absDeny.allowed).toBe(false);
    expect(absDeny.reason).toBe("tool_absolute_deny:sql_execution");

    const unclassified = await checkToolChannelOnly(makeIdentity("agent_query"), "nonexistent_magic_tool");
    expect(unclassified.allowed).toBe(false);
    expect(unclassified.reason).toBe("tool_unclassified:nonexistent_magic_tool");

    const disabled = await checkToolChannelOnly(makeIdentity("agent_disabled"), "lucy_query");
    expect(disabled.allowed).toBe(false);
    expect(disabled.reason).toBe("agent_disabled");
  });

  it("SC-06: enforces static sub-action channel check before target arg validation", async () => {
    const subActionMap = {
      set_canonical: "lucy_ops_concept_set_canonical",
      reject: "lucy_ops_concept_reject",
    };

    const allowedAction = await checkToolChannelOnly(
      makeIdentity("agent_partial_ops"),
      "lucy_ops_concept_set_canonical",
      { staticActionOrView: "set_canonical", staticSubActionMap: subActionMap }
    );
    expect(allowedAction.allowed).toBe(true);

    const deniedAction = await checkToolChannelOnly(
      makeIdentity("agent_partial_ops"),
      "lucy_ops_concept_set_canonical",
      { staticActionOrView: "reject", staticSubActionMap: subActionMap }
    );
    expect(deniedAction.allowed).toBe(false);
    expect(deniedAction.reason).toMatch(/^ops_not_granted:/);
  });

  it("SC-06 (R1 P1-1): aggregated read-only probe returns granted subset when non-empty and fails closed with ops_not_granted when empty", async () => {
    const probeChannels = [
      "lucy_ops_runtime_status",
      "lucy_ops_publish_status",
      "lucy_ops_connection_status",
    ] as const;

    const partial = await checkToolChannelOnly(
      makeIdentity("agent_partial_ops"),
      "lucy_ops_runtime_status",
      { aggregatedProbeSubChannels: probeChannels }
    );
    expect(partial.allowed).toBe(true);
    expect(partial.grantedSubChannels).toEqual(["lucy_ops_runtime_status"]);
    expect(partial.omittedSubChannels).toEqual([
      "lucy_ops_publish_status",
      "lucy_ops_connection_status",
    ]);

    const emptyGranted = await checkToolChannelOnly(
      makeIdentity("agent_catalog_only"),
      "lucy_ops_runtime_status",
      { aggregatedProbeSubChannels: probeChannels }
    );
    expect(emptyGranted.allowed).toBe(false);
    expect(emptyGranted.reason).toBe("ops_not_granted:lucy_ops_runtime_status");
  });
});
