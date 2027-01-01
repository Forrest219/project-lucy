import type Database from "better-sqlite3";
import { DEFAULT_TOKEN_PROTOCOLS_JSON, parseStoredTokenProtocols } from "./token-protocols.js";

export interface WalDocumentRoleRow {
  readonly role_id: string;
  readonly enabled: 0 | 1;
  readonly spec: string;
}

export interface WalDocumentAgentRow {
  readonly agent_id: string;
  readonly enabled: 0 | 1;
  readonly bindings: string;
}

export interface WalDocumentTokenRow {
  readonly token_hash: string;
  readonly agent_id: string;
  readonly issued_at: string;
  readonly expires_at: string | null;
  readonly protocols?: string;
  readonly metadata: string;
}

export interface WalDocumentTemplateRow {
  readonly template_id: string;
  readonly spec: string;
}

/**
 * Authenticated raw rows backing the canonical compatibility document. Either the
 * durable rows read inside the caller's snapshot (`readWalAccessDocument`) or the
 * projected post-change rows derived from the sealed prepared rows inside
 * `prepareWalJointRows` — both ends MUST flow through the single canonical
 * `projectWalAccessDocument` so a projection can never drift from a real commit.
 */
export interface WalAccessDocumentRows {
  readonly metadataJson: string;
  readonly roles: readonly WalDocumentRoleRow[];
  readonly agents: readonly WalDocumentAgentRow[];
  readonly tokens: readonly WalDocumentTokenRow[];
  readonly templates: readonly WalDocumentTemplateRow[];
}

function document(json: string): Record<string, unknown> {
  const value: unknown = JSON.parse(json);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("access_document_unverified");
  return value as Record<string, unknown>;
}

/** SQLite `COLLATE BINARY` semantics: a byte-wise compare of the UTF-8 encoding (NOT UTF-16 code units). */
function compareBinaryUtf8(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

type OrdinalKey = { readonly cls: 0 | 1; readonly num: number; readonly text: string };

/**
 * SQLite `COALESCE(json_extract(doc, '$.ordinal'), 0)` parity: JSON `null` or an absent
 * key collapses to the numeric 0; JSON booleans surface as 1 / 0; numbers stay numeric;
 * everything else sorts as TEXT — and the numeric class always sorts before TEXT.
 */
function ordinalKey(record: Record<string, unknown>): OrdinalKey {
  const value = record.ordinal;
  if (value === null || value === undefined) return { cls: 0, num: 0, text: "" };
  if (typeof value === "boolean") return { cls: 0, num: value ? 1 : 0, text: "" };
  if (typeof value === "number") return { cls: 0, num: value, text: "" };
  return { cls: 1, num: 0, text: typeof value === "string" ? value : (JSON.stringify(value) ?? "") };
}

function compareOrdinals(left: OrdinalKey, right: OrdinalKey): number {
  if (left.cls !== right.cls) return left.cls - right.cls;
  return left.cls === 0 ? left.num - right.num : compareBinaryUtf8(left.text, right.text);
}

/**
 * The ONE canonical access-document projection. Pure: no SQL, no I/O, no clock.
 * Ordering and filtering exactly match what the SQL projection produced before:
 * roles restricted to `enabled=1` and ordered by `role_id COLLATE BINARY`, agents by
 * `(COALESCE(json_extract(bindings,'$.ordinal'),0), agent_id COLLATE BINARY)`, tokens by
 * `(agent_id COLLATE BINARY, COALESCE(json_extract(metadata,'$.ordinal'),0), token_hash
 * COLLATE BINARY)`, templates by `template_id COLLATE BINARY`, `row_policy_templates`
 * omitted while no template rows exist, agents without tokens carry `tokens: []`.
 */
export function projectWalAccessDocument(rows: WalAccessDocumentRows): Record<string, unknown> {
  const metadata = document(rows.metadataJson);
  if (["roles", "users", "tokens", "row_policy_templates"].some((key) => Object.hasOwn(metadata, key))) {
    throw new Error("access_document_metadata_unverified");
  }

  const roles = rows.roles
    .filter((row) => row.enabled === 1)
    .map((row) => ({ role_id: row.role_id, spec: row.spec }))
    .sort((a, b) => compareBinaryUtf8(a.role_id, b.role_id));
  const agents = rows.agents
    .map((row) => ({ row, fields: document(row.bindings) }))
    .sort((a, b) => compareOrdinals(ordinalKey(a.fields), ordinalKey(b.fields)) ||
      compareBinaryUtf8(a.row.agent_id, b.row.agent_id));
  const tokenRows = rows.tokens
    .map((row) => ({ row, fields: document(row.metadata) }))
    .sort((a, b) => compareBinaryUtf8(a.row.agent_id, b.row.agent_id) ||
      compareOrdinals(ordinalKey(a.fields), ordinalKey(b.fields)) ||
      compareBinaryUtf8(a.row.token_hash, b.row.token_hash));
  const templates = [...rows.templates].sort((a, b) => compareBinaryUtf8(a.template_id, b.template_id));

  const byAgent = new Map<string, Record<string, unknown>[]>();
  for (const { row, fields: tokenMetadata } of tokenRows) {
    const { ordinal, ...fields } = tokenMetadata;
    if (Object.hasOwn(fields, "value") || !/^sha256:[0-9a-f]{64}$/.test(row.token_hash)) throw new Error("access_token_unverified");
    const rawProtocols = row.protocols ?? DEFAULT_TOKEN_PROTOCOLS_JSON;
    const parsedProtocols = parseStoredTokenProtocols(rawProtocols);
    const isDefaultMcpOnly =
      parsedProtocols.ok && parsedProtocols.protocols.length === 1 && parsedProtocols.protocols[0] === "mcp";
    const protocolFields = !parsedProtocols.ok
      ? { protocols: [] as string[], protocols_corrupted: true, protocols_corrupted_reason: parsedProtocols.reason }
      : isDefaultMcpOnly
        ? {}
        : { protocols: [...parsedProtocols.protocols] };
    const entries = byAgent.get(row.agent_id) ?? [];
    entries.push({ ...fields, hash: row.token_hash, created: row.issued_at, expires_at: row.expires_at, ...protocolFields });
    byAgent.set(row.agent_id, entries);
  }
  return {
    ...metadata,
    roles: Object.fromEntries(roles.map(({ role_id, spec }) => [role_id, document(spec)])),
    users: agents.map(({ row, fields: bindings }) => {
      const { ordinal, ...fields } = bindings;
      return { ...fields, id: row.agent_id, enabled: row.enabled === 1, tokens: byAgent.get(row.agent_id) ?? [] };
    }),
    ...(templates.length > 0 ? { row_policy_templates: Object.fromEntries(
      templates.map(({ template_id, spec }) => [template_id, document(spec)])
    ) } : {})
  };
}

/** Reconstruct the canonical compatibility document from authoritative rows in the caller's read transaction. */
export function readWalAccessDocument(db: Database.Database): Record<string, unknown> {
  return projectWalAccessDocument({
    metadataJson: db.prepare("SELECT access_document_metadata FROM authority_metadata WHERE singleton = 1")
      .pluck().get() as string,
    roles: db.prepare("SELECT role_id, enabled, spec FROM roles").all() as WalDocumentRoleRow[],
    agents: db.prepare("SELECT agent_id, enabled, bindings FROM agents").all() as WalDocumentAgentRow[],
    tokens: db.prepare("SELECT token_hash, agent_id, issued_at, expires_at, protocols, metadata FROM tokens").all() as WalDocumentTokenRow[],
    templates: db.prepare("SELECT template_id, spec FROM row_policy_templates").all() as WalDocumentTemplateRow[]
  });
}
