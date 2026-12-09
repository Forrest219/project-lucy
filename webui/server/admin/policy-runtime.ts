import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { getPolicyRuntimeStatus, isPolicyRuntimeHealthy } from "../proxy/acl.js";
import { resolveProjectRoot } from "../project.js";

type SupervisorChildState = {
  phase?: string;
  circuit?: { open?: boolean };
};

/** RWD-FUP-05 — when the MCP proxy circuit is open, policy-runtime must not claim healthy. */
export async function readMcpProxyCircuitOpen(projectRoot: string): Promise<boolean> {
  try {
    const raw = await readFile(path.join(projectRoot, ".ktx-ui", "supervisor", "lucy-mcp-proxy.state.json"), "utf8");
    const state = JSON.parse(raw) as SupervisorChildState;
    return state.circuit?.open === true || state.phase === "circuit-open";
  } catch {
    return false;
  }
}

/**
 * Spec 98 §8.4 — Admin policy runtime status for degrade banner + health probes.
 */
export function registerPolicyRuntimeRoutes(app: FastifyInstance): void {
  app.get("/api/admin/policy-runtime", async () => {
    const status = getPolicyRuntimeStatus();
    let mcpCircuitOpen = false;
    try {
      mcpCircuitOpen = await readMcpProxyCircuitOpen(await resolveProjectRoot());
    } catch {
      mcpCircuitOpen = false;
    }
    const healthy = isPolicyRuntimeHealthy(status) && !mcpCircuitOpen;
    return {
      ok: true,
      data: {
        ...status,
        healthy,
        ...(mcpCircuitOpen ? { mcpProxyCircuitOpen: true } : {})
      }
    };
  });
}
