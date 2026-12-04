import type { AccessDataPlaneReader } from "../access-store/types.js";
import type { WalOperationReceiptLookup } from "../access-store/wal-receipt-status.js";
import type { ControlActiveConfirmation } from "./ops-authority-seam.js";

/** Confirm the exact WAL generation against both durable and active authority. */
export function createCurrentWalWriteProof(input: {
  reader: Pick<AccessDataPlaneReader, "loadColdProof">;
  receipts: WalOperationReceiptLookup;
  confirmCurrent?: (expected: { operationId: string; rev: number; version: string }) => Promise<boolean>;
}): ControlActiveConfirmation {
  return async ({ operationId, policyRev, version }) => {
    if (!operationId || policyRev === null || !input.confirmCurrent) return false;
    const expected = { operationId, rev: policyRev, version };

    const hasCurrentEvidence = async (): Promise<boolean> => {
      const read = await input.reader.loadColdProof();
      if (read.status !== "ok") return false;
      const { snapshot } = read;
      if (snapshot.recovery.required || snapshot.guards.length > 0 || snapshot.version !== version ||
          snapshot.policyRev !== policyRev || snapshot.policyRevision?.operationId !== operationId) {
        return false;
      }
      const receipt = input.receipts.lookupOperationReceipt(operationId);
      return receipt.kind === "committed" && receipt.operationId === operationId &&
        receipt.policyRev === policyRev && receipt.runtimeAck;
    };

    try {
      if (!(await hasCurrentEvidence())) return false;
      if (!(await input.confirmCurrent(expected))) return false;
      // Discard a reply if the authority moved or a guard appeared during the IPC exchange.
      return await hasCurrentEvidence();
    } catch {
      return false;
    }
  };
}
