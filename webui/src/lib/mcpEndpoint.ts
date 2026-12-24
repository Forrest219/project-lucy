import { DEFAULT_BRAND_SLUG } from "../../shared/brand-slug";
export { DEFAULT_BRAND_SLUG };

// Shared helpers for building ready-to-paste MCP config snippets.
//
// All WebUI surfaces (`/onboarding`, `/connections`, `/admin/agents`,
// token first-show) must consume the `mcpEndpoint.url` value returned by
// `GET /api/project` rather than hard-coding or browser-deriving an
// endpoint. These helpers take the endpoint (and optionally a token) and
// produce the canonical JSON / TOML fragments that the user copies into
// their Agent platform.

export const MCP_TOKEN_PLACEHOLDER = "<LUCY_AGENT_TOKEN>";

export function clientServerName(brandSlug: string = DEFAULT_BRAND_SLUG, connectionId?: string): string {
  const slug = brandSlug.trim() || DEFAULT_BRAND_SLUG;
  return connectionId ? `${slug}-${connectionId}` : `${slug}-data-agent`;
}

export function buildMcpConfig(
  endpoint: string,
  tokenPlaceholder: string = MCP_TOKEN_PLACEHOLDER,
  serverName: string = clientServerName()
): string {
  return JSON.stringify(
    {
      mcpServers: {
        [serverName]: {
          type: "http",
          url: endpoint,
          headers: {
            Authorization: `Bearer ${tokenPlaceholder}`
          }
        }
      }
    },
    null,
    2
  );
}

export function buildCodexMcpToml(
  endpoint: string,
  tokenPlaceholder: string = MCP_TOKEN_PLACEHOLDER,
  serverName: string = clientServerName()
): string {
  return [
    "# In ~/.codex/config.toml",
    `[mcp_servers.${serverName}]`,
    `url = "${endpoint}"`,
    'type = "http"',
    `headers = { Authorization = "Bearer ${tokenPlaceholder}" }`
  ].join("\n");
}
