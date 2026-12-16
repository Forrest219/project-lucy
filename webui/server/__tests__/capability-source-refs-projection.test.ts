import { describe, expect, it } from "vitest";
import type { RowGrant } from "../proxy/row-policy.js";
import {
  capabilitySourceRefsFromRoleForTests,
  classicMergedCapabilitySourceRefsForTests,
  mergeCapabilitySourceRefsForTests,
  type EffectiveSource
} from "../proxy/acl.js";

/**
 * REQ-0172 Day-0 / Batch-0 — lean sourceRefs projection must match the classic
 * buildCapabilities → dedupeCapabilities → first-(connection,sourceName)
 * oracle (Codex review B-01／B-02／B-03).
 */

function source(
  sourceName: string,
  physicalTable: string,
  schema = "fin"
): EffectiveSource {
  return {
    connectionId: "warehouse",
    schema,
    sourceName,
    table: physicalTable
  };
}

function scoped(digest: string): RowGrant {
  return {
    kind: "scoped",
    digest,
    predicates: [{ field: "region", sourceName: "x", op: "eq", value: digest }],
    orArms: [[{ field: "region", sourceName: "x", op: "eq", value: digest }]]
  };
}

function grantsFor(sources: EffectiveSource[], grantByPhysical: Record<string, RowGrant>): Map<string, RowGrant> {
  const map = new Map<string, RowGrant>();
  for (const item of sources) {
    const key = `${item.connectionId}\0${item.table}`;
    map.set(key, grantByPhysical[item.table] ?? { kind: "all" });
  }
  return map;
}

function summarize(
  refs: Array<{ sourceName: string; physicalTable: string; rowGrant: RowGrant }>
): Array<{ sourceName: string; physicalTable: string; grant: string }> {
  return refs.map((ref) => ({
    sourceName: ref.sourceName,
    physicalTable: ref.physicalTable,
    grant: ref.rowGrant.kind === "all" ? "all" : ref.rowGrant.digest
  }));
}

describe("capability sourceRefs projection ≡ classic capability collapse", () => {
  it("B-01: multi-Role same physicalTable keeps first identity and OR grant (not dual sourceName buckets)", () => {
    const east = scoped("East");
    const roleA = {
      dataPlaneTools: ["lucy_query"],
      sources: [source("alias_a", "fin.shared")],
      sourceGrants: grantsFor([source("alias_a", "fin.shared")], { "fin.shared": east })
    };
    const roleB = {
      dataPlaneTools: ["lucy_query"],
      sources: [source("alias_z", "fin.shared")],
      sourceGrants: grantsFor([source("alias_z", "fin.shared")], { "fin.shared": { kind: "all" } })
    };
    const lean = mergeCapabilitySourceRefsForTests([roleA, roleB]);
    const classic = classicMergedCapabilitySourceRefsForTests([roleA, roleB]);
    expect(summarize(lean)).toEqual(summarize(classic));
    expect(summarize(lean)).toEqual([
      { sourceName: "alias_a", physicalTable: "fin.shared", grant: "all" }
    ]);
  });

  it("B-02: zero DataPlane tools contribute no sourceRefs (Meta／ops-only)", () => {
    const sources = [source("fin_ledger", "fin.fin_ledger")];
    const role = {
      dataPlaneTools: [] as string[],
      sources,
      sourceGrants: grantsFor(sources, { "fin.fin_ledger": scoped("East") })
    };
    expect(capabilitySourceRefsFromRoleForTests(role)).toEqual([]);
    expect(mergeCapabilitySourceRefsForTests([role])).toEqual([]);
    expect(classicMergedCapabilitySourceRefsForTests([role])).toEqual([]);
  });

  it("B-03: single-Role physical fold + canonical order matches classic first-hit winners", () => {
    // Manifest order a then z; selector compile order z then a (prefix hits).
    const sources = [source("z_source", "a_source"), source("a_source", "fin.other")];
    const role = {
      dataPlaneTools: ["lucy_query", "lucy_read_source"],
      sources,
      sourceGrants: grantsFor(sources, {
        a_source: scoped("East"),
        "fin.other": scoped("West")
      })
    };
    const lean = capabilitySourceRefsFromRoleForTests(role);
    const classicSingle = classicMergedCapabilitySourceRefsForTests([role]);
    expect(summarize(lean)).toEqual(summarize(classicSingle));
    // Canonical sort places a_source before z_source → West wins the a_source alias key.
    expect(lean.map((ref) => ref.sourceName)).toEqual(["a_source", "z_source"]);
    expect(lean[0]?.rowGrant.kind === "scoped" ? lean[0].rowGrant.digest : "").toBe("West");
  });

  it("multi-tool Role still emits one ref per physical (no Tools×Sources length)", () => {
    const sources = [source("fin_ledger", "fin.fin_ledger")];
    const role = {
      dataPlaneTools: ["lucy_catalog", "lucy_query", "lucy_read_source"].filter((t) => t !== "lucy_catalog"),
      sources,
      sourceGrants: grantsFor(sources, { "fin.fin_ledger": scoped("East") })
    };
    // Two DataPlane tools must not multiply refs.
    expect(capabilitySourceRefsFromRoleForTests(role)).toHaveLength(1);
    expect(mergeCapabilitySourceRefsForTests([role])).toHaveLength(1);
    expect(summarize(mergeCapabilitySourceRefsForTests([role]))).toEqual(
      summarize(classicMergedCapabilitySourceRefsForTests([role]))
    );
  });

  it("SC-14: same source unions grants across tools that only one role holds", () => {
    const sources = [source("uat_rp_sql_fact", "dataforai.uat_rp_sql_fact", "dataforai")];
    const roleA = {
      dataPlaneTools: ["lucy_explain_query", "lucy_query"],
      sources,
      sourceGrants: grantsFor(sources, { "dataforai.uat_rp_sql_fact": scoped("NEW") })
    };
    const roleB = {
      dataPlaneTools: ["lucy_query", "lucy_read_source"],
      sources,
      sourceGrants: grantsFor(sources, { "dataforai.uat_rp_sql_fact": scoped("xxxxx") })
    };
    const merged = mergeCapabilitySourceRefsForTests([roleA, roleB]);
    const classic = classicMergedCapabilitySourceRefsForTests([roleB, roleA]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.rowGrant.kind).toBe("scoped");
    if (merged[0]?.rowGrant.kind === "scoped") {
      expect(merged[0].rowGrant.orArms).toHaveLength(2);
    }
    expect(summarize(merged)).toEqual(summarize(classic));
  });
});
