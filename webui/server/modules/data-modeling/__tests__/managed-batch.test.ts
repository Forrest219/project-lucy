import { describe, expect, it } from "vitest";
import Ajv2020 from "ajv/dist/2020";
import schema from "../schemas/publish.v1.schema.json";
import golden from "./managed-batch.v1.json";

describe("publish.v1 compatibility", () => {
  const valid = new Ajv2020({ strict: false, validateFormats: false }).compile(schema);
  it("accepts exactly one version identity without requiring a fake git_sha", () => {
    const bundle = golden.args.bundle;
    expect(valid(bundle)).toBe(true);
    const { revision_id, ...legacy } = bundle.product;
    expect(valid({ ...bundle, product: { ...legacy, git_sha: "abc" } })).toBe(true);
    for (const extra of [{}, { git_sha: " " }, { revision_id: revision_id.slice(0, -1) },
      { revision_id, git_sha: "abc" }]) {
      expect(valid({ ...bundle, product: { ...legacy, ...extra } })).toBe(false);
    }
  });
});

describe("managed_batch_v1", () => {
  it("V1 binds the independently calculated manifest, policy and full envelope", async () => {
    const { digest, checkManagedRequest } = await import("../managed-batch");
    expect(digest([["7"]])).toBe(golden.outputs[0].rows_digest);
    expect(digest(golden.outputs)).toBe(golden.proof.output_digest);
    expect(digest(golden.policies)).toBe(golden.proof.policy_digest);
    expect(checkManagedRequest(golden.args, golden.args.idempotency_key)).toBe(golden.proof.request_digest);
  });

  it.each(['{"a":1,"\\u0061":2}', '1.0', '1e2', '9007199254740992', '"\\ud800"', 'NaN'])(
    "rejects ambiguous JSON %s", async raw => {
      const { parseWire } = await import("../managed-batch");
      expect(() => parseWire(raw)).toThrow();
    }
  );
});

describe("L0 fail-closed preflight (no staging I/O)", () => {
  const flag = { experimental: { managed_batch_v1: true } };
  const session = {
    enabled: true, authorized: true, client: flag, server: flag, transport: "mcp",
    tools: ["gov_staging_submit", "gov_staging_status"],
    spi: { managed_batch_v1: true, publish_schema_versions: [golden.args.bundle.schema_version] },
    org: "o1", publisher: "svc1", connection: "c1", database: "served", product: "sample",
    handoff: null, sources: golden.policies, header: golden.args.idempotency_key,
    now: Date.parse(golden.proof.issued_at) / 1000
  };
  it("V1/V4/V8 permits managed traffic only for the new/new pair", async () => {
    const { preflight } = await import("../batch-preflight");
    for (const client of [{}, flag]) for (const server of [{}, flag]) {
      const check = () => preflight(golden.args, golden.proof, { ...session, client, server });
      if (client === flag && server === flag) expect(check()).toBe(golden.receipt.request_digest);
      else expect(check).toThrow();
    }
    for (const change of [
      { enabled: false }, { authorized: false }, { product: "other" }, { publisher: "other" },
      { spi: {} }, { transport: "adapter" }, { tools: ["gov_staging_submit"] }, { header: "other" },
      { sources: [] }, { handoff: "unrelated" }, { database: "wrong" }
    ]) expect(() => preflight(golden.args, golden.proof, { ...session, ...change })).toThrow();
  });

  it("SC-02 matches real handoff and registered protected sources independently", async () => {
    const { preflight } = await import("../batch-preflight");
    const { digest } = await import("../managed-batch");
    const body = structuredClone(golden.args);
    Object.assign(body.bundle.product, { handoff_id: "h1" });
    const sources = [{ source_id: "s1", policy_id: "restricted1", keys: ["region"] }];
    const registration = { ...session, handoff: "h1", sources };
    const proof = () => ({ ...golden.proof, request_digest: digest(body), policy_digest: digest(sources) });
    expect(() => preflight(body, proof(), registration)).toThrow();
    Object.assign(body.bundle.target_storage.views[0].row_policy_inheritance, {
      requires_row_policy: true, preserved_keys: ["region"], inherited_from_tables: ["s1"]
    });
    expect(preflight(body, proof(), registration)).toBe(digest(body));
    expect(() => preflight(body, proof(), { ...registration, handoff: null })).toThrow();
  });

  it("V3/V4/V7 rejects tampering, stripped markers, unknown keys and mixed identity", async () => {
    const { preflight } = await import("../batch-preflight");
    const mutations: ((body: typeof golden.args) => void)[] = [
      b => { b.bundle.evidence_summary.batch.run_id = "other"; },
      b => { b.bundle.publish_id += "x"; },
      b => { b.bundle.idempotency_key += "x"; },
      b => { b.bundle.target_storage.connection_id = "c2"; },
      b => { b.bundle.product.revision_id += "a"; },
      b => { Reflect.deleteProperty(b.bundle.evidence_summary, "batch"); },
      b => { Object.assign(b.bundle.product, { git_sha: "abc" }); },
      b => { b.wiki_contents["wiki/sample.md"] += "\n"; },
      b => { b.overlays["overlays/v_x1.yaml"] += "\n"; },
      b => { Object.assign(b, { extra: true }); }
    ];
    for (const mutate of mutations) {
      const copy = structuredClone(golden.args);
      mutate(copy);
      expect(() => preflight(copy, golden.proof, session)).toThrow();
    }
    expect(() => preflight(golden.args, { ...golden.proof, policy_digest: "0".repeat(64) }, session)).toThrow();
  });

  it("V5/V6/V9/V10a,b/V11 authorizes current previews separately from retained reads", async () => {
    const { preflight } = await import("../batch-preflight");
    const a = { ...golden.proof, publishable: false, current_activation: 3 };
    expect(() => preflight(golden.args, a, session)).toThrow();
    expect(preflight(golden.args, a, session, "renew")).toBe(a.request_digest);
    for (const change of [{ revoked: true }, { servable: false }, { activation: 2 }]) {
      expect(() => preflight(golden.args, { ...a, ...change }, session, "renew")).toThrow();
    }
    expect(() => preflight(golden.args, golden.proof, { ...session, now: session.now + 55 })).toThrow();
    expect(preflight(golden.args, golden.proof, session)).toBe(golden.proof.request_digest);
  });
});

describe("V6/V8/V12/V13/V15 registration and commit preconditions", () => {
  it("never routes a stripped, renamed or partially registered package to legacy", async () => {
    const { publishRoute } = await import("../batch-preflight");
    for (const publisher of [true, false]) for (const target of [true, false]) {
      for (const product of [true, false]) {
        const hits = { publisher, target, product };
        if (publisher || target || product) expect(() => publishRoute(hits, {})).toThrow();
        else expect(publishRoute(hits, {})).toBe("legacy");
        const marked = () => publishRoute(hits, golden.args.bundle.evidence_summary);
        if (publisher && target && product) expect(marked()).toBe("managed");
        else expect(marked).toThrow();
      }
    }
  });

  it("requires a fresh generation, explicit rights and an independent actor for recovery", async () => {
    const { checkCommit } = await import("../batch-preflight");
    const context = {
      state: "superseded", operation: "restore", initiator: "one", approver: "two",
      serviceOwners: ["three"], expectedGeneration: 2, generation: 2,
      approvedRoles: ["reader"], effectiveRoles: ["reader"], scopeVerified: true
    } as const;
    expect(() => checkCommit(context)).not.toThrow();
    expect(() => checkCommit({ ...context, state: "staged", operation: "approve" })).not.toThrow();
    for (const change of [
      { approver: "one" }, { approver: "three" }, { serviceOwners: [] }, { generation: 3 },
      { effectiveRoles: ["reader", "catalog"] }, { scopeVerified: false }, { state: "withdrawn" }
    ]) expect(() => checkCommit({ ...context, ...change })).toThrow();
  });
});

it("checks native IDs on the ordinary path and keeps actual Git keys usable", async () => {
  const { checkPublishIdentity } = await import("../managed-batch");
  const { product, idempotency_key, publish_id } = golden.args.bundle;
  const git = { id: product.id, git_sha: "abc" };
  expect(checkPublishIdentity({ product: git, idempotency_key: "moz:sample:abc:prod",
    publish_id: "pub_sample_abc" })).toBe("git");
  expect(() => checkPublishIdentity({ product: git, idempotency_key, publish_id })).toThrow();
  expect(() => checkPublishIdentity({ product: git, idempotency_key: "moz:sample:abc:prod", publish_id })).toThrow();
  expect(() => checkPublishIdentity({ product, idempotency_key, publish_id: "wrong" })).toThrow();
  expect(() => checkPublishIdentity({ product, idempotency_key: "wrong", publish_id })).toThrow();
});
