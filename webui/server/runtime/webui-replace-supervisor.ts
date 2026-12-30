/**
 * REQ-0143 — parent WebUI replacement stall / unschedulable evaluation.
 * Uses frozen authorization-write-liveness rules only.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  STALL_INTERVALS,
  businessStallInterval,
  eventLoopUnschedulableConfirmed,
  stallConfirmed,
  type BusinessStallSample,
  type LivenessProgressSample
} from "./authorization-write-liveness.js";

const HISTORY = 12;

export type PersistedSupervisorState = {
  probeFinished: boolean[];
  stallIntervals: boolean[];
  lastBusiness: BusinessStallSample | null;
};

export function emptySupervisorState(): PersistedSupervisorState {
  return { probeFinished: [], stallIntervals: [], lastBusiness: null };
}

export function inferWriteAdmittedFromLiveness(sample: LivenessProgressSample): boolean {
  return sample.writeAdmitted === true;
}

export function progressToBusinessSample(
  schedulable: boolean,
  progress: LivenessProgressSample,
  writeAdmitted: boolean,
  upstreamSupportsLocalFault: boolean
): BusinessStallSample {
  return {
    schedulable,
    writeAdmitted,
    governanceDemand: progress.governanceRead.demandPending,
    mcpDemand: progress.mcp.demandPending,
    accessWriteProgress: progress.accessWrite.progress,
    governanceProgress: progress.governanceRead.progress,
    mcpProgress: progress.mcp.progress,
    processGeneration: progress.processGeneration,
    writerGeneration: progress.writerGeneration,
    upstreamSupportsLocalFault
  };
}

export type SupervisorTickInput = {
  schedulable: boolean;
  progress: LivenessProgressSample | null;
  writeAdmitted: boolean;
  upstreamSupportsLocalFault: boolean;
};

const REASON_UNSCHEDULABLE = "unschedulable";
const REASON_BUSINESS_STALL = "business_stall";
const REASON_WRITE_OVERDUE = "write_overdue";
const REASON_REQUESTED = "requested";

export function replacementReasons(flags: {
  unschedulableConfirmed: boolean;
  businessStallConfirmed: boolean;
  writeOverdue?: boolean;
  replacementRequested?: boolean;
}): string[] {
  // Defensive guard: malformed containers must never throw.
  if (flags === null || typeof flags !== "object") {
    return [];
  }

  const reasons: string[] = [];

  if (flags.unschedulableConfirmed === true) {
    reasons.push(REASON_UNSCHEDULABLE);
  }
  if (flags.businessStallConfirmed === true) {
    reasons.push(REASON_BUSINESS_STALL);
  }
  if (flags.writeOverdue === true) {
    reasons.push(REASON_WRITE_OVERDUE);
  }
  if (flags.replacementRequested === true) {
    reasons.push(REASON_REQUESTED);
  }

  return reasons;
}

export type SupervisorTickResult = {
  reasons: string[];
  state: PersistedSupervisorState;
  unschedulableConfirmed: boolean;
  businessStallConfirmed: boolean;
  replaceRecommended: boolean;
};

export function advanceSupervisorState(
  state: PersistedSupervisorState,
  input: SupervisorTickInput
): SupervisorTickResult {
  const probeFinished = [...state.probeFinished, input.schedulable].slice(-HISTORY);
  let stallIntervals = [...state.stallIntervals];
  let lastBusiness = state.lastBusiness;

  if (input.schedulable && input.progress) {
    const current = progressToBusinessSample(
      true,
      input.progress,
      input.writeAdmitted,
      input.upstreamSupportsLocalFault
    );
    if (lastBusiness) {
      const interval = businessStallInterval(lastBusiness, current);
      stallIntervals = [...stallIntervals, interval].slice(-HISTORY);
    } else {
      stallIntervals = [];
    }
    lastBusiness = current;
  } else if (!input.schedulable) {
    stallIntervals = [];
    lastBusiness = null;
  } else {
    stallIntervals = [];
    lastBusiness = null;
  }

  const next: PersistedSupervisorState = {
    probeFinished,
    stallIntervals,
    lastBusiness
  };
  const unschedulableConfirmed = eventLoopUnschedulableConfirmed(probeFinished);
  const businessStallConfirmed = stallConfirmed(stallIntervals);
  const reasons = replacementReasons({
    unschedulableConfirmed,
    businessStallConfirmed,
    writeOverdue: input.progress?.writeOverdue,
    replacementRequested: input.progress?.replacementRequested
  });
  return {
    reasons,
    state: next,
    unschedulableConfirmed,
    businessStallConfirmed,
    replaceRecommended: reasons.length > 0
  };
}

export function supervisorStatePath(projectRoot: string): string {
  return path.join(projectRoot, ".ktx-ui", "webui-replace-supervisor-state.json");
}

export async function loadSupervisorState(projectRoot: string): Promise<PersistedSupervisorState> {
  try {
    const raw = JSON.parse(await readFile(supervisorStatePath(projectRoot), "utf8")) as PersistedSupervisorState;
    return {
      probeFinished: Array.isArray(raw.probeFinished) ? raw.probeFinished.map(Boolean) : [],
      stallIntervals: Array.isArray(raw.stallIntervals) ? raw.stallIntervals.map(Boolean) : [],
      lastBusiness: raw.lastBusiness && typeof raw.lastBusiness === "object" ? raw.lastBusiness as BusinessStallSample : null
    };
  } catch {
    return emptySupervisorState();
  }
}

export async function saveSupervisorState(projectRoot: string, state: PersistedSupervisorState): Promise<void> {
  const file = supervisorStatePath(projectRoot);
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state)}\n`, { mode: 0o600 });
  await rename(tmp, file);
}

export function resetSupervisorObservation(projectRoot: string): Promise<void> {
  return saveSupervisorState(projectRoot, emptySupervisorState());
}

/** After a successful WebUI start or replace, baseline must not carry pre-replace samples. */
export function confirmNeedsSamples(): number {
  return STALL_INTERVALS;
}
