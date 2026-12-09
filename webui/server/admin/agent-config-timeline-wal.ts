/**
 * RWD-FUP-10 — when Agent/Token writes go through WAL, the audit
 * `config_change_log` may stay empty. Fall back to WAL token issue times so
 * the Agent list still shows a created / updated timeline.
 */
import { access } from "node:fs/promises";
import path from "node:path";
import { openPrivateAccessReader } from "../access-store/wal-location.js";

export type AgentConfigTimelineFill = {
  createdAt?: string;
  configUpdatedAt?: string;
};

export async function fillAgentConfigTimelineFromWal(
  projectRoot: string,
  missingIds: readonly string[],
  into: Map<string, AgentConfigTimelineFill>
): Promise<void> {
  if (missingIds.length === 0) return;
  const dbPath = path.join(projectRoot, ".ktx-ui", "security.sqlite");
  try {
    await access(dbPath);
  } catch {
    return;
  }
  let reader: Awaited<ReturnType<typeof openPrivateAccessReader>> | undefined;
  try {
    reader = await openPrivateAccessReader(projectRoot);
    const mig = reader.db.prepare("SELECT status FROM migration_state WHERE singleton = 1").pluck().get();
    if (mig !== "completed") return;
    const placeholders = missingIds.map(() => "?").join(", ");
    const rows = reader.db.prepare(
      `SELECT agent_id AS id,
              MIN(issued_at) AS created_at,
              MAX(issued_at) AS updated_at
       FROM tokens
       WHERE agent_id IN (${placeholders})
       GROUP BY agent_id`
    ).all(...missingIds) as Array<{ id: string; created_at: string | null; updated_at: string | null }>;
    for (const row of rows) {
      if (!row.id) continue;
      into.set(row.id, {
        createdAt: row.created_at ?? undefined,
        configUpdatedAt: row.updated_at ?? undefined
      });
    }
  } catch {
    // Timeline is best-effort; leave audit-only results.
  } finally {
    reader?.close();
  }
}
