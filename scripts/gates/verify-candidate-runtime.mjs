#!/usr/bin/env node
// Verify a pushed candidate by digest with no-build compose (REQ-0274 / C2).
// Refuses tags and local rebuilds. Always tears down the unique project + volume.
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { REPO_ROOT, parseArgv } from "../e2e/lib/common.mjs";

const COMPOSE_FILE = path.join(REPO_ROOT, "deploy/compose/docker-compose.candidate-amd64-probe.yml");
const DIGEST_REF_RE = /^([a-z0-9._-]+(?::\d+)?\/[a-z0-9._/-]+)@(sha256:[0-9a-f]{64})$/;

export function parseCandidateImageRef(ref) {
  const value = String(ref ?? "").trim();
  if (!value) throw new Error("image ref is required");
  if (/:[^/@]+$/.test(value) && !value.includes("@sha256:")) {
    throw new Error(`refusing tag-based image ref (digest required): ${value}`);
  }
  const match = DIGEST_REF_RE.exec(value);
  if (!match) {
    throw new Error(`image ref must be repository@sha256:<64 hex>, got: ${value}`);
  }
  return {
    repository: match[1].toLowerCase(),
    digest: match[2].toLowerCase(),
    ref: `${match[1].toLowerCase()}@${match[2].toLowerCase()}`,
  };
}

export function assertImageIdentity({ expectedRef, repoDigests, architecture, os }) {
  if (!Array.isArray(repoDigests) || !repoDigests.includes(expectedRef)) {
    throw new Error("identity mismatch: candidate ref absent from RepoDigests");
  }
  if (os !== "linux" || architecture !== "amd64") {
    throw new Error(`architecture mismatch: expected linux/amd64, got ${os}/${architecture}`);
  }
}

export function buildProjectName({ runId, pid = process.pid, nonce = randomBytes(6).toString("hex") } = {}) {
  const suffix = String(runId ?? randomBytes(4).toString("hex")).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24);
  return `lucy-cand-${pid}-${suffix || "probe"}-${nonce}`;
}

function runDocker(args, { env, timeoutMs = 60_000 } = {}) {
  const result = spawnSync("docker", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    throw new Error(`docker ${args.join(" ")} failed (exit ${result.status}): ${detail}`);
  }
  return result;
}

async function waitForJson(url, { timeoutMs = 120_000, intervalMs = 1_000 } = {}) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  throw new Error(`probe timeout after ${timeoutMs}ms for ${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function waitForMcp(url, { timeoutMs = 60_000, intervalMs = 1_000 } = {}) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url, {
        redirect: "error", method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "candidate-probe", method: "tools/list" }),
        signal: AbortSignal.timeout(5_000),
      });
      if (response.status === 404) throw new Error("MCP returned HTTP 404");
      if ([200, 400, 401, 403].includes(response.status)) return response.status;
      throw new Error(`unexpected MCP HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  throw new Error(`MCP probe timeout after ${timeoutMs}ms for ${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

export async function verifyCandidateRuntime({
  imageRef, expectedKtxVersion, expectedLucyVersion, expectedSha = process.env.GITHUB_SHA,
  runId = process.env.GITHUB_RUN_ID, docker = runDocker, waitHealth = waitForJson, waitMcp = waitForMcp,
} = {}) {
  const { ref, digest } = parseCandidateImageRef(imageRef);
  if (!expectedLucyVersion || !expectedKtxVersion) throw new Error("both versions are required");
  // The previous gates already ran this digest on the same hosted runner.
  const image = JSON.parse(docker(["image", "inspect", ref, "--format", "{{json .}}"]).stdout);
  assertImageIdentity({ expectedRef: ref, repoDigests: image.RepoDigests, architecture: image.Architecture, os: image.Os });
  if (!/^sha256:[0-9a-f]{64}$/.test(image.Id)) throw new Error("missing or invalid image ID");
  const project = buildProjectName({ runId });
  const compose = (...args) => docker(["compose", "-p", project, "-f", COMPOSE_FILE, ...args], {
    env: { LUCY_CANDIDATE_IMAGE: ref }, timeoutMs: 120_000,
  }).stdout.trim();
  const endpoint = port => {
    const addr = compose("port", "lucy", port);
    if (!/^127\.0\.0\.1:[0-9]+$/.test(addr)) throw new Error("expected a single loopback address");
    return "http://" + addr;
  };

  let failure;
  try {
    compose("up", "-d", "--no-build", "--pull", "never");
    const id = compose("ps", "-q", "lucy");
    if (!/^[0-9a-f]{12,64}$/.test(id)) throw new Error("expected one running candidate container");
    const runningImage = docker(["container", "inspect", "--format", "{{.Image}}", id]).stdout.trim();
    if (runningImage !== image.Id) throw new Error("running image ID mismatch");
    const health = await waitHealth(endpoint("5174") + "/api/health");
    if (health?.ok !== true || health.data?.lucyVersion !== expectedLucyVersion ||
        health.data.bundledKtxVersion !== expectedKtxVersion ||
        (expectedSha && health.data.gitSha !== expectedSha)) {
      throw new Error("candidate health, version or revision mismatch");
    }
    await waitMcp(endpoint("7879") + "/mcp");
    const version = compose("exec", "-T", "lucy", "ktx", "--version");
    if (!version.split(/\r?\n/).includes("@kaelio/ktx " + expectedKtxVersion)) {
      throw new Error("unexpected KTX CLI version");
    }
    return { ok: true, project, imageId: image.Id, digest };
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      // Only this run's disposable project-scoped volume contains the seed.
      compose("down", "-v", "--remove-orphans");
    } catch (cleanupError) {
      if (failure) throw new AggregateError([failure, cleanupError], failure.message + "; cleanup failed: " + cleanupError.message);
      throw cleanupError;
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgv(process.argv.slice(2), { "image-ref": "value", "lucy-version": "value", "ktx-version": "value" });
    const result = await verifyCandidateRuntime({
      imageRef: args["image-ref"], expectedLucyVersion: args["lucy-version"], expectedKtxVersion: args["ktx-version"],
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error("verify-candidate-runtime:", error.message);
    process.exitCode = 1;
  }
}
