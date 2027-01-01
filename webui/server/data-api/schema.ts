/**
 * REQ-0198 v1.7 — Single-source runtime validation schemas & OpenAPI 3.1 generator.
 *
 * Contract:
 * - Strict JSON parsing: rejects duplicate JSON keys and explicit `null` values in query request.
 * - Rejects undeclared fields, SQL-like fields, ad-hoc `{ expr, name }` measures, raw string filters,
 *   `mode: "detail"`, `page`, `offset`, `cursor`.
 * - OpenAPI 3.1 document (`/api/v1/data/openapi.json`) is generated directly from these schemas
 *   and is exempt from the `{ data, meta }` envelope (Spec D4).
 */

import { z } from "zod";

export const DATA_API_ERROR_CODES = [
  "INVALID_QUERY_CONTRACT",
  "UNAUTHORIZED",
  "PROTOCOL_FORBIDDEN",
  "ACCESS_DENIED",
  "AUTHORIZATION_REVOKED",
  "DATA_API_RATE_LIMITED",
  "DATA_API_UNAVAILABLE",
  "DATA_API_TIMEOUT",
  "INVALID_CURSOR",
  "CURSOR_STALE",
  "CURSOR_EXPIRED",
  "AMOUNT_PRECISION_UNAVAILABLE",
  "RESULT_TOO_LARGE",
  "SEMANTIC_VERSION_CHANGED",
  "REQUIRED_FILTER_MISSING"
] as const;

export type DataApiErrorCode = (typeof DATA_API_ERROR_CODES)[number];

/**
 * Strict JSON parser that detects duplicate keys in any object before `JSON.parse`.
 * Also detects raw top-level / nested syntax errors cleanly.
 */
export function parseStrictJsonNoDuplicateKeys(
  rawText: string
): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly reason: string } {
  let i = 0;
  const n = rawText.length;

  const skipWs = () => {
    while (i < n) {
      const ch = rawText.charCodeAt(i);
      if (ch === 32 || ch === 9 || ch === 10 || ch === 13) i++;
      else break;
    }
  };

  const readString = (): string | null => {
    if (rawText[i] !== '"') return null;
    const start = i;
    i++;
    while (i < n) {
      const ch = rawText[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i++;
        try {
          return JSON.parse(rawText.slice(start, i)) as string;
        } catch {
          return null;
        }
      }
      i++;
    }
    return null;
  };

  const checkValue = (): string | null => {
    skipWs();
    if (i >= n) return "unexpected_eof";
    const ch = rawText[i];
    if (ch === '"') {
      return readString() === null ? "invalid_string" : null;
    }
    if (ch === "{") {
      i++;
      skipWs();
      const keys = new Set<string>();
      if (rawText[i] === "}") {
        i++;
        return null;
      }
      while (i < n) {
        skipWs();
        const key = readString();
        if (key === null) return "invalid_object_key";
        if (keys.has(key)) return `duplicate_json_key:${key}`;
        keys.add(key);
        skipWs();
        if (rawText[i] !== ":") return "expected_colon";
        i++;
        const valErr = checkValue();
        if (valErr) return valErr;
        skipWs();
        if (rawText[i] === ",") {
          i++;
          continue;
        }
        if (rawText[i] === "}") {
          i++;
          return null;
        }
        return "expected_comma_or_brace";
      }
      return "unterminated_object";
    }
    if (ch === "[") {
      i++;
      skipWs();
      if (rawText[i] === "]") {
        i++;
        return null;
      }
      while (i < n) {
        const valErr = checkValue();
        if (valErr) return valErr;
        skipWs();
        if (rawText[i] === ",") {
          i++;
          continue;
        }
        if (rawText[i] === "]") {
          i++;
          return null;
        }
        return "expected_comma_or_bracket";
      }
      return "unterminated_array";
    }
    if (rawText.startsWith("true", i)) {
      i += 4;
      return null;
    }
    if (rawText.startsWith("false", i)) {
      i += 5;
      return null;
    }
    if (rawText.startsWith("null", i)) {
      i += 4;
      return null;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      const m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(rawText.slice(i));
      if (!m) return "invalid_number";
      i += m[0].length;
      return null;
    }
    return "unexpected_token";
  };

  const err = checkValue();
  if (err) return { ok: false, reason: err };
  skipWs();
  if (i !== n) return { ok: false, reason: "trailing_characters" };
  try {
    return { ok: true, value: JSON.parse(rawText) };
  } catch {
    return { ok: false, reason: "json_parse_failed" };
  }
}

/** Recursively check whether any property or array item is explicit `null`. */
export function containsExplicitNull(value: unknown): boolean {
  if (value === null) return true;
  if (Array.isArray(value)) return value.some(containsExplicitNull);
  if (typeof value === "object" && value !== undefined) {
    for (const v of Object.values(value as Record<string, unknown>)) {
      if (containsExplicitNull(v)) return true;
    }
  }
  return false;
}

const QUALIFIED_KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

export const DataApiFilterOperatorSchema = z.enum([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "not_in",
  "contains",
  "starts_with",
  "ends_with",
  "between",
  "is_null",
  "is_not_null"
]);

export const DataApiFilterValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.array(z.union([z.string(), z.number().finite(), z.boolean()])).min(1)
]);

export const DataApiStructuredFilterSchema = z
  .object({
    field: z.string().min(1).max(256).regex(QUALIFIED_KEY_RE, "filter field must be source.field"),
    operator: DataApiFilterOperatorSchema,
    value: DataApiFilterValueSchema.optional()
  })
  .strict();

export const DataApiDimensionSchema = z
  .object({
    field: z.string().min(1).max(256).regex(QUALIFIED_KEY_RE, "dimension field must be source.field")
  })
  .strict();

export const DataApiOrderByItemSchema = z
  .object({
    field: z.string().min(1).max(256).regex(QUALIFIED_KEY_RE, "order_by field must be source.field"),
    direction: z.enum(["asc", "desc"])
  })
  .strict();

export const DataApiQueryRequestSchema = z
  .object({
    mode: z.literal("aggregate").optional(),
    connectionId: z.string().min(1).max(256),
    measures: z
      .array(z.string().min(1).max(256).regex(QUALIFIED_KEY_RE, "measure must be source.measure"))
      .min(1, "measures must be a non-empty array of source.measure strings"),
    dimensions: z.array(DataApiDimensionSchema).optional(),
    filters: z.union([DataApiStructuredFilterSchema, z.array(DataApiStructuredFilterSchema)]).optional(),
    segments: z.array(z.string().min(1).max(256)).optional(),
    order_by: z.array(DataApiOrderByItemSchema).optional(),
    limit: z.number().int().min(1).max(5000).optional()
  })
  .strict();

export type DataApiQueryRequest = z.infer<typeof DataApiQueryRequestSchema>;

export const DataApiCatalogScopeSchema = z.enum(["connections", "sources", "all"]);
export type DataApiCatalogScope = z.infer<typeof DataApiCatalogScopeSchema>;

export type ParsedCatalogQuery =
  | {
      readonly mode: "list";
      readonly scope: DataApiCatalogScope;
      readonly connectionId?: string;
      readonly query?: string;
      readonly limit?: number;
    }
  | {
      readonly mode: "targeted";
      readonly connectionId: string;
      readonly source: string;
    };

const LIST_ONLY_PARAMS = new Set(["scope", "query", "limit"]);
const ALLOWED_CATALOG_PARAMS = new Set(["scope", "connectionId", "source", "query", "limit"]);

/**
 * Spec §2.4: List mode and targeted mode are mutually exclusive.
 * Unknown, duplicate, wrong-type, or conflicting query parameters return 400.
 */
export function parseCatalogQueryParams(
  searchParams: URLSearchParams
): { readonly ok: true; readonly parsed: ParsedCatalogQuery } | { readonly ok: false; readonly reason: string } {
  const seen = new Map<string, string>();
  for (const [key, value] of searchParams.entries()) {
    if (!ALLOWED_CATALOG_PARAMS.has(key)) {
      return { ok: false, reason: `unknown_catalog_param:${key}` };
    }
    if (seen.has(key)) {
      return { ok: false, reason: `duplicate_catalog_param:${key}` };
    }
    seen.set(key, value);
  }

  const hasSource = seen.has("source");
  const hasConnectionId = seen.has("connectionId");
  const hasListOnly = [...LIST_ONLY_PARAMS].some((k) => seen.has(k));

  if (hasSource) {
    if (!hasConnectionId) {
      return { ok: false, reason: "targeted_catalog_requires_connectionId_and_source" };
    }
    if (hasListOnly) {
      return { ok: false, reason: "catalog_mode_conflict_targeted_with_list_params" };
    }
    const connectionId = seen.get("connectionId")!.trim();
    const source = seen.get("source")!.trim();
    if (!connectionId || !source) {
      return { ok: false, reason: "targeted_catalog_empty_identifier" };
    }
    return { ok: true, parsed: { mode: "targeted", connectionId, source } };
  }

  const rawScope = seen.get("scope") ?? "all";
  const scopeParsed = DataApiCatalogScopeSchema.safeParse(rawScope);
  if (!scopeParsed.success) {
    return { ok: false, reason: "invalid_catalog_scope" };
  }
  const scope = scopeParsed.data;
  const connectionId = seen.get("connectionId")?.trim();
  if (hasConnectionId && (!connectionId || scope === "connections")) {
    return { ok: false, reason: "connectionId_only_valid_for_sources_or_all_scope" };
  }
  const query = seen.get("query");
  let limit: number | undefined;
  if (seen.has("limit")) {
    const rawLimit = seen.get("limit")!;
    if (!/^[1-9][0-9]*$/.test(rawLimit)) {
      return { ok: false, reason: "invalid_catalog_limit" };
    }
    const parsedLimit = Number(rawLimit);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 200) {
      return { ok: false, reason: "catalog_limit_out_of_range" };
    }
    limit = parsedLimit;
  }

  return {
    ok: true,
    parsed: {
      mode: "list",
      scope,
      ...(connectionId ? { connectionId } : {}),
      ...(query !== undefined ? { query } : {}),
      ...(limit !== undefined ? { limit } : {})
    }
  };
}

/**
 * Generate the canonical OpenAPI 3.1.0 specification from the runtime contract.
 * Spec D4: `/api/v1/data/openapi.json` returns this top-level OpenAPI 3.1 document directly
 * (explicitly exempt from `{ data, meta }` envelope).
 */
export function generateDataApiOpenApi31(options: { readonly version?: string; readonly serverUrl?: string } = {}): Record<string, unknown> {
  const version = options.version ?? "1.7.0";
  return {
    openapi: "3.1.0",
    info: {
      title: "Lucy Governed Semantic Data API",
      version,
      description:
        "Stateless read-only governed semantic metric API (REQ-0198 Phase 1). Shares Role ACL, Row Policy, field exposure gates, authorization-barrier, and audit ledger with Lucy MCP."
    },
    ...(options.serverUrl ? { servers: [{ url: options.serverUrl }] } : {}),
    security: [{ bearerAuth: [] }],
    paths: {
      "/api/v1/data/openapi.json": {
        get: {
          operationId: "getDataApiOpenApi",
          summary: "Retrieve the OpenAPI 3.1 contract for the Governed Semantic Data API",
          responses: {
            "200": {
              description: "OpenAPI 3.1 JSON document (exempt from { data, meta } envelope)",
              content: { "application/json": { schema: { type: "object" } } }
            },
            "401": { $ref: "#/components/responses/ErrorResponse" },
            "403": { $ref: "#/components/responses/ErrorResponse" },
            "429": { $ref: "#/components/responses/RateLimitedResponse" },
            "503": { $ref: "#/components/responses/ErrorResponse" }
          }
        }
      },
      "/api/v1/data/catalog": {
        get: {
          operationId: "getDataApiCatalog",
          summary: "Discover authorized connections, semantic sources, or targeted field definitions",
          parameters: [
            {
              name: "scope",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["connections", "sources", "all"], default: "all" }
            },
            {
              name: "connectionId",
              in: "query",
              required: false,
              schema: { type: "string", minLength: 1, maxLength: 256 }
            },
            {
              name: "source",
              in: "query",
              required: false,
              description: "Paired with connectionId for targeted mode (mutually exclusive with scope/query/limit).",
              schema: { type: "string", minLength: 1, maxLength: 256 }
            },
            {
              name: "query",
              in: "query",
              required: false,
              schema: { type: "string", maxLength: 256 }
            },
            {
              name: "limit",
              in: "query",
              required: false,
              schema: { type: "integer", minimum: 1, maximum: 200 }
            },
            {
              name: "Lucy-Catalog-Cursor",
              in: "header",
              required: false,
              description: "Opaque cursor returned by previous list response; never passed in URL.",
              schema: { type: "string", minLength: 1 }
            }
          ],
          responses: {
            "200": {
              description: "Authorized catalog listing or targeted semantic source definition",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/CatalogResponse" }
                }
              }
            },
            "400": { $ref: "#/components/responses/ErrorResponse" },
            "401": { $ref: "#/components/responses/ErrorResponse" },
            "403": { $ref: "#/components/responses/ErrorResponse" },
            "409": { $ref: "#/components/responses/ErrorResponse" },
            "410": { $ref: "#/components/responses/ErrorResponse" },
            "429": { $ref: "#/components/responses/RateLimitedResponse" },
            "503": { $ref: "#/components/responses/ErrorResponse" }
          }
        }
      },
      "/api/v1/data/query": {
        post: {
          operationId: "runDataApiQuery",
          summary: "Execute a governed semantic metric query",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/QueryRequest" }
              }
            }
          },
          responses: {
            "200": {
              description: "Governed semantic metric query result with provenance meta",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/QueryResponse" }
                }
              }
            },
            "400": { $ref: "#/components/responses/ErrorResponse" },
            "401": { $ref: "#/components/responses/ErrorResponse" },
            "403": { $ref: "#/components/responses/ErrorResponse" },
            "413": { $ref: "#/components/responses/ErrorResponse" },
            "422": { $ref: "#/components/responses/ErrorResponse" },
            "429": { $ref: "#/components/responses/RateLimitedResponse" },
            "503": { $ref: "#/components/responses/ErrorResponse" },
            "504": { $ref: "#/components/responses/ErrorResponse" }
          }
        }
      }
    },
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer"
        }
      },
      responses: {
        ErrorResponse: {
          description: "Safe error response",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" }
            }
          }
        },
        RateLimitedResponse: {
          description: "Rate limited or capacity saturated",
          headers: {
            "Retry-After": {
              required: true,
              schema: { type: "integer", minimum: 1 }
            }
          },
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ErrorEnvelope" }
            }
          }
        }
      },
      schemas: {
        ErrorEnvelope: {
          type: "object",
          additionalProperties: false,
          required: ["error"],
          properties: {
            error: {
              type: "object",
              additionalProperties: false,
              required: ["code", "message", "requestId"],
              properties: {
                code: { type: "string", enum: [...DATA_API_ERROR_CODES] },
                message: { type: "string" },
                requestId: { type: "string" },
                retryAfterMs: { type: "integer", minimum: 1000 }
              }
            }
          }
        },
        StructuredFilter: {
          type: "object",
          additionalProperties: false,
          required: ["field", "operator"],
          properties: {
            field: { type: "string", pattern: QUALIFIED_KEY_RE.source },
            operator: { type: "string", enum: DataApiFilterOperatorSchema.options },
            value: {
              oneOf: [
                { type: "string" },
                { type: "number" },
                { type: "boolean" },
                {
                  type: "array",
                  minItems: 1,
                  items: { oneOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }] }
                }
              ]
            }
          }
        },
        DimensionItem: {
          type: "object",
          additionalProperties: false,
          required: ["field"],
          properties: {
            field: { type: "string", pattern: QUALIFIED_KEY_RE.source }
          }
        },
        OrderByItem: {
          type: "object",
          additionalProperties: false,
          required: ["field", "direction"],
          properties: {
            field: { type: "string", pattern: QUALIFIED_KEY_RE.source },
            direction: { type: "string", enum: ["asc", "desc"] }
          }
        },
        QueryRequest: {
          type: "object",
          additionalProperties: false,
          required: ["connectionId", "measures"],
          properties: {
            mode: { type: "string", const: "aggregate" },
            connectionId: { type: "string", minLength: 1, maxLength: 256 },
            measures: {
              type: "array",
              minItems: 1,
              items: { type: "string", pattern: QUALIFIED_KEY_RE.source }
            },
            dimensions: {
              type: "array",
              items: { $ref: "#/components/schemas/DimensionItem" }
            },
            filters: {
              oneOf: [
                { $ref: "#/components/schemas/StructuredFilter" },
                { type: "array", items: { $ref: "#/components/schemas/StructuredFilter" } }
              ]
            },
            segments: {
              type: "array",
              items: { type: "string", minLength: 1, maxLength: 256 }
            },
            order_by: {
              type: "array",
              items: { $ref: "#/components/schemas/OrderByItem" }
            },
            limit: { type: "integer", minimum: 1, maximum: 5000 }
          }
        },
        QueryColumn: {
          type: "object",
          additionalProperties: false,
          required: ["field", "type"],
          properties: {
            field: { type: "string" },
            type: { type: "string" },
            unit: { type: "string" },
            precision: { type: "integer" },
            scale: { type: "integer" }
          }
        },
        QueryMeta: {
          type: "object",
          additionalProperties: false,
          required: [
            "requestId",
            "policyVersion",
            "permissionSnapshotHash",
            "sourceMapVersion",
            "semanticVersion",
            "rowPolicyApplied",
            "rowPolicyRefs",
            "freshness",
            "caveats",
            "executionMs"
          ],
          properties: {
            requestId: { type: "string" },
            policyVersion: { type: "string" },
            permissionSnapshotHash: { type: "string" },
            sourceMapVersion: { type: "string" },
            semanticVersion: { type: "string" },
            rowPolicyApplied: { type: "boolean" },
            rowPolicyRefs: { type: "array", items: { type: "string" } },
            freshness: { type: ["object", "null"] },
            caveats: { type: "array", items: { type: "string" } },
            executionMs: { type: "integer", minimum: 0 }
          }
        },
        QueryResponse: {
          type: "object",
          additionalProperties: false,
          required: ["data", "meta"],
          properties: {
            data: {
              type: "object",
              additionalProperties: false,
              required: ["columns", "rows", "rowCount", "truncated"],
              properties: {
                columns: { type: "array", items: { $ref: "#/components/schemas/QueryColumn" } },
                rows: {
                  type: "array",
                  items: {
                    type: "array",
                    items: { oneOf: [{ type: "string" }, { type: "number" }, { type: "boolean" }, { type: "null" }] }
                  }
                },
                rowCount: { type: "integer", minimum: 0 },
                truncated: { type: "boolean" }
              }
            },
            meta: { $ref: "#/components/schemas/QueryMeta" }
          }
        },
        CatalogFieldDefinition: {
          type: "object",
          additionalProperties: false,
          required: ["field", "type", "roles", "operators"],
          properties: {
            field: { type: "string" },
            type: { type: "string" },
            roles: { type: "array", items: { type: "string", enum: ["measure", "dimension", "filter"] } },
            operators: { type: "array", items: { type: "string" } },
            label: { type: "string" },
            unit: { type: "string" },
            precision: { type: "integer" },
            scale: { type: "integer" },
            businessBasis: { type: "string" }
          }
        },
        CatalogSegmentDefinition: {
          type: "object",
          additionalProperties: false,
          required: ["key"],
          properties: {
            key: { type: "string" },
            label: { type: "string" }
          }
        },
        CatalogConnectionItem: {
          type: "object",
          additionalProperties: false,
          required: ["connectionId"],
          properties: {
            connectionId: { type: "string" },
            label: { type: "string" },
            engine: { type: "string" }
          }
        },
        CatalogSourceItem: {
          type: "object",
          additionalProperties: false,
          required: ["connectionId", "source"],
          properties: {
            connectionId: { type: "string" },
            source: { type: "string" },
            label: { type: "string" },
            description: { type: "string" },
            fields: { type: "array", items: { $ref: "#/components/schemas/CatalogFieldDefinition" } },
            segments: { type: "array", items: { $ref: "#/components/schemas/CatalogSegmentDefinition" } }
          }
        },
        CatalogMeta: {
          type: "object",
          additionalProperties: false,
          required: [
            "requestId",
            "policyVersion",
            "permissionSnapshotHash",
            "sourceMapVersion",
            "semanticVersion",
            "caveats",
            "executionMs"
          ],
          properties: {
            requestId: { type: "string" },
            policyVersion: { type: "string" },
            permissionSnapshotHash: { type: "string" },
            sourceMapVersion: { type: "string" },
            semanticVersion: { type: "string" },
            caveats: { type: "array", items: { type: "string" } },
            executionMs: { type: "integer", minimum: 0 }
          }
        },
        CatalogResponse: {
          type: "object",
          additionalProperties: false,
          required: ["data", "meta"],
          properties: {
            data: {
              type: "object",
              additionalProperties: false,
              required: ["connections", "sources"],
              properties: {
                connections: { type: "array", items: { $ref: "#/components/schemas/CatalogConnectionItem" } },
                sources: { type: "array", items: { $ref: "#/components/schemas/CatalogSourceItem" } },
                nextCatalogCursor: { type: ["string", "null"] },
                catalogCursorTtlMs: { type: "integer", minimum: 1 }
              }
            },
            meta: { $ref: "#/components/schemas/CatalogMeta" }
          }
        }
      }
    }
  };
}
