import { resolveToolOrAlias, TOOL_REGISTRY_VERSION, type ToolProfile } from "./tool-registry.js";

type Status = "verified" | "unknown" | "redacted" | "unparsed" | "non_call" | "unavailable";
export type ToolIdentity = Readonly<{
  requestedTool: string | null;
  canonicalTool: string | null;
  executionTool: string | null;
  aliasUsed: boolean | null;
  toolProfile: ToolProfile | null;
  toolIdentityStatus: Status;
  toolRegistryVersion: string | null;
}>;

export function emptyIdentity(toolIdentityStatus: Status, toolProfile: ToolProfile | null = null): ToolIdentity {
  return Object.freeze({ requestedTool: null, canonicalTool: null, executionTool: null, aliasUsed: null,
    toolProfile, toolIdentityStatus, toolRegistryVersion: null });
}

// Only the parsed MCP name enters this function. No args, client metadata or RPC id.
export function identifyCall(raw: unknown, profile: ToolProfile): ToolIdentity {
  if (typeof raw !== "string" || !/^[a-z][a-z0-9_]{0,63}$/.test(raw)) return emptyIdentity("redacted", profile);
  const match = resolveToolOrAlias(raw);
  if (!match) return emptyIdentity("unknown", profile);
  return Object.freeze({ requestedTool: raw, canonicalTool: match.entry.canonicalName, executionTool: null,
    aliasUsed: match.matchedAs === "alias", toolIdentityStatus: "verified", toolProfile: profile,
    toolRegistryVersion: TOOL_REGISTRY_VERSION });
}

export function handlerEntered(identity: ToolIdentity, handler: string | undefined): ToolIdentity {
  if (!handler || !identity.canonicalTool || identity.executionTool) return identity;
  if (resolveToolOrAlias(handler)?.entry.canonicalName !== identity.canonicalTool)
    return Object.freeze({ ...identity, toolIdentityStatus: "unavailable" });
  return Object.freeze({ ...identity, executionTool: handler });
}
