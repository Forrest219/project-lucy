export const catalogTools = new Set([
  "lucy_catalog",
  "kx_catalog",
  "connection_list",
  "data_catalog_list",
]);
export type CatalogScope = "connections" | "sources" | "all";
export type CatalogRequest = {
  scope: CatalogScope;
  connection?: string;
  query?: string;
  cursor?: string;
  limit: number;
};

export function catalogScopes(names: string[]): CatalogScope[] {
  const scopes: CatalogScope[] = [];
  if (names.includes("connection_list")) scopes.push("connections");
  if (names.includes("lucy_catalog") || names.includes("kx_catalog"))
    scopes.push("sources", "all");
  return scopes;
}

export function catalogSchema(scopes: CatalogScope[]) {
  const text = { type: "string", minLength: 1, pattern: "\\S" };
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      scope: { type: "string", enum: scopes },
      connection_id: { ...text, description: "限定一个连接。" },
      connectionId: {
        ...text,
        description: "兼容写法，与 connection_id 同传时须一致。",
      },
      query: {
        ...text,
        description: "业务关键词。逐字段按字面子串查找，空结果不代表没有数据。",
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 200,
        description: "定向页大小，默认 50。空参仍返回原目录。",
      },
      cursor: {
        ...text,
        description:
          "沿用上页条件和页长，原样传入 next_cursor。失效时从首页重新开始。",
      },
    },
  };
}

export type CatalogDispatch = {
  handler: string;
  page?: CatalogRequest;
  invalid?: boolean;
  forbidden?: boolean;
};

/** Resolve the view before diagnosing arguments. The ACL still checks the selected handler. */
export function dispatchCatalog(
  name: string,
  input: unknown,
  granted: string[],
): CatalogDispatch {
  const args = (input ?? {}) as Record<string, unknown>;
  const canonical = name === "data_catalog_list";
  const scopes = catalogScopes(granted);
  const scope =
    args.scope ??
    (name === "connection_list" || (canonical && !scopes.includes("sources"))
      ? "connections"
      : "all");
  const supported = ["connections", "sources", "all"].includes(scope as string);
  // Invalid scope has no view. Diagnose it on an actually granted channel.
  const handler = canonical
    ? scope === "connections" || (!supported && !scopes.includes("sources"))
      ? "connection_list"
      : granted.includes("lucy_catalog")
        ? "lucy_catalog"
        : "kx_catalog"
    : name;
  const invalid = { handler, invalid: true };
  if (
    !granted.includes(handler) ||
    (supported && (handler === "connection_list") !== (scope === "connections"))
  ) {
    return { handler, forbidden: true };
  }
  if (
    typeof args !== "object" ||
    Array.isArray(args) ||
    input === null ||
    !supported ||
    args.scope === null
  )
    return invalid;
  if (!Object.keys(args).length) return { handler };
  if (
    Object.keys(args).some(
      (key) => !Object.hasOwn(catalogSchema(scopes).properties, key),
    )
  )
    return invalid;
  for (const value of [
    args.query,
    args.connection_id,
    args.connectionId,
    args.cursor,
  ]) {
    if (value !== undefined && (typeof value !== "string" || !value.trim()))
      return invalid;
  }
  const limit = args.limit === undefined ? 50 : args.limit;
  if (
    typeof limit !== "number" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    return invalid;
  const normalize = (s: unknown) =>
    typeof s === "string" ? s.trim().toLowerCase() : undefined;
  const connection = normalize(args.connection_id ?? args.connectionId);
  if (
    args.connectionId !== undefined &&
    normalize(args.connectionId) !== connection
  )
    return invalid;
  return {
    handler,
    page: {
      scope: scope as CatalogScope,
      connection,
      query: normalize(args.query),
      limit,
      cursor: args.cursor as string | undefined,
    },
  };
}
