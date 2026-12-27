#!/usr/bin/env node
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertBuildSourceUnchanged,
  collectBuildSource,
  resolveOrdinaryBuildSource
} from "../release/lucy-build-revision.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function resolveSmokeSource() {
  try {
    return resolveOrdinaryBuildSource({ repoRoot: REPO_ROOT, env: process.env });
  } catch (error) {
    throw new Error(`refusing Docker smoke build: ${error.message}`);
  }
}

function assertSmokeSourceUnchanged(before, stage) {
  let after;
  try {
    after = collectBuildSource({ repoRoot: REPO_ROOT });
  } catch (error) {
    throw new Error(`source recheck after ${stage} failed: ${error.message}`);
  }
  assertBuildSourceUnchanged(before, after, stage);
}

async function verifyImageBuildIdentity(image, expected, env) {
  const schemaLabel = await run("docker", ["image", "inspect", image, "--format", '{{index .Config.Labels "io.lucy.build.schema"}}'], {
    capture: true,
    env,
    timeoutMs: 60_000
  });
  if (schemaLabel.stdout.trim() !== "1") {
    throw new Error(`${image} image label io.lucy.build.schema expected 1, got ${JSON.stringify(schemaLabel.stdout.trim())}`);
  }
  const checkScript = `
set -eu
test "$(cat /usr/share/lucy/build/VERSION)" = "$EXPECTED_VERSION"
test "$(cat /usr/share/lucy/build/BUILD_REVISION)" = "$EXPECTED_REVISION"
test "$(cat /app/VERSION)" = "$EXPECTED_VERSION"
test "$(cat /app/BUILD_REVISION)" = "$EXPECTED_REVISION"
test "$(stat -c '%u:%g:%a' /usr/share/lucy)" = "0:0:555"
test "$(stat -c '%u:%g:%a' /usr/share/lucy/build)" = "0:0:555"
for f in VERSION BUILD_REVISION BUILD_INFO.json; do
  test "$(stat -c '%u:%g:%a' /usr/share/lucy/build/$f)" = "0:0:444"
done
node --input-type=commonjs -e '
const fs = require("node:fs");
const info = JSON.parse(fs.readFileSync("/usr/share/lucy/build/BUILD_INFO.json", "utf8"));
const expectedKeys = ["gitDirty", "gitSha", "productVersion", "releaseChannel", "schemaVersion"];
if (JSON.stringify(Object.keys(info).sort()) !== JSON.stringify(expectedKeys)) process.exit(1);
if (info.schemaVersion !== 1) process.exit(1);
if (info.productVersion !== process.env.EXPECTED_VERSION) process.exit(1);
if (info.releaseChannel !== process.env.EXPECTED_CHANNEL) process.exit(1);
if (info.gitSha !== process.env.EXPECTED_SHA) process.exit(1);
if (info.gitDirty !== (process.env.EXPECTED_REVISION.endsWith("-dirty"))) process.exit(1);
'
if test -w /usr/share/lucy/build/VERSION; then echo "identity file is writable"; exit 1; fi
if echo x > /usr/share/lucy/build/VERSION 2>/dev/null; then echo "identity file was replaced"; exit 1; fi
if rm -f /usr/share/lucy/build/VERSION 2>/dev/null; then echo "identity file was deleted"; exit 1; fi
if ln -s /tmp /usr/share/lucy/build/escape 2>/dev/null; then echo "identity dir allowed symlink"; exit 1; fi
if echo x > /usr/share/lucy/build/new-file 2>/dev/null; then echo "identity dir was writable"; exit 1; fi
`;
  await run("docker", [
    "compose", "-f", "docker-compose.yml", "-p", "lucy-p0-smoke", "run", "--rm", "--no-deps", "--pull", "never",
    "-e", `EXPECTED_VERSION=${expected.productVersion}`,
    "-e", `EXPECTED_REVISION=${expected.revision}`,
    "-e", `EXPECTED_CHANNEL=${expected.releaseChannel}`,
    "-e", `EXPECTED_SHA=${expected.gitSha}`,
    "--entrypoint", "/bin/sh",
    "lucy", "-ec", checkScript
  ], { capture: true, env: { ...env, LUCY_IMAGE: image }, timeoutMs: 60_000 });
}

async function writeReceipt({ out, entry, imageRef, expected, env }) {
  const imageIdResult = await run("docker", ["image", "inspect", imageRef, "--format", "{{.Id}}"], {
    capture: true,
    env,
    timeoutMs: 60_000
  });
  const imageId = imageIdResult.stdout.trim();
  await run(process.execPath, [
    path.join(REPO_ROOT, "scripts/release/lucy-build-receipt.mjs"),
    "--out", out,
    "--entry", entry,
    "--identity-format", "schema1",
    "--image-ref", imageRef,
    "--image-id", imageId,
    "--platform", expected.platform,
    "--product-version", expected.productVersion,
    "--release-channel", expected.releaseChannel,
    "--git-sha", expected.gitSha,
    "--git-dirty", expected.gitDirtyFlag
  ], { capture: true, env, timeoutMs: 60_000 });
}

const args = new Set(process.argv.slice(2));
const runDocker = args.has("--docker");
// Daily Docker smoke runs alongside the Vitest partitions gated by spec-and-webui.
const skipWebuiSuite = args.has("--skip-webui-suite");
const expectedKtxVersion = process.env.LUCY_EXPECTED_KTX_VERSION ?? "0.16.0";
let tempDockerConfig;
let defaultDockerConfig;

// Process groups spawned with `detached: true` survive a Ctrl-C aimed at the
// foreground group, so we track them and kill them on signal.
const detachedGroups = new Set();

function trackGroup(child) {
  if (child.pid) detachedGroups.add(child.pid);
  child.once("close", () => {
    if (child.pid) detachedGroups.delete(child.pid);
  });
}

function killTrackedGroups() {
  for (const pid of detachedGroups) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      /* group already gone */
    }
  }
  detachedGroups.clear();
}

process.on("SIGINT", () => {
  killTrackedGroups();
  process.exit(130);
});
process.on("SIGTERM", () => {
  killTrackedGroups();
  process.exit(143);
});

// Terminate a child AND the process group it leads. `npm run ...` spawns a
// grandchild chain (npm -> sh -> tsx -> node): a signal sent to npm alone is
// not forwarded, the grandchild keeps the inherited stdout pipe open, and
// Node therefore never emits 'close'. Killing the group is the only reliable
// teardown, and it must be bounded so the gate fails with a diagnosis.
async function terminateGroup(child, graceMs = 5_000) {
  try {
    child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
  await Promise.race([
    once(child, "close").catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, graceMs))
  ]);
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    try {
      process.kill(-child.pid, signal);
    } catch {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  try {
    child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

function run(command, commandArgs, options = {}) {
  const timeoutMs = options.timeoutMs ?? 0;
  return new Promise((resolve, reject) => {
    const label = [command, ...commandArgs].join(" ");
    console.log(`\n[p0-smoke] $ ${label}`);
    const child = spawn(command, commandArgs, {
      cwd: options.cwd ?? process.cwd(),
      env: { ...process.env, ...(options.env ?? {}) },
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
      // A bounded command must be killable as a whole; see terminateGroup().
      detached: timeoutMs > 0
    });
    if (timeoutMs > 0) trackGroup(child);
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let timer = null;
    let settled = false;
    const finish = (apply) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      apply();
    };
    const timeoutError = () => {
      const error = new Error(`${label} exceeded its ${timeoutMs} ms limit and was terminated`);
      error.stdout = stdout;
      error.stderr = stderr;
      error.timedOut = true;
      return error;
    };
    if (child.stdout) child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    if (child.stderr) child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code) => {
      // While a timeout teardown is in flight the timer callback owns the
      // settlement. Settling here would reject the promise early, and the
      // top-level handler reacts by calling process.exit() - which would tear
      // the script down before terminateGroup() had a chance to kill the
      // process group, leaving the grandchildren behind.
      if (timedOut) return;
      finish(() => {
        if (code === 0) {
          resolve({ stdout, stderr });
          return;
        }
        const error = new Error(`${label} failed with exit code ${code}`);
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      });
    });
    if (timeoutMs > 0) {
      timer = setTimeout(async () => {
        timedOut = true;
        await terminateGroup(child);
        finish(() => reject(timeoutError()));
      }, timeoutMs);
    }
  });
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} returned HTTP ${res.status}`);
  return await res.json();
}

async function fetchMcpStatus(url) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream"
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "p0-smoke", method: "tools/list" })
  });
  if (res.status === 404) throw new Error(`${url} returned HTTP 404`);
  return res.status;
}

async function waitForMcpStatus(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      return await fetchMcpStatus(url);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw lastError ?? new Error(`Timed out waiting for MCP ${url}`);
}

async function waitFor(url, options = {}) {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      return await fetchJson(url);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}`);
}

async function localSmoke() {
  await run("npm", ["run", "lint:spec"], { timeoutMs: 10 * 60_000 });
  await run("npm", ["run", "smoke:p0:delivery-isolation"], { timeoutMs: 10 * 60_000 });
  await run("npm", ["run", "build"], { cwd: "webui", timeoutMs: 15 * 60_000 });
  if (skipWebuiSuite) {
    console.log("[p0-smoke] skipping the WebUI suite (--skip-webui-suite): spec-and-webui owns it");
  } else {
    await run("npm", ["test"], { cwd: "webui", timeoutMs: 25 * 60_000 });
  }
  await run("bash", ["-n", "scripts/runtime/docker-entrypoint.sh", "scripts/runtime/docker-healthcheck.sh"], { timeoutMs: 2 * 60_000 });
  await run("npm", ["run", "smoke:p0:docker-entrypoint:test"], { timeoutMs: 10 * 60_000 });
  await run("npm", ["run", "smoke:p0:docker-healthcheck:test"], { timeoutMs: 10 * 60_000 });
  await run("npm", ["run", "smoke:p0:access-template:test"], { timeoutMs: 10 * 60_000 });
  await run("docker", ["compose", "config"], { capture: true, timeoutMs: 5 * 60_000 });

  const env = {
    LUCY_WEBUI_PORT: "55174",
    LUCY_PROXY_PORT: "57879",
    LUCY_PROXY_UPSTREAM_PORT: "1",
    KTX_INTERNAL_TOKEN: "p0-smoke-local-token"
  };
  console.log("\n[p0-smoke] starting local WebUI smoke server");
  // `npm run start` runs the WebUI server as a GRANDCHILD chain
  // (npm -> sh -> tsx -> node). Two consequences, both observed on CI:
  //   1. SIGTERM to npm alone is not forwarded, so the server keeps running.
  //   2. The server inherits this process's stdout/stderr pipes, and Node
  //      emits 'close' only after those streams are closed - so awaiting
  //      'close' waited forever and the gate hung until the job timeout.
  // Give the child its own process group, hand it the parent's stdio directly
  // (no pipe to keep open), and always terminate the whole group.
  const child = spawn("npm", ["run", "start"], {
    cwd: "webui",
    env: { ...process.env, ...env },
    stdio: ["ignore", "inherit", "inherit"],
    detached: true
  });
  trackGroup(child);
  try {
    const health = await waitFor("http://127.0.0.1:55174/api/health");
    if (health?.ok !== true) throw new Error("/api/health envelope was not ok");
    const html = await fetch("http://127.0.0.1:55174/");
    if (!html.ok) throw new Error(`/ returned HTTP ${html.status}`);
    const body = await html.text();
    if (!body.includes("<div id=\"root\"></div>")) throw new Error("SPA root element missing");
  } finally {
    await terminateGroup(child);
  }
}

async function dockerSmoke() {
  defaultDockerConfig = process.env.DOCKER_CONFIG;
  const dockerWebPort = process.env.LUCY_DOCKER_SMOKE_WEB_PORT ?? "55175";
  const dockerProxyPort = process.env.LUCY_DOCKER_SMOKE_PROXY_PORT ?? "57880";
  const hostArch = process.arch === "arm64" ? "arm64" : "amd64";
  const targetPlatform = process.env.TARGETPLATFORM ?? `linux/${hostArch}`;
  const targetArch = process.env.TARGETARCH ?? hostArch;
  const source = resolveSmokeSource();
  const lucyVersion = source.productVersion;
  const lucyGitSha = source.gitSha;
  const lucyGitDirty = source.gitDirtyFlag;
  const lucyRevision = source.gitDirty ? `${lucyGitSha}-dirty` : lucyGitSha;
  const expected = {
    productVersion: lucyVersion,
    releaseChannel: "preview",
    gitSha: lucyGitSha,
    gitDirty: source.gitDirty,
    gitDirtyFlag: lucyGitDirty,
    revision: lucyRevision,
    platform: targetPlatform
  };
  const composeEnv = {
    LUCY_WEBUI_HOST_PORT: dockerWebPort,
    LUCY_PROXY_HOST_PORT: dockerProxyPort,
    LUCY_ALLOW_PLACEHOLDER_KTX: "1",
    LUCY_IMAGE: "project-lucy:local",
    TARGETPLATFORM: targetPlatform,
    TARGETARCH: targetArch,
    KTX_VERSION: expectedKtxVersion,
    LUCY_EXPECTED_KTX_VERSION: expectedKtxVersion,
    LUCY_VERSION: lucyVersion,
    LUCY_RELEASE_CHANNEL: "preview",
    LUCY_GIT_SHA: lucyGitSha,
    LUCY_GIT_DIRTY: lucyGitDirty
  };
  let buildEnv = {
    TARGETPLATFORM: targetPlatform,
    TARGETARCH: targetArch,
    LUCY_VERSION: lucyVersion,
    LUCY_RELEASE_CHANNEL: "preview",
    LUCY_GIT_SHA: lucyGitSha,
    LUCY_GIT_DIRTY: lucyGitDirty
  };
  if (!defaultDockerConfig) {
    tempDockerConfig = await mkdtemp(path.join(tmpdir(), "lucy-docker-config-"));
    console.log(`[p0-smoke] using temporary DOCKER_CONFIG=${tempDockerConfig}`);
    buildEnv = { ...buildEnv, DOCKER_CONFIG: tempDockerConfig };
  }
  await run("docker", ["info"], { capture: true, timeoutMs: 5 * 60_000 });
  await run("docker", [
    "build",
    "--build-arg", `KTX_VERSION=${expectedKtxVersion}`,
    "--build-arg", `TARGETPLATFORM=${targetPlatform}`,
    "--build-arg", `TARGETARCH=${targetArch}`,
    "--build-arg", `LUCY_VERSION=${lucyVersion}`,
    "--build-arg", "LUCY_RELEASE_CHANNEL=preview",
    "--build-arg", `LUCY_GIT_SHA=${lucyGitSha}`,
    "--build-arg", `LUCY_GIT_DIRTY=${lucyGitDirty}`,
    "-t", "project-lucy:p0-smoke",
    "."
  ], { env: buildEnv, timeoutMs: 20 * 60_000 });
  assertSmokeSourceUnchanged(source, "docker build");
  try {
    await run("docker", ["compose", "-p", "lucy-p0-smoke", "up", "-d", "--build"], { env: composeEnv, timeoutMs: 18 * 60_000 });
    assertSmokeSourceUnchanged(source, "compose build");
    await run("npm", [
      "run",
      "smoke:p0:delivery-isolation",
      "--",
      "--check-images",
      "--image",
      "project-lucy:p0-smoke",
      "--image",
      "project-lucy:local"
    ], { timeoutMs: 10 * 60_000 });
    await verifyImageBuildIdentity("project-lucy:p0-smoke", expected, buildEnv);
    await verifyImageBuildIdentity("project-lucy:local", expected, composeEnv);
    const receiptDir = process.env.LUCY_BUILD_RECEIPT_DIR ?? "inbox";
    await writeReceipt({
      out: path.join(receiptDir, "p0-smoke-build-receipt.json"),
      entry: "p0-smoke",
      imageRef: "project-lucy:p0-smoke",
      expected,
      env: buildEnv
    });
    await writeReceipt({
      out: path.join(receiptDir, "p0-smoke-compose-build-receipt.json"),
      entry: "p0-smoke-compose",
      imageRef: "project-lucy:local",
      expected,
      env: composeEnv
    });
    const health = await waitFor(`http://127.0.0.1:${dockerWebPort}/api/health`, { timeoutMs: 120_000 });
    if (health?.ok !== true) throw new Error("docker /api/health envelope was not ok");
    if (health?.data?.bundledKtxVersion !== expectedKtxVersion) {
      throw new Error(`docker /api/health bundledKtxVersion expected ${expectedKtxVersion}, got ${health?.data?.bundledKtxVersion}`);
    }
    const version = await run("docker", ["compose", "-p", "lucy-p0-smoke", "exec", "-T", "lucy", "ktx", "--version"], { capture: true, env: composeEnv, timeoutMs: 5 * 60_000 });
    if (!version.stdout.includes(`@kaelio/ktx ${expectedKtxVersion}`)) {
      throw new Error(`docker ktx --version expected @kaelio/ktx ${expectedKtxVersion}, got ${version.stdout.trim()}`);
    }
    // Proxy may lag /api/health by a few seconds after container start; retry.
    const proxyStatus = await waitForMcpStatus(`http://127.0.0.1:${dockerProxyPort}/mcp`, { timeoutMs: 60_000 });
    if (![200, 400, 401, 403].includes(proxyStatus)) {
      throw new Error(`docker MCP proxy returned unexpected HTTP ${proxyStatus}`);
    }
    await run("bash", ["scripts/release/assert-image-elf-arch.sh", "project-lucy:local", targetArch], { env: composeEnv, timeoutMs: 5 * 60_000 });
    await run("docker", ["compose", "-p", "lucy-p0-smoke", "ps"], { env: composeEnv, timeoutMs: 5 * 60_000 });
  } catch (error) {
    await run("docker", ["compose", "-p", "lucy-p0-smoke", "logs", "--no-color", "lucy"], {
      capture: true,
      env: composeEnv,
      timeoutMs: 60_000
    }).then((result) => {
      if (result.stdout) console.error("[p0-smoke] docker lucy logs:\n" + result.stdout);
      if (result.stderr) console.error(result.stderr);
    }).catch((logError) => {
      console.error(`[p0-smoke] failed to dump docker logs: ${logError.message}`);
    });
    throw error;
  } finally {
    await run("docker", ["compose", "-p", "lucy-p0-smoke", "down"], { capture: true, env: composeEnv, timeoutMs: 10 * 60_000 }).catch((error) => {
      console.error(error.message);
    });
  }
}

try {
  await localSmoke();
  if (runDocker) await dockerSmoke();
  console.log("\n[p0-smoke] PASS");
} catch (error) {
  console.error(`\n[p0-smoke] FAIL: ${error.message}`);
  if (error.stderr) console.error(error.stderr);
  // Leave nothing behind: a failing gate must not leak the process groups it
  // started, even if the failure happened outside a bounded teardown.
  killTrackedGroups();
  process.exit(1);
} finally {
  if (tempDockerConfig) {
    await rm(tempDockerConfig, { recursive: true, force: true }).catch(() => undefined);
  }
}
