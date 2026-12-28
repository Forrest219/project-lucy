import type { FastifyInstance } from "fastify";
import { readBrandingState } from "./branding.js";
import { resolveProjectRoot } from "./project.js";
import { runAsPublicEntry } from "./public-entry-surface.js";
import { resolveMcpEndpoint } from "./runtime-config.js";
import { MCP_TOKEN_PLACEHOLDER } from "../src/lib/mcpEndpoint.js";

export type PublicStartBrand = {
  productName: string;
  productTitle: string;
  tagline: string;
  brandSlug: string;
  logoUrl: string | null;
};

export type PublicStartMcp = {
  url: string | null;
  status: "configured" | "fallback" | "invalid";
  configured: boolean;
  protocol: "HTTP JSON-RPC";
  auth: "Bearer";
  tokenPlaceholder: string;
};

export type PublicStartPayload = {
  brand: PublicStartBrand;
  mcp: PublicStartMcp;
};

/**
 * REQ-0320: Read-only public start payload for `/start`.
 * Strictly whitelisted fields only — never leaks tokens, hashes, project root,
 * connections, ACL rules, internal diagnostics, or `/api/project` fields.
 */
export async function buildPublicStartPayload(
  env: Partial<Pick<NodeJS.ProcessEnv, "LUCY_PUBLIC_MCP_URL">> = process.env
): Promise<PublicStartPayload> {
  const projectRoot = await resolveProjectRoot();
  const state = await readBrandingState(projectRoot);
  const endpoint = resolveMcpEndpoint(env);
  return {
    brand: {
      productName: state.view.productName,
      productTitle: state.view.productTitle,
      tagline: state.view.tagline,
      brandSlug: state.view.brandSlug,
      logoUrl: state.view.logoUrl
    },
    mcp: {
      url: endpoint.status === "invalid" ? null : endpoint.url,
      status: endpoint.status,
      configured: endpoint.configured,
      protocol: "HTTP JSON-RPC",
      auth: "Bearer",
      tokenPlaceholder: MCP_TOKEN_PLACEHOLDER
    }
  };
}

export function registerPublicStartRoutes(app: FastifyInstance): void {
  app.get("/api/public/start", async (_request, reply) => {
    return runAsPublicEntry(async () => {
      reply.header("Cache-Control", "no-store");
      const data = await buildPublicStartPayload();
      return reply.send({ ok: true, data });
    });
  });
}
