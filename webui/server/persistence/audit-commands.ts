import { executeRebuild } from "./rebuild-commands.js";
import * as audit from "../proxy/audit.js";
import { setLedgerSeqResolver } from "../proxy/audit-reconcile.js";
import { getProjectionSource, readSequence, closeProjectionSource } from "./projection-source.js";

export async function execute(kind: string, payload: unknown, root: string, remainingMs: number): Promise<unknown> {
  const deadline = performance.now() + remainingMs;
  try {
    await getProjectionSource(root);
  } catch {
    // Allow a cold start before the security ledger is created.
  }
  const watermark = () => {
    try {
      return readSequence(root);
    } catch {
      // Preserve an unknown watermark when the security source is unavailable.
      return null;
    }
  };
  setLedgerSeqResolver(async () => watermark());
  const left = deadline - performance.now();
  if (left <= 0) throw new Error("audit_writer_deadline");
  audit.configureAuditWriter(watermark, left);
  switch (kind) {
    case "audit.rebuildProof": {
      const { dbPath, userId, watermark } = payload as { dbPath: string; userId: string; watermark: string };
      const db = await audit.getAuditDatabase();
      if (db.name !== dbPath) throw new Error("rebuild_target_mismatch");
      const row = db.prepare("SELECT status, watermark FROM inferred_rebuild_state WHERE user_id = ?")
        .get(userId) as { status: string; watermark: string } | undefined;
      if (!row || row.watermark !== watermark || !["in_progress", "complete"].includes(row.status)) {
        throw new Error("rebuild_unverified");
      }
      return row.status;
    }
    case "audit.rebuild": return executeRebuild(await audit.getAuditDatabase(), payload as Parameters<typeof executeRebuild>[1]);
    case "audit.open":
      await audit.openProxyAuditDb();
      return audit.lastForeignKeyCheckMs();
    case "audit.baseline": return audit.ensureAttributionJournalBaseline();
    case "audit.sqliteStatus": return audit.getAuditSqliteStatus();
    case "audit.confirmLog": {
      const [entry, sources] = payload as Parameters<typeof audit.persistLog>;
      if (!entry.operationId) throw new Error("audit_operation_required");
      return audit.persistLog(entry, sources, false, true);
    }
    case "audit.log": return audit.persistLog(...payload as Parameters<typeof audit.persistLog>);
    case "audit.ensureSkillAuditReady": return audit.ensureSkillAuditReady(...payload as Parameters<typeof audit.ensureSkillAuditReady>);
    case "audit.loadBudgetState": return audit.loadBudgetState(...payload as Parameters<typeof audit.loadBudgetState>);
    case "audit.saveBudgetState": return audit.saveBudgetState(...payload as Parameters<typeof audit.saveBudgetState>);
    case "audit.listBudgetScopes": return audit.listBudgetScopes(...payload as Parameters<typeof audit.listBudgetScopes>);
    case "audit.writeAuthFailureLog": return audit.writeAuthFailureLog(...payload as Parameters<typeof audit.writeAuthFailureLog>);
    case "audit.writeAccessLogSources": return audit.writeAccessLogSources(...payload as Parameters<typeof audit.writeAccessLogSources>);
    case "audit.writeConversationTurn": return audit.writeConversationTurn(...payload as Parameters<typeof audit.writeConversationTurn>);
    case "audit.registerInquiry": return audit.registerInquiry(...payload as Parameters<typeof audit.registerInquiry>);
    case "audit.attributeInquiryCall": return audit.attributeInquiryCall(...payload as Parameters<typeof audit.attributeInquiryCall>);
    case "audit.purgeExpiredConversationTurns": return audit.purgeExpiredConversationTurns(...payload as Parameters<typeof audit.purgeExpiredConversationTurns>);
    case "audit.bindPriorSessionCalls": return audit.bindPriorSessionCalls(...payload as Parameters<typeof audit.bindPriorSessionCalls>);
    default: throw new Error("unknown_audit_command");
  }
}

export async function close(): Promise<void> {
  closeProjectionSource();
  await audit.closeAuditDb();
}
