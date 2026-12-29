import { compileScope, sameScope, type SourceGrant, type ViewScope } from "./row-scope.js";
import type { ReceiptSnapshot } from "./renewal.js";
import type Database from "better-sqlite3";
import type { StagingStore, StagedBatchRecord } from "../staging.js";
import type { ManagedBatchStagedRecord as RecordV1 } from "./staging-types.js";
import { checkCommit } from "../batch-preflight.js";
import { digest } from "../managed-batch.js";
import { managedStagedRequest, utcSecondStamp } from "../managed-batch-wiring.js";
import { verifyManagedSubmission } from "./intake.js";
import type { VerifyManagedSubmissionInput } from "../managed-batch-consumption.js";

function requireBinding(condition: unknown): asserts condition {
  if (!condition) throw Error("managed_binding_unavailable");
}

export function approvalRoles(
  batch: Pick<RecordV1, "initiator_id" | "publisher_id" | "service_owners" | "row_policy_verified">,
  actor: string,
  roles: string[],
  allowed: string[]
) {
  requireBinding(actor && batch.initiator_id && batch.service_owners.length && batch.row_policy_verified);
  requireBinding(![batch.initiator_id, batch.publisher_id, ...batch.service_owners].includes(actor));
  requireBinding(
    roles.length &&
      new Set(roles).size === roles.length &&
      roles.every((r) => typeof r === "string" && r.trim() && allowed.includes(r))
  );
  return [...roles].sort();
}

type Managed = StagedBatchRecord & { managedBatch: RecordV1 };
export type Binding = {
  scope?: ViewScope[];
  batchId: string;
  receipt: string;
  request: string;
  roles: string[];
  generation: number;
};
type Intent = { before: Managed[]; after: Managed[]; binding: Binding; actor: string; config: string };
type Row = { binding: string | null; intent: string | null; generation: number };
export interface ManagedRuntime {
  preview?(actor: string, batch: StagedBatchRecord): Promise<{ total: number; sample: number; truncated: boolean }>;
  // Installed by the server. Never accept a resolver, physical name or policy from the client.
  evidence(batch: StagedBatchRecord): Promise<VerifyManagedSubmissionInput>;
  approval(actor: string, batch: StagedBatchRecord): Promise<{ roles: string[]; config: string; grants?: SourceGrant[] }>;
  prepare(
    batch: StagedBatchRecord,
    binding: Binding
  ): Promise<{
    proxyGeneration: number;
    executionGeneration: number;
    authorizedRead: boolean;
    unauthorizedDenied: boolean;
    outsideScopeDenied?: boolean;
    scopeDigest?: string;
  }>;
  current(batch: StagedBatchRecord, binding: Binding): Promise<boolean>;
  access(subject: string, batch: StagedBatchRecord): Promise<{ roles: string[]; version: string; denied?: boolean; grants?: SourceGrant[] }>;
}

function checked(batch: StagedBatchRecord | null): Managed {
  const m = batch?.managedBatch;
  requireBinding(
    batch &&
      m &&
      !batch.submissionAuditPending &&
      !batch.approvalAuditPending &&
      !batch.approvalInFlight &&
      m.batch_id === batch.batchId &&
      digest(managedStagedRequest(batch)) === m.request_digest
  );
  return batch as Managed;
}
function scopeOf(m: RecordV1) {
  return digest([m.org_id, m.environment, m.product_id]);
}

export function pendingManagedSwitch(
  db: Database.Database, query: {org_id: string; environment: string; product_id: string}
) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='managed_pointer'").get()) return false;
  return !!db.prepare("SELECT 1 FROM managed_pointer WHERE scope=? AND intent IS NOT NULL")
    .get(digest([query.org_id, query.environment, query.product_id]));
}

export class ManagedSwitch {
  private busy = new Set<string>();
  constructor(
    private db: Database.Database,
    private store: StagingStore,
    private runtime: ManagedRuntime,
    // Installed services must use their background monitor. An absent/expired
    // snapshot must never trigger a synchronous retry on the query path.
    private readonly localReceipt?: (id: string) => ReceiptSnapshot | undefined
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS managed_pointer(
      scope TEXT PRIMARY KEY, generation INTEGER NOT NULL, binding TEXT, intent TEXT);
      CREATE TABLE IF NOT EXISTS managed_decisions(
        scope TEXT, generation INTEGER, actor TEXT, binding TEXT, decided_at TEXT,
        PRIMARY KEY(scope,generation))`);
  }

  private row(scope: string): Row {
    return (
      (this.db.prepare("SELECT * FROM managed_pointer WHERE scope=?").get(scope) as Row) ?? {
        generation: 0,
        binding: null,
        intent: null
      }
    );
  }

  private async verify(batch: Managed, renew: boolean) {
    const m = batch.managedBatch;
    const input = await this.runtime.evidence(batch);
    requireBinding(m.row_policy_verified);
    const result = await verifyManagedSubmission({
      ...input,
      raw: managedStagedRequest(batch),
      header: m.idempotency_key,
      purpose: renew ? "renew" : "submit"
    });
    requireBinding(result.ok);
    return this.verifiedSources(batch, result.data);
  }

  private verifiedSources(batch: Managed, verified: ReceiptSnapshot | undefined) {
    const m = batch.managedBatch;
    requireBinding(verified && m.row_policy_verified);
    const { proof, registration, request_digest } = verified;
    const views = batch.bundle.target_storage.views;
    requireBinding(
      request_digest === m.request_digest && proof.request_digest === m.request_digest &&
      proof.product_id === m.product_id && proof.revision_id === m.revision_id &&
      proof.run_id === m.run_id && proof.output_digest === m.output_digest &&
      proof.policy_digest === m.policy_digest && proof.environment === m.environment &&
      proof.receipt_id === m.receipt_id && proof.initiator_id === m.initiator_id &&
      proof.publisher_id === m.publisher_id && proof.org_id === m.org_id &&
      proof.snapshot_id === m.snapshot_id && proof.activation === m.activation &&
      views.length === m.views.length && views.every((v, i) =>
        v.row_policy_inheritance.requires_row_policy === m.views[i]?.requires_row_policy &&
        digest(v.row_policy_inheritance.preserved_keys) === digest(m.views[i]?.preserved_keys) &&
        v.name === m.views[i]?.name && v.logical_id === m.views[i]?.logical_id
      ) && digest(registration.service_owners) === digest(m.service_owners)
    );
    return registration.sources;
  }

  private async apply(scope: string, intent: Intent) {
    const { binding, actor, after, config } = intent;
    const candidate = after[0];
    const restore = intent.before[0].managedBatch.state === "superseded";
    const confirm = async () => {
      const sources = await this.verify(candidate, restore);
      const policy = await this.runtime.approval(actor, candidate);
      requireBinding(policy.config === config &&
        sameScope(binding.scope, compileScope(candidate, sources, binding.roles, policy.grants)));
      approvalRoles(candidate.managedBatch, actor, binding.roles, policy.roles);
    };
    await confirm();
    const probe = await this.runtime.prepare(structuredClone(candidate), structuredClone(binding));
    requireBinding(
      probe.proxyGeneration === binding.generation &&
        probe.executionGeneration === binding.generation &&
        probe.authorizedRead &&
        probe.unauthorizedDenied &&
        (!binding.scope || (probe.outsideScopeDenied === true && probe.scopeDigest === digest(binding.scope)))
    );
    await confirm();
    // Replays accept only our original or projected records. Other writes stay untouched.
    for (const [i, target] of after.entries()) {
      const current = checked(await this.store.getBatch(target.batchId));
      if (digest(current) === digest(target)) continue;
      requireBinding(digest(current) === digest(intent.before[i]));
      await this.store.updateBatch(target);
    }
    await confirm();
    requireBinding(await this.runtime.current(candidate, binding));
    this.db.transaction(() => {
      const result = this.db
        .prepare(
          `UPDATE managed_pointer SET generation=?,binding=?,intent=NULL
        WHERE scope=? AND generation=? AND intent=?`
        )
        .run(
          binding.generation,
          JSON.stringify(binding),
          scope,
          binding.generation - 1,
          JSON.stringify(intent)
        );
      requireBinding(result.changes === 1);
      this.db
        .prepare("INSERT INTO managed_decisions VALUES(?,?,?,?,?)")
        .run(scope, binding.generation, actor, JSON.stringify(binding), new Date().toISOString());
    })();
    return binding;
  }

  async recover() {
    const rows = this.db
      .prepare("SELECT scope,intent FROM managed_pointer WHERE intent IS NOT NULL")
      .all() as { scope: string; intent: string }[];
    const blocked: string[] = [];
    for (const { scope, intent } of rows) {
      if (this.busy.has(scope)) continue;
      this.busy.add(scope);
      try {
        await this.apply(scope, JSON.parse(intent));
      } catch {
        blocked.push(scope);
      } finally {
        this.busy.delete(scope);
      }
    }
    return blocked;
  }

  async loaded(batchId: string) {
    const batch = checked(await this.store.getBatch(batchId));
    const m = batch.managedBatch;
    const scope = scopeOf(m);
    const row = this.row(scope);
    requireBinding(!row.intent && row.binding && m.state === "active");
    const binding: Binding = JSON.parse(row.binding);
    requireBinding(binding.batchId === batchId && binding.generation === m.generation &&
      row.generation === binding.generation && binding.receipt === m.receipt_id &&
      binding.request === m.request_digest && m.active_receipt_id === m.receipt_id);
    await this.verify(batch, true);
    requireBinding(await this.runtime.current(batch, binding));
    if (this.localReceipt) this.verifiedSources(batch, this.localReceipt(m.receipt_id));
    const current = this.row(scope);
    return !current.intent && current.binding === row.binding && current.generation === row.generation;
  }

  async review(batchId: string, actor: string) {
    const batch = checked(await this.store.getBatch(batchId));
    const m = batch.managedBatch;
    const row = this.row(scopeOf(m));
    requireBinding(!row.intent && m.state === "staged");
    const policy = await this.runtime.approval(actor, batch);
    const sources = await this.verify(batch, false);
    const eligible = policy.roles.filter(role => {
      try {
        compileScope(batch, sources, [role], policy.grants);
        return true;
      } catch {
        return false;
      }
    });
    const roles = approvalRoles(m, actor, eligible, policy.roles);
    const preview = await this.runtime.preview?.(actor, batch);
    const current = this.row(scopeOf(m));
    requireBinding(!current.intent && current.generation === row.generation && current.binding === row.binding);
    const previous: Binding | null = row.binding ? JSON.parse(row.binding) : null;
    const review = { generation: row.generation, roles, previousRoles: previous?.roles ?? [] };
    if (!preview) return review;
    const { total, sample, truncated } = preview;
    requireBinding(Number.isSafeInteger(total) && Number.isSafeInteger(sample) &&
      sample >= 0 && sample <= 50 && total >= sample && truncated === (total > sample));
    return { ...review, preview: { total, sample, truncated } };
  }

  async approve(
    batchId: string,
    actor: string,
    roles: string[],
    expectedGeneration: number,
    operation: "approve" | "restore" = "approve"
  ) {
    const candidate = checked(await this.store.getBatch(batchId));
    const m = candidate.managedBatch;
    const scope = scopeOf(m);
    requireBinding(!this.busy.has(scope));
    this.busy.add(scope);
    try {
      const row = this.row(scope);
      requireBinding(
        (operation === "approve" || operation === "restore") &&
          !row.intent &&
          row.generation === expectedGeneration
      );
      const policy = await this.runtime.approval(actor, candidate);
      const selected = approvalRoles(m, actor, roles, policy.roles);
      requireBinding(policy.config);
      checkCommit({
        operation,
        state: m.state,
        initiator: m.initiator_id,
        approver: actor,
        serviceOwners: m.service_owners,
        generation: row.generation,
        expectedGeneration,
        approvedRoles: operation === "restore" ? (candidate.approvedRoles ?? []) : policy.roles,
        effectiveRoles: selected,
        scopeVerified: m.row_policy_verified
      });
      const sources = await this.verify(candidate, operation === "restore");
      const protectedScope = compileScope(candidate, sources, selected, policy.grants);
      if (operation === "restore") {
        const previous = this.db.prepare(
          "SELECT binding FROM managed_decisions WHERE scope=? ORDER BY generation DESC"
        ).all(scope) as {binding:string}[];
        const original = previous.map(r => JSON.parse(r.binding) as Binding)
          .find(b => b.batchId === batchId && b.receipt === m.receipt_id);
        requireBinding(original && selected.every(role => original.roles.includes(role)) &&
          sameScope(original.scope, protectedScope));
      }
      const before = [candidate];
      if (row.binding) {
        const previous: Binding = JSON.parse(row.binding);
        const old = checked(await this.store.getBatch(previous.batchId));
        requireBinding(
          scopeOf(old.managedBatch) === scope &&
            old.managedBatch.state === "active" &&
            old.managedBatch.receipt_id === previous.receipt &&
            old.managedBatch.generation === row.generation
        );
        before.push(old);
      }
      const now = utcSecondStamp(new Date());
      const binding = {
        ...(protectedScope ? { scope: protectedScope } : {}),
        batchId,
        receipt: m.receipt_id,
        request: m.request_digest,
        roles: selected,
        generation: row.generation + 1
      };
      const after = structuredClone(before);
      for (const [i, b] of after.entries()) {
        Object.assign(b.managedBatch, {
          generation: binding.generation,
          state_seq: binding.generation,
          active_receipt_id: m.receipt_id,
          updated_at: now,
          state: i ? "superseded" : "active"
        });
        b.updatedAt = now;
      }
      Object.assign(after[0], {
        approvedBy: actor,
        approvedAt: now,
        approvedRoles: selected,
        status: "approved_published"
      });
      const intent = { before, after, binding, actor, config: policy.config };
      this.db.transaction(() => {
        this.db.prepare("INSERT OR IGNORE INTO managed_pointer(scope,generation) VALUES(?,0)").run(scope);
        requireBinding(
          this.db
            .prepare(
              `UPDATE managed_pointer SET intent=?
          WHERE scope=? AND generation=? AND intent IS NULL`
            )
            .run(JSON.stringify(intent), scope, row.generation).changes === 1
        );
      })();
      return await this.apply(scope, intent);
    } finally {
      this.busy.delete(scope);
    }
  }

  // Buffer until both the consumption generation and current authorization are rechecked.
  async read<T>(
    org: string,
    product: string,
    subject: string,
    run: (batch: StagedBatchRecord, binding: Binding) => Promise<T>
  ): Promise<T> {
    const scope = digest([org, "prod", product]);
    const row = this.row(scope);
    requireBinding(subject && !row.intent && row.binding);
    const binding: Binding = JSON.parse(row.binding);
    const batch = checked(await this.store.getBatch(binding.batchId));
    const m = batch.managedBatch;
    requireBinding(
      scopeOf(m) === scope &&
        m.state === "active" &&
        m.generation === row.generation &&
        m.request_digest === binding.request &&
        m.receipt_id === binding.receipt &&
        binding.generation === row.generation &&
        m.active_receipt_id === binding.receipt
    );
    const authorize = async () => {
      const sources = this.localReceipt
        ? this.verifiedSources(batch, this.localReceipt(m.receipt_id))
        : await this.verify(batch, true);
      const acl = await this.runtime.access(subject, batch);
      const selected = acl.roles.filter(role => binding.roles.includes(role));
      requireBinding(!acl.denied && selected.length &&
        sameScope(binding.scope, compileScope(batch, sources, selected, acl.grants)));
      requireBinding(await this.runtime.current(batch, binding));
      const current = this.row(scope);
      requireBinding(
        acl.version &&
          !current.intent &&
          current.binding === row.binding &&
          current.generation === row.generation
      );
      // The lease may have been revoked or expired during either asynchronous check.
      if (this.localReceipt) this.verifiedSources(batch, this.localReceipt(m.receipt_id));
      return digest([acl.version, selected.sort()]);
    };
    const version = await authorize();
    const result = await run(structuredClone(batch), structuredClone(binding));
    requireBinding((await authorize()) === version);
    return result;
  }
}
