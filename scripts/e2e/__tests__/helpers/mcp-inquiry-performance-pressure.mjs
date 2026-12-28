// Offline only. Advance Node's timers instead of waiting 30 minutes. The
// production lane still schedules the seeded arrivals and executes every turn.
import { setImmediate } from "node:timers/promises";
import { loadScenarioContract, runSoakLongFollowLane } from "../../run-mcp-inquiry-performance.mjs";
import { loadLongFollowPack, planChainInstances, selectChainInstances } from "../../lib/mcp-inquiry-performance-soak.mjs";

export async function simulatedPressure(t, runId, pressureBaseline = null) {
  const contract = loadScenarioContract();
  const { pack, digest: packDigest } = loadLongFollowPack();
  const roles = ["lucy_admin", "restricted_A", "restricted_B", "read_only"];
  const identities = Array.from({ length: 50 }, (_, i) => ({ identityId: `uat_agent_${i}`, roleClass: roles[i % roles.length] }));
  const plan = planChainInstances({ pack, identities, runId });
  const instances = selectChainInstances(plan.instances, 5);
  const executor = {
    sessionFactory: async (id) => ({ processId: `pid-${id}`, hostSessionId: `session-${id}` }),
    async turnExecutor() {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { outcome: "correct" };
    }
  };
  const fingerprint = { packDigest, candidateFingerprint: "offline" };
  const common = { runId, contract, identities, fingerprint, pressureBaseline, git: () => ({}) };
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_800_000_000_000 });
  try {
    const running = runSoakLongFollowLane({ trigger: "soak" }, {
      ...common, ...executor, realtime: true, hostConcurrencyQuota: identities.length,
      chainOptions: {
        ...executor, pack, instances, expectedPackDigest: packDigest,
        plannedChainCount: plan.plannedChainCount, chainIdentityCount: instances.length
      }
    });
    for (let elapsed = 0; elapsed < 1_803_000; elapsed += 250) {
      await setImmediate();
      t.mock.timers.tick(250);
    }
    const soakLane = await running;
    const soak = soakLane.soak;
    const longFollowLane = await runSoakLongFollowLane({ trigger: "long_follow" }, {
      ...common, reuseFingerprint: fingerprint,
      reuseChains: { chains: soak.chains, plannedChainCount: plan.plannedChainCount }
    });
    return { soak, longFollow: longFollowLane.longFollow, packDigest, soakLane, longFollowLane };
  } finally {
    t.mock.timers.reset();
  }
}
