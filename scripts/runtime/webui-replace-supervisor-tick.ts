#!/usr/bin/env node
/**
 * REQ-0143 — one parent supervisor observation tick (shell entry, 2s cadence).
 * Usage: node --import tsx scripts/runtime/webui-replace-supervisor-tick.ts <projectRoot> <schedulable:0|1> <progressJson|@file|-> [writeAdmitted] [upstreamOk] [resetObservation]
 */
import { readFileSync } from "node:fs";
import type { LivenessProgressSample } from "../../webui/server/runtime/authorization-write-liveness.js";
import {
  advanceSupervisorState,
  emptySupervisorState,
  inferWriteAdmittedFromLiveness,
  loadSupervisorState,
  saveSupervisorState
} from "../../webui/server/runtime/webui-replace-supervisor.js";

const [projectRoot, schedRaw, progressRaw, writeRaw, upstreamRaw, resetRaw] = process.argv.slice(2);
if (!projectRoot || schedRaw === undefined) {
  console.error("usage: webui-replace-supervisor-tick.ts <projectRoot> <schedulable> <progressJson|-> [writeAdmitted] [upstreamOk] [resetObservation]");
  process.exit(2);
}

const schedulable = schedRaw === "1" || schedRaw === "true";
let progress: LivenessProgressSample | null = null;
if (progressRaw && progressRaw !== "-") {
  try {
    const text = progressRaw.startsWith("@")
      ? readFileSync(progressRaw.slice(1), "utf8")
      : progressRaw;
    progress = JSON.parse(text) as LivenessProgressSample;
  } catch {
    console.error("invalid progress json");
    process.exit(2);
  }
}

const writeAdmitted = writeRaw === undefined
  ? (progress ? inferWriteAdmittedFromLiveness(progress) : false)
  : writeRaw === "1" || writeRaw === "true";
const upstreamSupportsLocalFault = upstreamRaw === undefined
  ? false
  : upstreamRaw === "1" || upstreamRaw === "true";

const state = resetRaw === "1" ? emptySupervisorState() : await loadSupervisorState(projectRoot);
const tick = advanceSupervisorState(state, {
  schedulable,
  progress,
  writeAdmitted,
  upstreamSupportsLocalFault
});
await saveSupervisorState(projectRoot, tick.state);

console.log(JSON.stringify({
  unschedulableConfirmed: tick.unschedulableConfirmed,
  businessStallConfirmed: tick.businessStallConfirmed,
  reasons: tick.reasons,
  replaceRecommended: tick.replaceRecommended
}));
