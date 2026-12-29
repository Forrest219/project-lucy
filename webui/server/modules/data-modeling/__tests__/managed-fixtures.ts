import Ajv2020 from "ajv/dist/2020";
import schema from "../schemas/managed-batch.v1.schema.json";
import golden from "./managed-batch.v1.json";
import { ManagedBatchReceiptGuard,
  previewManagedBatchByReceipt,
  type ActualReadSnapshot,
  type ManagedBatchBase,
  type ManagedBatchProof,
  type ManagedBatchSession,
  type ManagedBatchStagedRecord,
  type ManagedCoverage,
  type ManagedPreviewReviewer,
  type ManagedProductCounters,
  type ManagedProductRegistration,
  type ManagedServicePrincipal,
  type ManagedStagedCommit,
  type ManagedSubmissionInput,
  type TrustedBatchSpi,
  type TrustedColumn,
  type TrustedProductContract,
  type TrustedServiceRegistry,
  type TrustedSourcePolicy,
  verifyManagedSubmission } from "../managed-batch-consumption";
import { PUBLISH_SCHEMA_VERSION } from "../config";
import { vi } from "vitest";
import { digest } from "../managed-batch";

export const receiptValidator = new Ajv2020({ ownProperties: true }).compile({
  $defs: schema.$defs,
  $ref: "#/$defs/receipt",
});

export const REV_A = golden.args.bundle.product.revision_id;

export const REV_B = "rev_" + "b".repeat(64);

export const KEY = golden.args.idempotency_key;

export const PROOF = golden.proof;

export const AT = "2026-12-28T10:00:00Z";

export function makeArgs(): ManagedSubmissionInput {
  return structuredClone(golden.args) as unknown as ManagedSubmissionInput;
}

export function makeProof(overrides: Partial<ManagedBatchProof> = {}): ManagedBatchProof {
  return { ...(structuredClone(golden.proof) as unknown as ManagedBatchProof), ...overrides };
}

export function makeColumns(): TrustedColumn[] {
  return (golden.outputs[0].columns as unknown as Array<[string, string, boolean]>).map(
    ([name, type, nullable]) => ({ name, type, nullable })
  );
}

export function makePrincipal(overrides: Partial<ManagedServicePrincipal> = {}): ManagedServicePrincipal {
  return {
    kind: "service",
    subject_id: "svc1",
    org_id: "o1",
    environment: "prod",
    publisher_id: "svc1",
    registered: true,
    grants: ["data_modeling_publisher", "gov_staging_submit", "gov_staging_status"],
    ...overrides,
  };
}

export function makeContract(overrides: Partial<TrustedProductContract> = {}): TrustedProductContract {
  return {
    product_id: "sample",
    revision_id: REV_A,
    engine: "mysql",
    schema: "served",
    views: [
      {
        logical_id: "items",
        name: "v_x1",
        grain: ["sku"],
        columns: makeColumns(),
        preview_columns: ["sku"],
        sensitive_columns: [],
      },
    ],
    approved_warning_codes: ["LATE_SOURCE"],
    ...overrides,
  };
}

export function makeRegistration(overrides: Partial<ManagedProductRegistration> = {}): ManagedProductRegistration {
  return {
    org_id: "o1",
    environment: "prod",
    publisher_id: "svc1",
    product_id: "sample",
    revision_id: REV_A,
    connection_id: "c1",
    database: "served",
    handoff_id: null,
    independent_source: true,
    sources: golden.policies as TrustedSourcePolicy[],
    source_targets: [{ source_id: "s1", connection_id: "c1", schema: "src", table: "s1" }],
    contract: makeContract(),
    service_owners: ["owner1"],
    ...overrides,
  };
}

export function makeRegistry(
  overrides: {
    principal?: Partial<ManagedServicePrincipal>;
    registration?: Partial<ManagedProductRegistration>;
  } = {}
): TrustedServiceRegistry {
  return {
    principals: [makePrincipal(overrides.principal)],
    registrations: [makeRegistration(overrides.registration)],
  };
}

export function makeSession(overrides: Partial<ManagedBatchSession> = {}): ManagedBatchSession {
  return {
    managedBatchEnabled: true,
    statusReadEnabled: true,
    receiptGuard: new ManagedBatchReceiptGuard(),
    baseAvailable: true,
    authorized: true,
    transport: "mcp",
    clientCapabilities: { experimental: { managed_batch_v1: true } },
    serverCapabilities: { experimental: { managed_batch_v1: true } },
    tools: ["gov_staging_submit", "gov_staging_status"],
    spiCapabilities: {
      managed_batch_v1: true,
      publish_schema_versions: [PUBLISH_SCHEMA_VERSION],
    },
    serverNowSeconds: Date.parse(PROOF.issued_at) / 1000,
    monotonicNowSeconds: 1001,
    monotonicRequestStartedSeconds: 1000,
    ...overrides,
  };
}

export function makeActualRead(): ActualReadSnapshot {
  return {
    target: {
      engine: "mysql",
      connection_id: "c1",
      schema: "served",
      views: [{ name: "v_x1", columns: makeColumns() }],
    },
    sources: [
      {
        source_id: "s1",
        connection_id: "c1",
        schema: "src",
        table: "s1",
        columns: [{ name: "sku", type: "INT" }],
      },
    ],
  };
}

export type SpiImpl = {
  getReceipt?: TrustedBatchSpi["getReceipt"];
  getPreview?: NonNullable<TrustedBatchSpi["getPreview"]>;
  getStatus?: NonNullable<TrustedBatchSpi["getStatus"]>;
};

export function makeSpi(impl: SpiImpl | TrustedBatchSpi["getReceipt"] = {}) {
  const resolved: SpiImpl = typeof impl === "function" ? { getReceipt: impl } : impl;
  const getReceipt = vi.fn(
    resolved.getReceipt ??
      (async () => ({ ok: true as const, data: structuredClone(golden.proof) }))
  );
  const getPreview = vi.fn(
    resolved.getPreview ??
      (async () => ({ ok: true as const, data: makePreviewResponse() }))
  );
  const getStatus = vi.fn(
    resolved.getStatus ??
      (async () => ({
        ok: true as const,
        data: { receipt_id: "r1", run_id: "u1", revision_id: REV_A },
      }))
  );
  return {
    spi: { getReceipt, getPreview, getStatus } as TrustedBatchSpi,
    getReceipt,
    getPreview,
    getStatus,
  };
}

export function makeStagedRecord(overrides: Partial<ManagedBatchStagedRecord> = {}): ManagedBatchStagedRecord {
  return {
    batch_id: "b1",
    org_id: "o1",
    environment: "prod",
    product_id: "sample",
    revision_id: REV_A,
    idempotency_key: KEY,
    publish_id: golden.args.bundle.publish_id,
    receipt_id: "r1",
    run_id: "u1",
    snapshot_id: "snp1",
    activation: 1,
    request_digest: PROOF.request_digest,
    policy_digest: PROOF.policy_digest,
    output_digest: PROOF.output_digest,
    publisher_id: "svc1",
    state: "staged",
    generation: 0,
    state_seq: 0,
    active_receipt_id: null,
    coverage: structuredClone(golden.args.bundle.evidence_summary.batch.coverage) as ManagedCoverage,
    warnings: [],
    row_policy_verified: true,
    initiator_id: "actor1",
    service_owners: ["owner1"],
    views: [{ logical_id: "items", name: "v_x1", requires_row_policy: false, preserved_keys: [] }],
    created_at: AT,
    updated_at: AT,
    ...overrides,
  };
}

export function makeFakeBase(
  options: {
    available?: boolean;
    pendingIntent?: boolean;
    records?: ManagedBatchStagedRecord[];
    counters?: Record<string, ManagedProductCounters>;
  } = {}
) {
  const byKey = new Map((options.records ?? []).map((record) => [record.idempotency_key, record]));
  const byReceipt = new Map((options.records ?? []).map((record) => [record.receipt_id, record]));
  const counters = new Map(Object.entries(options.counters ?? {}));
  const locks = new Map<string, Promise<unknown>>();
  let commits = 0;

  const base: ManagedBatchBase = {
    available: options.available ?? true,
    async withIdempotencyLock<T>(scope: string, fn: () => Promise<T>): Promise<T> {
      const previous = locks.get(scope) ?? Promise.resolve();
      const next = previous.then(fn, fn);
      locks.set(
        scope,
        next.then(
          () => undefined,
          () => undefined
        )
      );
      return next;
    },
    async findByIdempotencyKey(query) {
      return byKey.get(query.idempotency_key) ?? null;
    },
    async findByReceipt(query) {
      const record = byReceipt.get(query.receipt_id);
      return record &&
        record.org_id === query.org_id &&
        record.environment === query.environment &&
        record.product_id === query.product_id &&
        record.revision_id === query.revision_id &&
        record.run_id === query.run_id
        ? record
        : null;
    },
    async hasPendingIntent() {
      return options.pendingIntent ?? false;
    },
    async commitStaged(input: ManagedStagedCommit) {
      commits += 1;
      const record = makeStagedRecord({
        ...input,
        batch_id: `b${commits}`,
        state: "staged",
        generation: 0,
        state_seq: 0,
        active_receipt_id: null,
        created_at: "2026-12-28T10:00:01Z",
        updated_at: "2026-12-28T10:00:01Z",
      });
      byKey.set(record.idempotency_key, record);
      byReceipt.set(record.receipt_id, record);
      return record;
    },
    async getConsumptionState(query) {
      return (
        counters.get(query.product_id) ?? {
          generation: 0,
          state_seq: 0,
          active_receipt_id: null,
          updated_at: AT,
        }
      );
    },
  };

  return { base, commitCount: () => commits, byKey };
}

export function makeVerifyInput(
  overrides: Partial<Parameters<typeof verifyManagedSubmission>[0]> = {}
): Parameters<typeof verifyManagedSubmission>[0] {
  return {
    raw: makeArgs(),
    header: KEY,
    principal_id: "svc1",
    session: makeSession(),
    registry: makeRegistry(),
    spi: makeSpi().spi,
    actualRead: makeActualRead(),
    ...overrides,
  };
}

export function makePreviewResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const rows = Array.from({ length: 50 }, (_, index) => ({ sku: String(index) }));
  return {
    receipt_id: "r1",
    revision_id: REV_A,
    run_id: "u1",
    logical_id: "items",
    output_digest: PROOF.output_digest,
    row_count: 51,
    sample_count: 50,
    truncated: true,
    rows,
    ...overrides,
  };
}

export function makeReviewer(overrides: Partial<ManagedPreviewReviewer> = {}): ManagedPreviewReviewer {
  return {
    kind: "human",
    subject_id: "reviewer1",
    independent: true,
    can_preview: true,
    full_view_scope: true,
    allowed_views: ["items"],
    allowed_columns: { items: ["sku"] },
    ...overrides,
  };
}

export function makePreviewInput(overrides: Partial<Parameters<typeof previewManagedBatchByReceipt>[0]> = {}) {
  const record = makeStagedRecord({
    warnings: ["B_WARN"],
    coverage: { start: "p2", end: "p2", complete: true, partitions: ["p2"] },
  });
  const fake = makeFakeBase({ records: [record] });
  const spi = makeSpi();
  return {
    scope: {
      org_id: "o1",
      environment: "prod" as const,
      product_id: "sample",
      revision_id: REV_A,
      run_id: "u1",
      receipt_id: "r1",
      logical_id: "items",
    },
    limit: 51,
    principal_id: "svc1",
    session: makeSession(),
    registry: makeRegistry(),
    base: fake.base,
    spi: spi.spi,
    reviewer: makeReviewer(),
    ...overrides,
  };
}

export function protectedFixture() {
  const args = makeArgs();
  const policy: TrustedSourcePolicy = { source_id: "s1", policy_id: "restricted1", keys: ["region"] };
  Object.assign(args.bundle.target_storage.views[0].row_policy_inheritance, {
    requires_row_policy: true,
    preserved_keys: ["region"],
    inherited_from_tables: ["s1"],
  });
  args.overlays["overlays/v_x1.yaml"] = [
    "name: v_x1",
    "grain: [sku]",
    "columns:",
    "  - name: sku",
    "    description: Item",
    "  - name: region",
    "    description: Region",
    "",
  ].join("\n");
  const columns: TrustedColumn[] = [
    { name: "sku", type: "INT", nullable: false },
    { name: "region", type: "VARCHAR", nullable: true },
  ];
  const registration = makeRegistration({
    sources: [policy],
    contract: makeContract({
      views: [
        {
          logical_id: "items",
          name: "v_x1",
          grain: ["sku"],
          columns,
          preview_columns: ["sku", "region"],
          sensitive_columns: [],
        },
      ],
    }),
  });
  const actual = makeActualRead();
  actual.target.views[0].columns = structuredClone(columns);
  actual.sources[0].columns = [{ name: "sku", type: "INT" }, { name: "region", type: "VARCHAR" }];
  const proof = makeProof({
    policy_digest: digest([policy]),
    request_digest: digest(args),
  });
  return { args, policy, registration, actual, proof };
}
