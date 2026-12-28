import { expect, it } from "vitest";
import { batchLinks } from "../observation-links.js";

const product = {
  product_id: "p012",
  active_revision_id: "v6",
  outputs: [{ output_id: "out", revision_id: "v6", git_sha: null }]
};
const run = { run_id: "run1", product_id: "p012", revision_id: "v6", git_sha: null, activation_id: 2 };
const refs = { ...run, publish_id: "pub", batch_id: "batch1" };
const batch = {
  publishId: "pub",
  batchId: "batch1",
  idempotencyKey: "key",
  status: "approved_published",
  approvedBy: "alice",
  approvedAt: "2026-01-01T00:00:00Z",
  bundle: {
    schema_version: "moz-to-lucy.publish.v1",
    product: { id: "p012", revision_id: "v6" },
    idempotency_key: "key",
    publish_id: "pub",
    target_storage: { schema: "mart", views: [{ name: "out" }] }
  },
  settlement: { reloaded: true, publishedTables: ["mart.out"], settledAt: "2026-01-01T00:00:00Z" }
};
it("projects a unique I2 receipt without any staging details", () => {
  const links = batchLinks([batch]);
  expect(links.publication(product)).toEqual({ state: "published", batch_id: "batch1" });
  expect(links.event({ refs }, run)).toBe(true);
  expect(links.event({ refs: { ...refs, activation_id: 1 } }, run)).toBe(false);
  expect(links.event({ refs: { ...refs, batch_id: "batch2" } }, run)).toBe(false);
  expect(links.event({ refs: { ...refs, revision_id: "other" } }, run)).toBe(false);
});
it("keeps unverified and ambiguous receipts unknown", () => {
  const pending = {
    ...batch,
    approvedBy: undefined,
    approvedAt: undefined,
    settlement: undefined,
    status: "staged"
  };
  expect(batchLinks([pending]).publication(product)).toEqual({ state: "staged", batch_id: "batch1" });
  for (const records of [
    [],
    [batch, batch],
    [batch, pending],
    [{ ...batch, approvalAuditPending: {} }],
    [{ ...batch, settlement: { ...batch.settlement, reloaded: false } }],
    [{ ...batch, settlement: undefined }],
    [{ ...batch, submissionAuditPending: true }],
    [{ ...batch, publishId: "other" }]
  ]) {
    expect(batchLinks(records).publication(product)).toBeUndefined();
  }
  for (const outputs of [
    [],
    [{ output_id: "other", revision_id: "v6" }],
    [{ output_id: "out", revision_id: "v5" }],
    [{ output_id: "out", revision_id: "v6", git_sha: "extra" }]
  ]) {
    expect(batchLinks([batch]).publication({ ...product, outputs })).toBeUndefined();
  }
});
it("projects audit-only settlement metadata independently and separates pending receipts", () => {
  const settled = { ...batch, submittedBy: "bob" };
  expect(batchLinks([settled], true).publication(product)).toEqual({
    state: "published",
    batch_id: "batch1",
    submitted_by: "bob",
    approved_by: "alice",
    reloaded: true,
    approval_audit_pending: false
  });
  expect(batchLinks([{ ...settled, approvalAuditPending: {} }], true).publication(product)).toEqual({
    state: "unknown",
    batch_id: "batch1",
    submitted_by: "bob",
    approved_by: "alice",
    reloaded: true,
    approval_audit_pending: true
  });
});
