import { expect, it } from "vitest";
import { sealPolicy, type DutyGrant } from "../auth/duty-policy.js";
import { canReadMetric, metadataRights, projectCatalog } from "../metric-duty.js";
import type { MetricCatalogLoadResult } from "../metric-store.js";
import type { SourceMapState } from "../proxy/acl.js";

const grant = (id: string, scope: DutyGrant["scope"], metadata = true): DutyGrant => ({
  grant_id: id, revision: 1, subject_account_uid: "reader", scope,
  capabilities: [metadata ? { capability_id: "source.metadata", action: "read", view: "metric_binding" }
    : { capability_id: "metric.read", action: "list", view: "dictionary" }]
});
const duty = (extra: DutyGrant[] = []) => ({
  policy: sealPolicy({ schema_version: 1, mode: "enforced", generation: 1, mcp_delegations: [],
    duty_grants: [grant("list", { object_keys: ["sales/"] }, false), ...extra] }), uid: "reader"
});
const map = { forward: new Map([["orders", { connectionId: "demo", schema:"main",sourceName:"orders",physicalTable: "orders" }]]) } as unknown as SourceMapState;
const catalog = {
  metrics: ["sales", "sales_old"].map(domain => ({ domain, name: "revenue",
    binding: { connection: "demo", source: "main.orders", expression: "sum(amount)", status: "bound" },
    verified_queries: ["private"] })),
  domains: ["sales", "sales_old"].map(domain => ({ domain, display_name: domain, count: 42 })),
  errors: ["private"]
} as unknown as MetricCatalogLoadResult;

it("filters adjacent domains, diagnostics and binding data before returning a catalog", () => {
  const d = duty();
  const visible = projectCatalog(catalog, d, "list", metadataRights(d, map));
  expect(visible).toEqual({ domains: [{ domain: "sales", display_name: "sales", count: 1 }], errors: [],
    metrics: [{ domain: "sales", name: "revenue", binding: { status: "bound" }, binding_restricted: true }] });
  expect(canReadMetric(d, "get", catalog.metrics[0])).toBe(false);
  expect(canReadMetric({ ...d, uid: "other" }, "list", catalog.metrics[0])).toBe(false);
});

it("requires the connection and physical source in a single grant and a compiled source map", () => {
  const split = duty([grant("a", { connection_ids: ["demo"], object_keys: ["other"] }),
    grant("b", { connection_ids: ["other"], object_keys: ["demo|main|orders|orders"] })]);
  expect(metadataRights(split, map)("demo", "main.orders")).toBe(false);
  const d = duty([grant("both", { connection_ids: ["demo"], object_keys: ["demo|main|orders|orders"] })]);
  expect(metadataRights(d, null)("demo", "main.orders")).toBe(false);
  expect(metadataRights(d, map)("demo", "main.orders", "list")).toBe(false);
  expect(metadataRights(d, map)("demo", "main.orders")).toBe(true);
  expect(projectCatalog(catalog, d, "list", metadataRights(d, map)).metrics).toEqual([catalog.metrics[0]]);
});

it("keeps the display key bound to a single canonical physical source and rejects invalid generations", () => {
  const rights = duty([grant("read", { connection_ids:["demo"],object_keys:["demo|main|orders|orders"] })]);
  expect(metadataRights(rights,map)("demo","main.orders","read","other")).toBe(false);
  expect(metadataRights(rights,{...map,compileError:"invalid"})("demo","main.orders")).toBe(false);
  expect(metadataRights(rights,map)("demo","other.orders")).toBe(false);
  expect(metadataRights(rights,map)("demo","orders")).toBe(false);
});
it("accepts explicit metric namespaces without broadening the legacy metrics domain", () => {
  const d=duty([grant("ns",{object_keys:["metrics/finance/","metrics/"]},false)]);
  expect(canReadMetric(d,"list",{domain:"finance",name:"margin"})).toBe(true);
  expect(canReadMetric(d,"list",{domain:"other",name:"margin"})).toBe(false);
});
