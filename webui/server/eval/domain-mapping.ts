/**
 * REQ-030-025 D5 / O1 / O3 / SC-07 — publish impact → Eval domain mapping.
 *
 * The mapping produces stable, real Eval domain ids only:
 *   pl / cash / asset / token / gpu
 * A physical table name is NEVER returned as a domain. Unknown artifacts are
 * omitted (empty mapping → no smoke enqueue, never domain "all").
 */

export const EVAL_DOMAIN_IDS = ["pl", "cash", "asset", "token", "gpu"] as const;
export type EvalDomainId = (typeof EVAL_DOMAIN_IDS)[number];

export const EVAL_DOMAIN_TITLES: Record<EvalDomainId, string> = Object.fromEntries([
  ["pl", "损益"],
  ["cash", "资金"],
  ["asset", "资产"],
  ["token", "Token"],
  ["gpu", "GPU"]
]) as Record<EvalDomainId, string>;

export function isEvalDomainId(value: unknown): value is EvalDomainId {
  return typeof value === "string" && (EVAL_DOMAIN_IDS as readonly string[]).includes(value);
}

/**
 * Known demo paths → domain id. This table intentionally covers the demo
 * content roots; customer content roots may map to nothing and then stay
 * `needs_review` skeleton-only (O1).
 */
export const KNOWN_DEMO_DOMAIN_PATHS: Record<string, EvalDomainId> = {
  "semantic-layer/mysql-aliyun/asset_finance.yaml": "asset",
  "semantic-layer/mysql-aliyun/gpu_cost.yaml": "gpu",
  "semantic-layer/mysql-aliyun/pl_income_statement.yaml": "pl",
  "semantic-layer/mysql-aliyun/cash_flow.yaml": "cash",
  "semantic-layer/mysql-aliyun/token_usage.yaml": "token",
  "semantic-layer/dataforai/kx_vw_income_statement_detail.yaml": "pl",
  "semantic-layer/dataforai/kx_vw_cash_flow_statement_detail.yaml": "cash",
  "semantic-layer/dataforai/kx_vw_balance_sheet_detail.yaml": "asset",
  "semantic-layer/lucy-ops/ops_tokens.yaml": "token",
  "semantic-layer/sql_server/dwd_cost_gpu_server_price_info_dtl.yaml": "gpu"
};

const DOMAIN_PATTERNS: Array<{ domain: EvalDomainId; pattern: RegExp }> = [
  { domain: "pl", pattern: /(^|[._/\-\s])(pl|pnl|p_l|profit_loss|profit|income_statement)($|[._/\-\s])/i },
  { domain: "cash", pattern: /(^|[._/\-\s])(cash|cashflow|cash_flow|bank|fund)($|[._/\-\s])/i },
  { domain: "asset", pattern: /(^|[._/\-\s])(asset|assets|asset_finance|balance_sheet|fixed_asset|inventory)($|[._/\-\s])/i },
  { domain: "token", pattern: /(^|[._/\-\s])(token|tokens|token_usage|llm_token)($|[._/\-\s])/i },
  { domain: "gpu", pattern: /(^|[._/\-\s])(gpu|gpu_cost|gpu_billing)($|[._/\-\s])/i }
];

type IdentityLike = {
  connectionId?: unknown;
  schema?: unknown;
  table?: unknown;
};

export type EvalDomainArtifactDescriptor = {
  identity?: IdentityLike;
  table?: unknown;
  schema?: unknown;
  connectionId?: unknown;
  filePath?: unknown;
  logicalPath?: unknown;
  domain?: unknown;
  changeType?: unknown;
};

export type PublishImpactLike = {
  tables?: Array<{ identity?: IdentityLike; reasons?: Array<{ filePath?: unknown }> }>;
  wikiChanges?: Array<{ filePath?: unknown }>;
  schemaChanges?: Array<{ connectionId?: unknown; schema?: unknown }>;
  otherChanges?: Array<{ filePath?: unknown }>;
  evalDomains?: unknown;
};

function stringsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value === "number") return [String(value)];
  return [];
}

function domainFromPathOrToken(raw: string): EvalDomainId | null {
  const normalized = raw.replace(/\\/g, "/").trim();
  if (!normalized) return null;

  const known = KNOWN_DEMO_DOMAIN_PATHS[normalized];
  if (known) return known;

  // evals/<domain>/... paths are explicitly domain-scoped.
  const evalMatch = /^evals\/([^/]+)\//i.exec(normalized);
  if (evalMatch && isEvalDomainId(evalMatch[1])) return evalMatch[1];

  for (const { domain, pattern } of DOMAIN_PATTERNS) {
    if (pattern.test(normalized)) return domain;
  }
  return null;
}

/**
 * Maps either a publish impact or a list/descriptor of artifacts to real Eval
 * domain ids. The returned list is de-duplicated and ordered by
 * `EVAL_DOMAIN_IDS`; unknown artifacts are omitted.
 */
export function mapImpactToEvalDomains(
  impact: PublishImpactLike | ReadonlyArray<string | EvalDomainArtifactDescriptor> | EvalDomainArtifactDescriptor | null | undefined
): EvalDomainId[] {
  if (!impact) return [];
  const found = new Set<EvalDomainId>();

  const considerText = (value: string | null | undefined) => {
    if (!value) return;
    const domain = domainFromPathOrToken(value);
    if (domain) found.add(domain);
  };

  const considerDescriptor = (descriptor: EvalDomainArtifactDescriptor | null | undefined) => {
    if (!descriptor || typeof descriptor !== "object") return;
    const identity = descriptor.identity && typeof descriptor.identity === "object"
      ? descriptor.identity
      : null;
    const parts: unknown[] = [];
    if (identity) {
      parts.push(identity.connectionId, identity.schema, identity.table);
    }
    parts.push(
      descriptor.connectionId,
      descriptor.schema,
      descriptor.table,
      descriptor.filePath,
      descriptor.logicalPath
    );
    for (const part of parts) {
      for (const text of stringsOf(part)) considerText(text);
    }
    // An explicit domain is accepted only when it names one of the five stable ids.
    if (isEvalDomainId(descriptor.domain)) found.add(descriptor.domain);
  };

  if (Array.isArray(impact)) {
    for (const item of impact) {
      if (typeof item === "string") considerText(item);
      else considerDescriptor(item as EvalDomainArtifactDescriptor);
    }
  } else {
    const record = impact as PublishImpactLike & EvalDomainArtifactDescriptor;
    // A direct descriptor (not an impact object) is also accepted.
    if (!record.tables && !record.wikiChanges && !record.schemaChanges && !record.otherChanges) {
      considerDescriptor(record);
    }
    if (Array.isArray(record.evalDomains)) {
      for (const domain of record.evalDomains) {
        if (isEvalDomainId(domain)) found.add(domain);
      }
    }
    for (const table of record.tables ?? []) {
      considerDescriptor({ identity: table?.identity });
      for (const reason of table?.reasons ?? []) {
        for (const text of stringsOf(reason?.filePath)) considerText(text);
      }
    }
    for (const wiki of record.wikiChanges ?? []) {
      for (const text of stringsOf(wiki?.filePath)) considerText(text);
    }
    for (const schemaChange of record.schemaChanges ?? []) {
      considerDescriptor({
        connectionId: schemaChange?.connectionId,
        schema: schemaChange?.schema
      });
    }
    for (const other of record.otherChanges ?? []) {
      for (const text of stringsOf(other?.filePath)) considerText(text);
    }
  }

  return EVAL_DOMAIN_IDS.filter((domain) => found.has(domain));
}

export function domainTitlesFor(domains: ReadonlyArray<EvalDomainId>): string[] {
  return domains.map((domain) => EVAL_DOMAIN_TITLES[domain]);
}
