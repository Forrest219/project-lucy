/** REQ-0178. An internal adapter over the selected, sole in-process control
 * writer. No new connection, retry namespace, or separate operation store. */
import type { AccessColdSnapshot } from "../access-store/types.js";
import type { WalConnection } from "../access-store/wal-schema.js";
import { delegatedReceipt, type DelegatedReceipt } from "../access-store/wal-delegated-receipt.js";
import type { WalAccessWriteService, WalTokenChange } from "../access-store/wal-write-service.js";
import { admitWalWrite } from "../access-store/wal-admission.js";
import type { YamlUser } from "../admin/access-config.js";

type Identity = { operationId: string; actor: string; requestDigest: string; keyHash: string };
type Consistent = { status: "ok"; snapshot: AccessColdSnapshot; state: {
  digest: string; agents: Map<string, { objectVersion: number; bindings: string; enabled: number }>;
  tokenCounts: Map<string, number>;
} };
type Delivery = "not_sent" | "unconfirmed" | "received";
export type CredentialWalPort = ReturnType<typeof createCredentialWalPort>;
export function createCredentialWalPort(input: {
  writer: WalConnection;
  service: WalAccessWriteService;
  readConsistentState: () => Promise<Consistent | { status: "recovery_required" | "unavailable" }>;
  nextEpoch: () => number;
}) {
  if (input.writer.role !== "control-writer") throw new Error("credential_writer_required");
  const { db } = input.writer;
  const previews = new Map<string, { digest: string; deadline: number }>();
  return {
    remember(id: string, digest: string, deadline: number) {
      for (const [key, plan] of previews) if (plan.deadline <= Date.now()) previews.delete(key);
      if (previews.size >= 2048) return false;
      previews.set(id, {digest, deadline});
      return true;
    },
    preview(id: string) { return previews.get(id); },
    async snapshot() {
      const current = await input.readConsistentState();
      if (current.status !== "ok") throw new Error("wal_read_unavailable");
      return current.snapshot;
    },
    lookup(identity: Identity) {
      const { operationId, keyHash, actor, requestDigest } = identity;
      // Called in the shared publish window, outside the short SQLite commit.
      // The deterministic UUID includes the actor; the request key must not
      // be reused by another actor to create a second credential.
      const collision = db.prepare(`SELECT 1 FROM idempotency_keys WHERE operation_id <> ?
        AND json_extract(receipt, '$.delegated.keyHash') = ? LIMIT 1`).get(operationId, keyHash);
      if (collision) return { status: "conflict" } as const;
      const prior = input.service.replay({ operationId, actor, requestDigest });
      if (prior.status !== "committed") return { status: prior.status } as const;
      if (!prior.receipt.runtimeAck) return { status: "pending" } as const;
      const raw = db.prepare(`SELECT k.receipt, a.summary FROM idempotency_keys k
        JOIN config_change_log a USING (operation_id) WHERE k.operation_id=? AND k.actor=? AND k.request_digest=?
        AND k.policy_rev=? AND a.status='committed' AND a.actor=k.actor`).all(
        operationId, actor, requestDigest, prior.receipt.policyRev) as { receipt: string; summary: string }[];
      if (raw.length !== 1) return { status: "inconsistent" } as const;
      const parsed = JSON.parse(raw[0].receipt);
      const metadata = delegatedReceipt.parse(parsed.delegated);
      if (metadata.keyHash !== keyHash ||
          JSON.stringify(parsed.delegated) !== JSON.stringify(JSON.parse(raw[0].summary).delegated))
        return { status: "inconsistent" } as const;
      const delivery: Delivery = parsed.delivery === "received" || parsed.delivery === "unconfirmed"
        ? parsed.delivery : parsed.delivery === undefined ? "not_sent" : "unconfirmed";
      return { status: "committed", metadata, delivery, policyRev: prior.receipt.policyRev } as const;
    },
    async submit(identity: Identity, metadata: DelegatedReceipt, expected: AccessColdSnapshot,
        updated: YamlUser, token?: WalTokenChange) {
      const latest = await input.readConsistentState();
      if (latest.status !== "ok" || latest.snapshot.version !== expected.version ||
          latest.snapshot.raw !== expected.raw || !latest.snapshot.policyRevision) return null;
      const { state } = latest;
      const row = state.agents.get(updated.id);
      if (!row || metadata.target !== updated.id || metadata.keyHash !== identity.keyHash) return null;
      const stored = JSON.parse(row.bindings);
      const { id, enabled, tokens: _tokens, ...rest } = updated;
      const bindings = token ? stored : { ...rest, ordinal: stored.ordinal };
      const change = token?.op === "issue"
        ? { ...token, metadata: { ...token.metadata, ordinal: state.tokenCounts.get(id) ?? 0 } } : token;
      return input.service.submit({ actor: identity.actor, actorIsOwner: false }, {
        operationId: identity.operationId, requestDigest: identity.requestDigest, delegated: metadata,
        writerGeneration: input.nextEpoch(), baselineDigest: state.digest, deps: latest.snapshot.policyRevision.deps,
        changes: { agents: [{ op: "upsert", agentId: id, expectVersion: row.objectVersion,
          enabled: enabled !== false, bindings }], tokens: change ? [change] : [] }
      });
    },
    // A durable dispatch fence precedes the only socket write. Death after
    // the fence is ambiguous; no recovery or replay path sends again.
    async mark(identity: Identity, rev: number, delivery: Exclude<Delivery, "not_sent">) {
      const result = await admitWalWrite(db, "wal-receipt", () =>
        db.prepare(`UPDATE idempotency_keys SET receipt=json_set(receipt,'$.delivery',?), updated_at=?
          WHERE operation_id=? AND actor=? AND request_digest=? AND status='committed' AND runtime_ack=1
            AND policy_rev=? AND policy_rev=(SELECT policy_rev FROM authority_metadata WHERE singleton=1)
            AND json_extract(receipt,'$.delegated.action')='issue'
            AND json_extract(receipt,'$.delivery') IS ?`).run(delivery, new Date().toISOString(),
            identity.operationId, identity.actor, identity.requestDigest, rev, delivery === "received" ? "unconfirmed" : null));
      if (result.changes !== 1) throw new Error("credential_dispatch_unconfirmed");
    }
  };
}
