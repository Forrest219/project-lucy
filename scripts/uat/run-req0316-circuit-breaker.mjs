#!/usr/bin/env node
/**
 * REQ-0316 SC-02 / UAT-0316-02 — Watchdog consecutive replace failure circuit breaker.
 *
 * Runs in an isolated, disposable Docker Compose project built on the sqlite-demo
 * template (`deploy/compose/docker-compose.sqlite-demo.yml`) with an explicit image
 * (`LUCY_IMAGE` or `project-lucy:uat-req0316-s3-efe2`). It injects a startup-always-
 * fails fault for the WebUI process with threshold 3, then checks:
 *   - the log contains `webui-replace: circuit_open_exit`;
 *   - the supervisor exits actively (expected code 78) instead of silently holding
 *     for 60s (actual elapsed time from the first startup failure is recorded);
 *   - the disposable stack is removed with `docker compose -p <project> down`.
 *
 * The full structured report is written to `<out>/UAT-0316-02.json` and printed to stdout.
 * No credentials or secret values are ever printed.
 *
 * Exit codes: 0 = PASS, 1 = FAIL, 2 = BLOCKED (environment/precondition error).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, "../..");
export const DEFAULT_IMAGE = "project-lucy:uat-req0316-s3-efe2";
export const DEFAULT_PROJECT = "lucy-req0316-cb-" + randomBytes(8).toString("hex");
export const PROJECT_PREFIX = "lucy-req0316-cb-";
export const DEFAULT_THRESHOLD = 3;
export const CIRCUIT_EXIT_CODE = 78;
export const MAX_EXIT_ELAPSED_MS = 60_000;
export const SQLITE_DEMO_COMPOSE_FILE = path.join(
  REPO_ROOT,
  "deploy/compose/docker-compose.sqlite-demo.yml",
);
export const FAULT_MARKER = "[req0316-circuit-breaker] injected startup failure";

const TMP_BASE = process.env.LUCY_UAT_TMP_DIR
  || (existsSync("/private/tmp") ? "/private/tmp" : tmpdir());

export function assertSafeProject(project) {
  const value = String(project ?? "").trim();
  if (!new RegExp(`^${PROJECT_PREFIX}[a-z0-9-]+$`).test(value)) {
    throw new Error(
      `refusing compose project ${JSON.stringify(value)}: only ${PROJECT_PREFIX}* disposable projects are allowed`,
    );
  }
  return value;
}

export function parseDockerLogLines(raw) {
  const lines = [];
  for (const line of String(raw ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z\s?(.*)$/.exec(line);
    if (!match) {
      lines.push({ tsMs: null, text: line });
      continue;
    }
    const fraction = (match[2] ?? "").slice(0, 3).padEnd(3, "0");
    const tsMs = Date.parse(`${match[1]}.${fraction}Z`);
    lines.push({ tsMs: Number.isFinite(tsMs) ? tsMs : null, text: match[3] });
  }
  return lines;
}

export function analyzeCircuitLogs(rawLogs, { threshold = DEFAULT_THRESHOLD } = {}) {
  const lines = parseDockerLogLines(rawLogs).sort((a, b) => {
    if (a.tsMs === null && b.tsMs === null) return 0;
    if (a.tsMs === null) return 1;
    if (b.tsMs === null) return -1;
    return a.tsMs - b.tsMs;
  });
  const text = lines.map((line) => line.text).join("\n");
  const injectedFailureLines = lines.filter((line) => line.text.includes(FAULT_MARKER));
  const startFailedLines = lines.filter((line) => line.text.includes("webui-replace: start_failed"));
  const circuitLines = lines.filter((line) => line.text.includes("webui-replace: circuit_open_exit"));
  const failureCounters = startFailedLines
    .map((line) => Number(/failures=(\d+)/.exec(line.text)?.[1]))
    .filter((value) => Number.isFinite(value));
  const circuitCounters = circuitLines
    .map((line) => Number(/consecutiveReplaceFailures=(\d+)/.exec(line.text)?.[1]))
    .filter((value) => Number.isFinite(value));
  const firstFailureLines = [...injectedFailureLines, ...startFailedLines]
    .filter((line) => Number.isFinite(line.tsMs))
    .sort((a, b) => a.tsMs - b.tsMs);
  const firstCircuitLine = circuitLines
    .filter((line) => Number.isFinite(line.tsMs))
    .sort((a, b) => a.tsMs - b.tsMs)[0];
  const countOf = (pattern) => (text.match(pattern) || []).length;

  return {
    injectedStartupFailures: injectedFailureLines.length,
    startFailedEvents: startFailedLines.length,
    startFailedGenerations: startFailedLines.map(line => Number(/generation=(\d+)/.exec(line.text)?.[1]) || null),
    initialExitCount: countOf(/webui-exit: [^\n]*\bgeneration=0*1\b/g),
    failureTimes: startFailedLines.map(line => line.tsMs),
    startFailedFailureCounters: failureCounters,
    circuitOpened: circuitLines.length > 0,
    circuitOpenCount: circuitLines.length,
    consecutiveReplaceFailuresReported: circuitCounters.length ? Math.max(...circuitCounters) : 0,
    thresholdReached: circuitCounters.length === 1 && circuitCounters[0] === threshold,
    budgetDeniedHoldEvents: countOf(/webui-replace: budget_denied_hold/g),
    recoveredDuringCooldownEvents: countOf(/webui-replace: recovered_during_cooldown/g),
    stopConfirmFailures: countOf(/webui-replace: failed to confirm old pid=/g),
    supervisorShutdownLogged: text.includes("drain: stopping supervisor"),
    firstFailureAtMs: firstFailureLines.length ? firstFailureLines[0].tsMs : null,
    circuitOpenAtMs: firstCircuitLine?.tsMs ?? null,
  };
}

export function evaluateCircuitBreaker({
  analysis,
  threshold,
  exitStatus,
  exitCode,
  finishedAtMs,
  cleanupOk,
}) {
  const firstFailureMs = Number.isFinite(analysis?.firstFailureAtMs) ? analysis.firstFailureAtMs : null;
  const circuitOpenMs = Number.isFinite(analysis?.circuitOpenAtMs) ? analysis.circuitOpenAtMs : null;
  const finishedMs = Number.isFinite(finishedAtMs) ? finishedAtMs : null;
  const firstFailureToCircuitOpenMs =
    firstFailureMs !== null && circuitOpenMs !== null ? circuitOpenMs - firstFailureMs : null;
  const firstFailureToExitMs =
    firstFailureMs !== null && finishedMs !== null ? finishedMs - firstFailureMs : null;
  const activeExit = exitStatus === "exited" && exitCode === CIRCUIT_EXIT_CODE;
  const times = analysis.failureTimes ?? [];
  const counters = analysis.startFailedFailureCounters ?? [];
  const generations = analysis.startFailedGenerations ?? [];
  const noSilentWait = firstFailureToCircuitOpenMs !== null && firstFailureToCircuitOpenMs >= 0
    && firstFailureToExitMs !== null && firstFailureToExitMs >= firstFailureToCircuitOpenMs
    && firstFailureToExitMs < MAX_EXIT_ELAPSED_MS;
  const checks = {
    injectedStartupFailure: analysis.injectedStartupFailures === threshold + 1,
    initialExitOnce: analysis.initialExitCount === 1,
    exactlyThreeReplacements: threshold === DEFAULT_THRESHOLD && analysis.startFailedEvents === threshold,
    counters: counters.length === threshold && counters.every((n, i) => n === i + 1),
    generations: generations.length === threshold && generations.every((n, i) => n === i + 2),
    ordered: times.length === threshold && times.every((t, i) => Number.isFinite(t)
      && t >= (times[i - 1] ?? firstFailureMs) && t <= circuitOpenMs),
    circuitOpenLogged: analysis.circuitOpened === true && analysis.circuitOpenCount === 1,
    thresholdReached: analysis.consecutiveReplaceFailuresReported === threshold,
    activeSupervisorExit: activeExit,
    noSilent60sWait: noSilentWait,
    cleanupDownPreserveVolume: cleanupOk === true,
  };
  const pass = Object.values(checks).every(Boolean);
  const violation = (exitStatus === "exited" && !activeExit) || analysis.timedOutWhileWaiting
    || analysis.circuitOpenCount > 1 || analysis.injectedStartupFailures > threshold + 1
    || counters.some((n, i) => n !== i + 1) || generations.some((n,i) => n !== null && n !== i + 2)
    || (analysis.circuitOpened && (!checks.thresholdReached || !checks.exactlyThreeReplacements))
    || (times.every(Number.isFinite) && times.length === threshold && circuitOpenMs !== null && !checks.ordered)
    || firstFailureToExitMs >= MAX_EXIT_ELAPSED_MS || !cleanupOk;
  return {
    pass,
    verdict: pass ? "PASS" : violation ? "FAIL" : "BLOCKED",
    checks,
    firstFailureToCircuitOpenMs,
    firstFailureToExitMs,
    within60sLimitMs: MAX_EXIT_ELAPSED_MS,
    expectedExitCode: CIRCUIT_EXIT_CODE,
    elapsedThresholdMet: noSilentWait,
    threshold,
  };
}

function runSync(command, args, { cwd = REPO_ROOT, env = process.env, timeoutMs = 120_000 } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status ?? (result.error ? 1 : 0),
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    error: result.error ? String(result.error.message || result.error) : null,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function reservePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function parseIsoMs(raw) {
  const text = String(raw ?? "").trim();
  if (!text || text.startsWith("0001-01-01")) return null;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z$/.exec(text);
  if (match) {
    const fraction = (match[2] ?? "").slice(0, 3).padEnd(3, "0");
    const ms = Date.parse(`${match[1]}.${fraction}Z`);
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? ms : null;
}

function writeFaultShim() {
  return `#!/bin/sh
# REQ-0316 UAT-0316-02 fault injection: the WebUI entrypoint fails immediately at startup.
# Every other node invocation in the container is delegated to the real runtime.
for arg in "$@"; do
  if [ "$arg" = "server/index.ts" ]; then
    echo "${FAULT_MARKER}" >&2
    exit 1
  fi
done
for candidate in /usr/local/bin/node /usr/bin/node; do
  if [ -x "$candidate" ]; then
    exec "$candidate" "$@"
  fi
done
echo "node runtime not found" >&2
exit 127
`;
}

function renderComposeOverride({ image, threshold, faultBinDir }) {
  return `# Generated by scripts/uat/run-req0316-circuit-breaker.mjs (disposable UAT-0316-02 stack).
services:
  lucy-data-init:
    image: ${JSON.stringify(image)}
  lucy:
    image: ${JSON.stringify(image)}
    restart: "no"
    cpus: "2.0"
    mem_limit: 4g
    environment:
      PATH: /opt/req0316-cb-fault-bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
      LUCY_WEBUI_CIRCUIT_LIMIT: ${JSON.stringify(String(threshold))}
    volumes:
      - ${JSON.stringify(`${faultBinDir}:/opt/req0316-cb-fault-bin:ro`)}
`;
}

async function main() {
  const startedAt = new Date().toISOString();
  const project = assertSafeProject(process.env.LUCY_UAT_CIRCUIT_PROJECT || DEFAULT_PROJECT);
  const image = (process.env.LUCY_IMAGE || DEFAULT_IMAGE).trim();
  const requestedThreshold = Number(process.env.LUCY_UAT_CIRCUIT_THRESHOLD || DEFAULT_THRESHOLD);
  const threshold = Number.isInteger(requestedThreshold) && requestedThreshold > 0
    ? requestedThreshold
    : DEFAULT_THRESHOLD;
  if (requestedThreshold !== DEFAULT_THRESHOLD) throw new Error("SC-02 requires threshold 3");
  const waitTimeoutMs = Number(process.env.LUCY_UAT_CIRCUIT_TIMEOUT_MS || 300_000);
  const outDir = process.env.LUCY_UAT_OUT || path.resolve(REPO_ROOT, "inbox/uat-req0316-day0");
  const reportFile = process.env.LUCY_UAT_CIRCUIT_REPORT || path.join(outDir, "UAT-0316-02.json");

  if (existsSync(reportFile)) throw new Error("fresh circuit-breaker report path required");
  const report = {
    suite: "UAT-SUITE-REQ0316-RUNTIME-STALL-WATCHDOG",
    case: "UAT-0316-02",
    scenario: "Watchdog consecutive replace failure circuit breaker",
    startedAt,
    finishedAt: null,
    verdict: "BLOCKED",
    checks: {},
    compose: {
      project,
      image,
      baseFile: path.relative(REPO_ROOT, SQLITE_DEMO_COMPOSE_FILE),
      overrideFile: null,
    },
    faultInjection: {
      kind: "startup_always_fails",
      mechanism: "PATH node shim exits 1 when the WebUI entrypoint server/index.ts is launched",
      threshold,
      env: { LUCY_WEBUI_CIRCUIT_LIMIT: String(threshold) },
    },
    container: { id: null, state: null, exitCode: null, finishedAt: null, finishedAtMs: null },
    logs: {},
    timing: {},
    cleanup: { attempted: false, ok: false, status: null, command: null },
    error: null,
  };

  let tempDir = null;
  let overrideFile = null;
  let composeEnv = process.env;
  let containerId = null;
  let ownsStack = false;
  let scenarioRan = false;
  let fatalError = null;

  const composeArgs = () => {
    const files = ["-f", SQLITE_DEMO_COMPOSE_FILE];
    if (overrideFile) files.push("-f", overrideFile);
    return ["compose", "-p", project, ...files];
  };

  try {
    const dockerVersion = runSync("docker", ["version", "--format", "{{.Server.Version}}"], { timeoutMs: 20_000 });
    if (dockerVersion.status !== 0) {
      fatalError = `docker daemon unavailable: ${(dockerVersion.stderr || dockerVersion.error || "").trim().slice(0, 200)}`;
    }
    let imageId = null;
    if (!fatalError) {
      const imageInspect = runSync("docker", ["image", "inspect", "--format", "{{.Id}}", image], { timeoutMs: 20_000 });
      if (imageInspect.status !== 0 || !imageInspect.stdout.trim()) {
        fatalError = `image ${image} not found locally`;
      } else {
        imageId = imageInspect.stdout.trim();
        report.compose.imageId = imageId;
      }
    }
    if (!fatalError && !existsSync(SQLITE_DEMO_COMPOSE_FILE)) {
      fatalError = `compose file missing: ${SQLITE_DEMO_COMPOSE_FILE}`;
    }

    if (!fatalError) {
      tempDir = await mkdtemp(path.join(TMP_BASE, "lucy-req0316-cb-"));
      await chmod(tempDir, 0o700);
      const secretDir = path.join(tempDir, "secrets");
      const faultBinDir = path.join(tempDir, "fault-bin");
      await mkdir(secretDir, { recursive: true, mode: 0o700 });
      await mkdir(faultBinDir, { recursive: true, mode: 0o755 });
      const token = `${randomBytes(32).toString("hex")}\n`;
      await writeFile(path.join(secretDir, "webui-bootstrap-token"), token, { mode: 0o600 });
      const shimPath = path.join(faultBinDir, "node");
      await writeFile(shimPath, writeFaultShim(), { mode: 0o755 });
      await chmod(shimPath, 0o755);
      overrideFile = path.join(tempDir, "override.yml");
      await writeFile(
        overrideFile,
        renderComposeOverride({ image, threshold, faultBinDir }),
        { mode: 0o600 },
      );
      report.compose.overrideFile = overrideFile;

      const webPort = await reservePort();
      const proxyPort = await reservePort();
      composeEnv = {
        ...process.env,
        LUCY_IMAGE: image,
        LUCY_SQLITE_DEMO_IMAGE: image,
        LUCY_SQLITE_DEMO_SECRET_DIR: secretDir,
        LUCY_SQLITE_DEMO_WEBUI_HOST_PORT: "127.0.0.1:" + webPort,
        LUCY_SQLITE_DEMO_PROXY_HOST_PORT: "127.0.0.1:" + proxyPort,
      };

      const label = "label=com.docker.compose.project=" + project;
      for (const query of [["ps", "-aq"], ["volume", "ls", "-q"], ["network", "ls", "-q"]]) {
        const existing = runSync("docker", [...query, "--filter", label]);
        if (existing.status !== 0 || existing.stdout.trim()) throw new Error("fresh circuit-breaker project required");
      }
      ownsStack = true;
      const up = runSync("docker", [...composeArgs(), "up", "-d", "--no-build"], {
        env: composeEnv,
        timeoutMs: 120_000,
      });
      if (up.status !== 0) {
        fatalError = `docker compose up failed: ${(up.stderr || up.stdout || up.error || "").trim().slice(-400)}`;
      } else {
        const ps = runSync("docker", [...composeArgs(), "ps", "-a", "-q", "lucy"], {
          env: composeEnv,
          timeoutMs: 30_000,
        });
        containerId = ps.stdout.trim().split(/\s+/).filter(Boolean).pop() || null;
        if (!containerId) {
          fatalError = "could not resolve the lucy container id after compose up";
        }
      }

      if (!fatalError) {
        report.container.id = containerId.slice(0, 12);
        const deadline = Date.now() + waitTimeoutMs;
        let containerState = null;
        let exitCode = null;
        let finishedAtRaw = null;
        let finishedAtMs = null;
        let timedOut = false;
        const inspectFormat = "{{.State.Status}}|{{.State.ExitCode}}|{{.State.FinishedAt}}";
        while (Date.now() < deadline) {
          const inspected = runSync("docker", ["inspect", "--format", inspectFormat, containerId], {
            timeoutMs: 15_000,
          });
          if (inspected.status === 0) {
            const [state, codeRaw, finishedRaw] = inspected.stdout.trim().split("|");
            containerState = state || null;
            exitCode = Number.isFinite(Number(codeRaw)) ? Number(codeRaw) : null;
            finishedAtRaw = finishedRaw || null;
            finishedAtMs = parseIsoMs(finishedRaw);
            if (containerState === "exited" || containerState === "dead") break;
          }
          await sleep(500);
        }
        if (containerState !== "exited" && containerState !== "dead") {
          timedOut = true;
        }
        report.container.state = containerState;
        report.container.exitCode = exitCode;
        report.container.finishedAt = finishedAtRaw;
        report.container.finishedAtMs = finishedAtMs;
        report.container.timedOut = timedOut;

        const logResult = runSync("docker", ["logs", "-t", containerId], { timeoutMs: 60_000 });
        if (logResult.status !== 0) throw new Error("container logs unavailable");
        const rawLogs = [logResult.stdout, logResult.stderr].filter(Boolean).join("\n");
        const analysis = analyzeCircuitLogs(rawLogs, { threshold });
        report.logs = {
          ...analysis,
          rawBytes: Buffer.byteLength(rawLogs),
          timedOutWhileWaiting: timedOut,
        };
        scenarioRan = true;
      }
    }
  } catch (err) {
    fatalError = err instanceof Error ? err.message : String(err);
  } finally {
    if (ownsStack) {
      const down = runSync(
        "docker",
        [...composeArgs(), "down"],
        { env: composeEnv, timeoutMs: 180_000 },
      );
      const label = `label=com.docker.compose.project=${project}`;
      const residualContainers = runSync(
        "docker",
        ["ps", "-a", "-q", "--filter", label],
        { timeoutMs: 20_000 },
      );
      const residualVolumes = runSync(
        "docker",
        ["volume", "ls", "-q", "--filter", label],
        { timeoutMs: 20_000 },
      );
      const containersLeft = residualContainers.stdout.split(/\s+/).filter(Boolean).length;
      const volumesLeft = residualVolumes.stdout.split(/\s+/).filter(Boolean).length;
      report.cleanup = {
        attempted: true,
        ok: down.status === 0 && residualContainers.status === 0 && residualVolumes.status === 0 && containersLeft === 0 && volumesLeft > 0,
        status: down.status,
        residualContainers: containersLeft,
        residualVolumes: volumesLeft,
        command: `docker compose -p ${project} -f ${SQLITE_DEMO_COMPOSE_FILE} -f ${overrideFile} down`,
      };
    } else if (tempDir) {
      report.cleanup = {
        attempted: false,
        ok: false,
        status: null,
        command: `docker compose -p ${project} down`,
      };
    }
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (fatalError || !scenarioRan) {
    report.error = fatalError || report.error || "scenario did not run";
    report.verdict = "BLOCKED";
    report.finishedAt = new Date().toISOString();
    await mkdir(path.dirname(reportFile), { recursive: true });
    await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    report.reportFile = reportFile;
    console.log(JSON.stringify(report, null, 2));
    process.exit(2);
  }

  const analysis = report.logs;
  const evaluation = evaluateCircuitBreaker({
    analysis,
    threshold,
    exitStatus: report.container.state,
    exitCode: report.container.exitCode,
    finishedAtMs: report.container.finishedAtMs,
    cleanupOk: report.cleanup.ok,
  });
  report.checks = evaluation.checks;
  report.timing = {
    firstFailureAt: Number.isFinite(analysis.firstFailureAtMs)
      ? new Date(analysis.firstFailureAtMs).toISOString()
      : null,
    circuitOpenAt: Number.isFinite(analysis.circuitOpenAtMs)
      ? new Date(analysis.circuitOpenAtMs).toISOString()
      : null,
    containerFinishedAt: report.container.finishedAt,
    firstFailureToCircuitOpenMs: evaluation.firstFailureToCircuitOpenMs,
    firstFailureToExitMs: evaluation.firstFailureToExitMs,
    within60sLimitMs: evaluation.within60sLimitMs,
    elapsedThresholdMet: evaluation.elapsedThresholdMet,
  };
  report.verdict = evaluation.verdict;
  report.finishedAt = new Date().toISOString();

  await mkdir(path.dirname(reportFile), { recursive: true });
  await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  report.reportFile = reportFile;
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.verdict === "PASS" ? 0 : report.verdict === "BLOCKED" ? 2 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`[req0316-circuit-breaker] error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(2);
  });
}
