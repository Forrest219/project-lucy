#!/usr/bin/env node
/**
 * REQ-0143 — record a WebUI replace attempt before TERM/start (shell entry).
 * Usage: node --import tsx scripts/runtime/webui-replace-budget.ts <projectRoot> <pid> <reason>
 */
import { commitReplaceAttempt } from "../../webui/server/runtime/authorization-write-liveness.js";

const [projectRoot, pidRaw, reason] = process.argv.slice(2);
if (!projectRoot || !pidRaw || !reason) {
  console.error("usage: webui-replace-budget.ts <projectRoot> <pid> <reason>");
  process.exit(2);
}

const pid = Number(pidRaw);
if (!Number.isInteger(pid) || pid <= 0) {
  console.error("pid must be a positive integer");
  process.exit(2);
}

const result = await commitReplaceAttempt(projectRoot, Date.now(), { pid, reason });
console.log(JSON.stringify({
  allowed: result.allowed,
  nextAllowedAtMs: result.state.nextAllowedAtMs,
  lastPid: result.state.lastPid,
  lastReason: result.state.lastReason
}));
