/**
 * REQ-0119 SC-10 — in-memory per-agent usage aggregates for health (no Token / query body).
 */

import type { WorkloadClass } from "./workload-class.js";

export type AgentUsageBucket = {
  agentId: string;
  workloadClass: WorkloadClass;
  calls: number;
  totalDurationMs: number;
  peakConcurrent: number;
  currentConcurrent: number;
  sc06TripsHeavy: number;
  sc06TripsMeta: number;
  capacityRejects: number;
};

const TOP_N = 8;

class McpAgentUsageTracker {
  private readonly byAgent = new Map<string, AgentUsageBucket>();

  noteStart(agentId: string, workloadClass: WorkloadClass): void {
    const row = this.ensure(agentId, workloadClass);
    row.currentConcurrent += 1;
    if (row.currentConcurrent > row.peakConcurrent) row.peakConcurrent = row.currentConcurrent;
  }

  noteEnd(agentId: string, durationMs: number, workloadClass?: WorkloadClass): void {
    const row = this.ensure(agentId, workloadClass ?? "interactive");
    row.calls += 1;
    row.totalDurationMs += Math.max(0, durationMs);
    row.currentConcurrent = Math.max(0, row.currentConcurrent - 1);
  }

  noteCapacityReject(agentId: string, workloadClass: WorkloadClass): void {
    this.ensure(agentId, workloadClass).capacityRejects += 1;
  }

  noteSc06Trip(agentId: string, toolBucket: "heavy" | "meta" | "other", workloadClass: WorkloadClass): void {
    const row = this.ensure(agentId, workloadClass);
    if (toolBucket === "meta") row.sc06TripsMeta += 1;
    else row.sc06TripsHeavy += 1;
  }

  /** Desensitized Top-N by capacity rejects + heavy SC-06 trips (mis-tag proxy). */
  topNSuspicious(n = TOP_N): Array<{
    agentId: string;
    workloadClass: WorkloadClass;
    capacityRejects: number;
    sc06TripsHeavy: number;
    calls: number;
  }> {
    return [...this.byAgent.values()]
      .filter((row) => row.workloadClass === "interactive")
      .sort(
        (a, b) =>
          b.capacityRejects + b.sc06TripsHeavy - (a.capacityRejects + a.sc06TripsHeavy) ||
          b.calls - a.calls
      )
      .slice(0, n)
      .map((row) => ({
        agentId: row.agentId,
        workloadClass: row.workloadClass,
        capacityRejects: row.capacityRejects,
        sc06TripsHeavy: row.sc06TripsHeavy,
        calls: row.calls
      }));
  }

  usageSummary(n = TOP_N): Array<{
    agentId: string;
    workloadClass: WorkloadClass;
    calls: number;
    totalDurationMs: number;
    peakConcurrent: number;
    sc06TripsHeavy: number;
    sc06TripsMeta: number;
  }> {
    return [...this.byAgent.values()]
      .sort((a, b) => b.calls - a.calls)
      .slice(0, n)
      .map((row) => ({
        agentId: row.agentId,
        workloadClass: row.workloadClass,
        calls: row.calls,
        totalDurationMs: row.totalDurationMs,
        peakConcurrent: row.peakConcurrent,
        sc06TripsHeavy: row.sc06TripsHeavy,
        sc06TripsMeta: row.sc06TripsMeta
      }));
  }

  resetForTests(): void {
    this.byAgent.clear();
  }

  private ensure(agentId: string, workloadClass: WorkloadClass): AgentUsageBucket {
    let row = this.byAgent.get(agentId);
    if (!row) {
      row = {
        agentId,
        workloadClass,
        calls: 0,
        totalDurationMs: 0,
        peakConcurrent: 0,
        currentConcurrent: 0,
        sc06TripsHeavy: 0,
        sc06TripsMeta: 0,
        capacityRejects: 0
      };
      this.byAgent.set(agentId, row);
    } else if (workloadClass === "integration") {
      row.workloadClass = "integration";
    }
    return row;
  }
}

let singleton = new McpAgentUsageTracker();

export function getMcpAgentUsageTracker(): McpAgentUsageTracker {
  return singleton;
}

export function setMcpAgentUsageTrackerForTests(): McpAgentUsageTracker {
  singleton = new McpAgentUsageTracker();
  return singleton;
}
