/**
 * REQ-0172 B-2 — control-plane per-connection capability snapshot registry.
 *
 * Authority: docs/specs/lucy-20261202-wide-role-cartesian-elimination-spec.md
 * 「快路径权威代次（B-2）」.
 *
 * Live probing (`resolveServerCatalogCapability` / `row-policy-capability.ts`)
 * cannot alone prove an immutable generation under the connection write fence.
 * This registry holds VERSIONED snapshots (config version, driver capability,
 * status, reason) that producers register only when the connection write fence
 * owns the diagnosis. Capability diagnosis, connection config change, and
 * failure recovery MUST invalidate before any new proof may be minted.
 *
 * Absence of a registered snapshot is honest incompleteness → callers fall
 * back to strict recompute. This module never fabricates readiness from TTL,
 * mtime, watchers, or the request-scoped capability cache.
 */

import { sha256Hex, stableJson } from "../config-digest.js";

export type ConnectionCapabilityStatus = "proven" | "unknown";

/** One connection's fence-owned capability snapshot. */
export interface ConnectionCapabilitySnapshot {
  connectionId: string;
  /** Monotonic per-connection snapshot version (advances on every register). */
  snapshotVersion: number;
  /** Digest / version of the connection config inputs that bound this snapshot. */
  configVersion: string;
  driver: string;
  status: ConnectionCapabilityStatus;
  reason: string;
}

export interface ConnectionCapabilitySnapshotRecord extends ConnectionCapabilitySnapshot {
  /** sha256 of the canonical snapshot fields (excludes nothing material). */
  digest: string;
}

export interface ConnectionCapabilityRegistryView {
  /** Monotonic registry generation — advances on every register / invalidate. */
  registryVersion: number;
  /** Digest over the sorted (connectionId, digest) pairs currently held. */
  digest: string;
  snapshots: ReadonlyMap<string, ConnectionCapabilitySnapshotRecord>;
}

const CAPABILITY_SNAPSHOT_VOCABULARY = "v0.40-connection-capability-snapshot-1";

function normalizeConnectionId(connectionId: string): string {
  return connectionId.trim().toLowerCase();
}

export function digestConnectionCapabilitySnapshot(
  snapshot: Omit<ConnectionCapabilitySnapshot, "snapshotVersion"> & { snapshotVersion: number }
): string {
  return sha256Hex(
    stableJson({
      vocabulary: CAPABILITY_SNAPSHOT_VOCABULARY,
      connectionId: normalizeConnectionId(snapshot.connectionId),
      snapshotVersion: snapshot.snapshotVersion,
      configVersion: snapshot.configVersion,
      driver: snapshot.driver,
      status: snapshot.status,
      reason: snapshot.reason
    })
  );
}

export interface ConnectionCapabilitySnapshotRegistry {
  /** Register / replace the snapshot for one connection under the write fence. */
  register(snapshot: Omit<ConnectionCapabilitySnapshot, "snapshotVersion"> & { snapshotVersion?: number }): ConnectionCapabilitySnapshotRecord;
  /** Invalidate one connection, or `"*"` for the whole registry. */
  invalidate(connectionIdOrAll: string): void;
  /** Read the current record for one connection (undefined = unregistered). */
  get(connectionId: string): ConnectionCapabilitySnapshotRecord | undefined;
  /** Read a closed view over the requested connection ids (missing → absent). */
  read(connectionIds: readonly string[]): {
    registryVersion: number;
    digest: string | null;
    complete: boolean;
    missing: string[];
    records: ConnectionCapabilitySnapshotRecord[];
  };
  /** Diagnostics. */
  size(): number;
  registryVersion(): number;
  /** Test helper — wipe everything. */
  clear(): void;
}

function digestRegistry(records: readonly ConnectionCapabilitySnapshotRecord[]): string {
  const entries = records
    .map((record) => ({
      connectionId: normalizeConnectionId(record.connectionId),
      digest: record.digest
    }))
    .sort((a, b) => a.connectionId.localeCompare(b.connectionId));
  return sha256Hex(stableJson({ vocabulary: CAPABILITY_SNAPSHOT_VOCABULARY, entries }));
}

/** Isolated registries for tests; production uses {@link sharedConnectionCapabilitySnapshotRegistry}. */
export function createConnectionCapabilitySnapshotRegistry(): ConnectionCapabilitySnapshotRegistry {
  const byId = new Map<string, ConnectionCapabilitySnapshotRecord>();
  let version = 0;

  const bump = (): void => {
    version += 1;
  };

  return {
    register(input) {
      const connectionId = normalizeConnectionId(input.connectionId);
      if (!connectionId) throw new TypeError("connection capability snapshot requires connectionId");
      if (!input.configVersion?.trim()) throw new TypeError("connection capability snapshot requires configVersion");
      if (input.status !== "proven" && input.status !== "unknown") {
        throw new TypeError("connection capability snapshot status must be proven|unknown");
      }
      const previous = byId.get(connectionId);
      const previousVersion = previous?.snapshotVersion ?? 0;
      // Spec B-2: snapshot versions are monotonic per connection. Callers may
      // supply an explicit version only when it strictly advances; regressions
      // and non-positive values fall back to previous+1 (never rewind).
      const snapshotVersion =
        typeof input.snapshotVersion === "number" &&
        Number.isSafeInteger(input.snapshotVersion) &&
        input.snapshotVersion > previousVersion
          ? input.snapshotVersion
          : previousVersion + 1;
      const base: ConnectionCapabilitySnapshot = {
        connectionId,
        snapshotVersion,
        configVersion: input.configVersion.trim(),
        driver: (input.driver ?? "").trim().toLowerCase(),
        status: input.status,
        reason: input.reason.trim()
      };
      const record: ConnectionCapabilitySnapshotRecord = {
        ...base,
        digest: digestConnectionCapabilitySnapshot(base)
      };
      byId.set(connectionId, record);
      bump();
      return record;
    },

    invalidate(connectionIdOrAll) {
      if (connectionIdOrAll === "*") {
        if (byId.size === 0 && version === 0) return;
        byId.clear();
        bump();
        return;
      }
      const key = normalizeConnectionId(connectionIdOrAll);
      if (!byId.has(key)) return;
      byId.delete(key);
      bump();
    },

    get(connectionId) {
      return byId.get(normalizeConnectionId(connectionId));
    },

    read(connectionIds) {
      const missing: string[] = [];
      const records: ConnectionCapabilitySnapshotRecord[] = [];
      const seen = new Set<string>();
      for (const raw of connectionIds) {
        const id = normalizeConnectionId(raw);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const record = byId.get(id);
        if (!record) {
          missing.push(id);
          continue;
        }
        records.push(record);
      }
      const complete = missing.length === 0 && seen.size > 0;
      // Empty request set is "vacuously complete" only when the caller asked for
      // nothing — still not a proof token for a non-empty impact surface.
      const vacuous = seen.size === 0;
      return {
        registryVersion: version,
        digest: vacuous ? null : complete ? digestRegistry(records) : null,
        complete: vacuous ? false : complete,
        missing,
        records
      };
    },

    size() {
      return byId.size;
    },

    registryVersion() {
      return version;
    },

    clear() {
      byId.clear();
      version = 0;
    }
  };
}

/** Control-plane process registry. Restart wipes all proofs (same as B-1). */
export const sharedConnectionCapabilitySnapshotRegistry: ConnectionCapabilitySnapshotRegistry =
  createConnectionCapabilitySnapshotRegistry();
