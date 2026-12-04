import { stableJson } from "../config-digest.js";
import { createLegacyAccessStore } from "./legacy.js";
import { openPrivateAccessWriter } from "./wal-location.js";
import { captureLegacyMigrationBackup } from "./wal-migration-backup.js";
import { importLegacyMigration } from "./wal-migration-import.js";
import { prepareLegacyMigration } from "./wal-migration-preparation.js";
import { openWalDataPlaneReader } from "./wal-reader.js";

/** Run with legacy authorization writes quiesced. A successful import is still awaiting live Proxy activation. */
export async function stageWalAuthorityMigration(projectRoot: string) {
  const { dataPlane: legacy } = createLegacyAccessStore({ projectRoot });
  try {
    const backup = await captureLegacyMigrationBackup(projectRoot, legacy);
    const prepared = await prepareLegacyMigration(backup);
    const latest = await legacy.loadColdProof();
    const prior = backup.snapshot;
    if (latest.status !== "ok" || latest.snapshot.version !== prior.version || latest.snapshot.raw !== prior.raw ||
        latest.snapshot.recovery.required || latest.snapshot.guards.length > 0 ||
        stableJson(latest.snapshot.revokedTokens) !== stableJson(prior.revokedTokens)) {
      throw new Error("migration_legacy_authority_changed");
    }
    const connection = await openPrivateAccessWriter(projectRoot);
    try {
      const result = importLegacyMigration(connection, prepared.payload, prepared.digests);
      if (result.status !== "imported" && result.status !== "noop") return result;
      const reader = await openWalDataPlaneReader(projectRoot);
      try {
        const proof = await reader.loadColdProof();
        if (proof.status !== "ok" || proof.snapshot.recovery.required || proof.snapshot.policyRev !== result.policyRev ||
            stableJson(proof.snapshot.revokedTokens) !== stableJson(prior.revokedTokens)) {
          throw new Error("migration_imported_authority_unverified");
        }
      } finally {
        await reader.close();
      }
      return result;
    } finally {
      connection.close();
    }
  } finally {
    await legacy.close();
  }
}
