import type Database from "better-sqlite3";

type StoredRole = { role_id: string; spec: string };
type StoredAgent = { agent_id: string; enabled: 0 | 1; bindings: string };
type StoredToken = { token_hash: string; agent_id: string; issued_at: string; expires_at: string | null; metadata: string };
type StoredTemplate = { template_id: string; spec: string };

function document(json: string): Record<string, unknown> {
  const value: unknown = JSON.parse(json);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("access_document_unverified");
  return value as Record<string, unknown>;
}

/** Reconstruct the canonical compatibility document from authoritative rows in the caller's read transaction. */
export function readWalAccessDocument(db: Database.Database): Record<string, unknown> {
  const metadata = document(db.prepare("SELECT access_document_metadata FROM authority_metadata WHERE singleton = 1")
    .pluck().get() as string);
  if (["roles", "users", "tokens", "row_policy_templates"].some((key) => Object.hasOwn(metadata, key))) {
    throw new Error("access_document_metadata_unverified");
  }
  const roles = db.prepare("SELECT role_id, spec FROM roles WHERE enabled=1 ORDER BY role_id COLLATE BINARY").all() as StoredRole[];
  const agents = db.prepare(`SELECT agent_id, enabled, bindings FROM agents
    ORDER BY COALESCE(json_extract(bindings, '$.ordinal'), 0), agent_id COLLATE BINARY`).all() as StoredAgent[];
  const tokenRows = db.prepare(`SELECT token_hash, agent_id, issued_at, expires_at, metadata FROM tokens
    ORDER BY agent_id COLLATE BINARY, COALESCE(json_extract(metadata, '$.ordinal'), 0), token_hash COLLATE BINARY`).all() as StoredToken[];
  const templates = db.prepare("SELECT template_id, spec FROM row_policy_templates ORDER BY template_id COLLATE BINARY").all() as StoredTemplate[];

  const byAgent = new Map<string, Record<string, unknown>[]>();
  for (const row of tokenRows) {
    const { ordinal, ...fields } = document(row.metadata);
    if (Object.hasOwn(fields, "value") || !/^sha256:[0-9a-f]{64}$/.test(row.token_hash)) throw new Error("access_token_unverified");
    const entries = byAgent.get(row.agent_id) ?? [];
    entries.push({ ...fields, hash: row.token_hash, created: row.issued_at, expires_at: row.expires_at });
    byAgent.set(row.agent_id, entries);
  }
  return {
    ...metadata,
    roles: Object.fromEntries(roles.map(({ role_id, spec }) => [role_id, document(spec)])),
    users: agents.map(({ agent_id, enabled, bindings }) => {
      const { ordinal, ...fields } = document(bindings);
      return { ...fields, id: agent_id, enabled: enabled === 1, tokens: byAgent.get(agent_id) ?? [] };
    }),
    ...(templates.length > 0 ? { row_policy_templates: Object.fromEntries(
      templates.map(({ template_id, spec }) => [template_id, document(spec)])
    ) } : {})
  };
}
