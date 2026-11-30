/**
 * Background snapshot for `/api/health` extras (event loop, display busy, MCP capacity).
 * Keeps per-request work off the hot path so concurrent livez probes are not queued behind health.
 */
import { displayBusySummary } from "../display-snapshot.js";
import { publicEntryHeavyWorkCounters } from "../public-entry-surface.js";
import { getUpstreamBodyBudget } from "../proxy/upstream-body-limit.js";
import { getMcpAgentUsageTracker } from "./mcp-agent-usage.js";
import { getMcpExecutionCapacity } from "./mcp-execution-capacity.js";
import { eventLoopDelaySnapshot } from "./event-loop-delay.js";
import { selfHealSnapshot } from "./self-heal.js";

let published: ReturnType<typeof collect> | null = null;
let timer: NodeJS.Timeout | null = null;

function collect() {
  const tracker = getMcpAgentUsageTracker();
  return {
    uptimeS: Math.round(process.uptime()),
    eventLoop: eventLoopDelaySnapshot(),
    displayBusy: displayBusySummary(),
    selfHeal: selfHealSnapshot(),
    mcpCapacity: {
      ...getMcpExecutionCapacity().publicSummary(),
      upstreamBody: getUpstreamBodyBudget().snapshot(),
      agentUsageTopN: tracker.usageSummary(),
      misTagProxyTopN: tracker.topNSuspicious()
    },
    publicEntryHeavyWork: publicEntryHeavyWorkCounters()
  };
}

export function refreshHealthObservabilityForTests(): ReturnType<typeof collect> {
  published = collect();
  return published;
}

export function readHealthObservabilitySnapshot(): ReturnType<typeof collect> {
  if (!published) published = collect();
  return published;
}

const REFRESH_MS = 1_000;

export function startHealthObservabilityRefresh(): () => void {
  if (timer) return () => undefined;
  published = collect();
  timer = setInterval(() => {
    published = collect();
  }, REFRESH_MS);
  timer.unref?.();
  return () => {
    if (timer) clearInterval(timer);
    timer = null;
    published = null;
  };
}

export function stopHealthObservabilityRefreshForTests(): void {
  if (timer) clearInterval(timer);
  timer = null;
  published = null;
}