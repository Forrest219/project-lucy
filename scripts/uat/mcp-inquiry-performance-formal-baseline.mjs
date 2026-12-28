#!/usr/bin/env node
/** Separate review and named acceptance. Neither command executes a workload. */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { DEFAULT_EVIDENCE_DIR } from "../e2e/run-mcp-inquiry-performance.mjs";
import {
  acceptBaseline, baselineFileName, sha256Hex, writeBaselineCandidate
} from "../e2e/lib/mcp-inquiry-performance-evidence.mjs";
import { buildFormalBaselineCandidate } from "../e2e/lib/mcp-inquiry-performance-formal-baseline.mjs";

const USAGE = "candidate --run-id <id> | accept --run-id <id> --candidate-digest sha256:<hex> --accepted-by <name>";

export function formalBaselineCommand(args, evidenceRoot = DEFAULT_EVIDENCE_DIR) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    "run-id": { type: "string" }, "accepted-by": { type: "string" }, "candidate-digest": { type: "string" }
  } });
  const [action] = positionals;
  const runId = values["run-id"];
  const acceptedBy = values["accepted-by"]?.trim();
  const reviewDigest = values["candidate-digest"];
  if (positionals.length !== 1 || !["candidate", "accept"].includes(action) || !/^mip-[a-zA-Z0-9_-]+$/.test(runId) ||
      (action === "candidate" ? acceptedBy || reviewDigest : !acceptedBy || !reviewDigest)) throw new Error(USAGE);
  const evidenceDir = path.join(evidenceRoot, runId);
  const { gitSha, environmentProfile } = JSON.parse(readFileSync(path.join(evidenceDir, "formal.json")));
  const baseline = buildFormalBaselineCandidate({ evidenceDir, gitSha, environmentProfile });
  const baselinesDir = path.join(path.dirname(evidenceRoot), "baselines");
  const target = path.join(baselinesDir, baselineFileName(baseline));
  if (existsSync(target)) {
    const raw = readFileSync(target);
    if (!isDeepStrictEqual(JSON.parse(raw), baseline)) throw new Error("refusing to replace a different or accepted baseline");
    const candidateDigest = "sha256:" + sha256Hex(raw);
    if (action === "accept") {
      if (reviewDigest !== candidateDigest) throw new Error("reviewed candidate digest mismatch");
      const accepted = acceptBaseline({ baselinesDir, baseline, acceptedBy });
      return { runId, status: accepted.baseline.status, file: target, acceptedBy, baselineDigest: "sha256:" + accepted.digest };
    }
    return { runId, status: baseline.status, file: target, candidateDigest };
  }
  if (action !== "candidate") throw new Error("create and review the candidate before explicit acceptance");
  const candidate = writeBaselineCandidate({ baselinesDir, baseline });
  return { runId, status: baseline.status, file: target, candidateDigest: "sha256:" + candidate.digest };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--help")) console.log(USAGE);
  else {
    try {
      console.log(JSON.stringify(formalBaselineCommand(process.argv.slice(2))));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 2;
    }
  }
}
