/**
 * REQ-0218 — IQC-v043 artifact-backed case evaluators.
 *
 * Some IQC cases are produced by standalone phase/base/host runners. The strict
 * suite consumes those immutable artifacts instead of re-running heavy stacks.
 * Missing artifacts are BLOCKED, never PASS.
 */

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

export function evaluatePhaseArtifacts(phaseResults, requiredPhases) {
  const phases = asArray(phaseResults?.phases);
  if (phases.length === 0) {
    return { status: "BLOCKED", reason: "phase_results_artifact_missing" };
  }
  // A missing phase or a later retry cannot erase an observed failure.
  const failures = phases.filter(p => requiredPhases.includes(p?.phase) && p.status === "FAIL");
  if (failures.length) {
    return { status: "FAIL", reason: "phase_results_failed:" + failures.map(p => p.phase).join(",") };
  }
  const byName = new Map(phases.map((entry) => [entry?.phase, entry]));
  const missing = requiredPhases.filter((name) => !byName.has(name));
  if (missing.length > 0) {
    return { status: "BLOCKED", reason: `phase_results_missing:${missing.join(",")}` };
  }
  const failed = requiredPhases.filter((name) => byName.get(name)?.status !== "PASS");
  if (failed.length > 0) {
    return {
      status: "BLOCKED",
      reason: `phase_results_blocked:${failed
        .map((name) => `${name}=${byName.get(name)?.status ?? "UNKNOWN"}`)
        .join(",")}`
    };
  }
  return { status: "PASS", reason: null };
}

export function evaluateBaseCompareArtifact(result, checkName) {
  if (!result || typeof result !== "object") {
    return { status: "BLOCKED", reason: "base_compare_artifact_missing" };
  }
  const checks = asArray(result.checks);
  const check = checks.find((entry) => entry?.name === checkName);
  if (!check) {
    return { status: "BLOCKED", reason: `base_compare_check_missing:${checkName}` };
  }
  return check.ok === true
    ? { status: "PASS", reason: null, observed: check.observed ?? null }
    : { status: "FAIL", reason: `base_compare_check_failed:${checkName}`, observed: check.observed ?? null };
}

export function evaluateHostCaptureArtifacts(candidate, base) {
  const statusOf = (result) => {
    if (!result || typeof result !== "object") return "MISSING";
    return result.verdict ?? result.status ?? "UNKNOWN";
  };
  const candidateStatus = statusOf(candidate);
  const baseStatus = statusOf(base);
  if (candidateStatus === "MISSING" || baseStatus === "MISSING") {
    return {
      status: "BLOCKED",
      reason: `host_capture_artifact_missing:candidate=${candidateStatus},base=${baseStatus}`
    };
  }
  if (candidateStatus === "FAIL" || baseStatus === "FAIL") {
    return { status: "FAIL", reason: `host_capture_failed:candidate=${candidateStatus},base=${baseStatus}` };
  }
  if (candidateStatus !== "PASS" || baseStatus !== "PASS") {
    return { status: "BLOCKED", reason: `host_capture_blocked:candidate=${candidateStatus},base=${baseStatus}` };
  }
  return { status: "PASS", reason: null };
}
