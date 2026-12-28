#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  PRESERVE_REL_PATHS,
  EmptyVolumeShadowError,
  assertTargetVolumeNotEmptyShadow,
  buildPreserveCheckScript,
  diffPreserveSnapshots,
  fullVolumeName,
  parseKtxInstallLayerStatus,
  parsePreserveSnapshot,
  readLucyVolumeFromCompose,
  readLucyVolumeFromResolvedCompose,
  resolveComposeProjectName
} from "./upgrade-lucy-lib.mjs";
import {
  CONTAINER_PROBE_SCRIPT,
  evaluateInstall,
  normalizeBindSource,
  parseVersionFileText,
  pathsOverlap,
  runInstallVerifyCli,
  validateBuildInfoObject
} from "./lucy-install-verify.mjs";
import { createBuildReceipt } from "../release/lucy-build-receipt.mjs";

const repoRoot = path.resolve(new URL("../..", import.meta.url).pathname);

test("merged Compose resolves overrides and explicit volume names instead of guessing a project prefix", () => {
  assert.deepEqual(readLucyVolumeFromResolvedCompose({
    name: "custom-project",
    services: { lucy: { image: "project-lucy:custom", volumes: [{ type: "volume", source: "state", target: "/data/lucy" }] } },
    volumes: { state: { name: "actual-external-state" } }
  }), { kind: "named", logicalVolumeName: "state", fullVolumeName: "actual-external-state", image: "project-lucy:custom" });
  assert.deepEqual(readLucyVolumeFromResolvedCompose({
    services: { lucy: { image: "project-lucy:custom", volumes: [{ type: "bind", source: "/custom/state", target: "/data/lucy" }] } }
  }), { kind: "bind", source: "/custom/state", image: "project-lucy:custom" });
  assert.throws(() => readLucyVolumeFromResolvedCompose({ services: { lucy: { volumes: [] } } }), /no lucy/);
});

test("readLucyVolumeFromCompose resolves demo named volume", async () => {
  const info = await readLucyVolumeFromCompose("deploy/compose/docker-compose.demo.yml", repoRoot);
  assert.equal(info.kind, "named");
  assert.equal(info.logicalVolumeName, "lucy-demo-data");
  assert.equal(info.mountPath, "/data/lucy");
});

test("readLucyVolumeFromCompose resolves production named volume", async () => {
  const info = await readLucyVolumeFromCompose("docker-compose.yml", repoRoot);
  assert.equal(info.kind, "named");
  assert.equal(info.logicalVolumeName, "lucy-data");
});

test("readLucyVolumeFromCompose resolves customer bind mount", async () => {
  const info = await readLucyVolumeFromCompose("deploy/compose/docker-compose.customer-config.yml", repoRoot);
  assert.equal(info.kind, "bind");
  assert.equal(info.source, "./customer-config");
});

test("fullVolumeName prefixes compose project name", () => {
  assert.equal(fullVolumeName("project-lucy", "lucy-demo-data"), "project-lucy_lucy-demo-data");
});

function restoreComposeProjectName(prev) {
  if (prev === undefined) delete process.env.COMPOSE_PROJECT_NAME;
  else process.env.COMPOSE_PROJECT_NAME = prev;
}

test("resolveComposeProjectName falls back to cwd basename when compose config cannot be read", () => {
  const prev = process.env.COMPOSE_PROJECT_NAME;
  delete process.env.COMPOSE_PROJECT_NAME;
  try {
    assert.equal(resolveComposeProjectName(repoRoot), path.basename(repoRoot));
    assert.equal(
      resolveComposeProjectName(repoRoot, {
        composeFile: "deploy/compose/docker-compose.demo.yml",
        lookupComposeProjectName() {
          throw new Error("docker unavailable");
        }
      }),
      path.basename(repoRoot)
    );
  } finally {
    restoreComposeProjectName(prev);
  }
});

test("resolveComposeProjectName prefers COMPOSE_PROJECT_NAME over compose config", () => {
  const prev = process.env.COMPOSE_PROJECT_NAME;
  process.env.COMPOSE_PROJECT_NAME = "explicit-project";
  let lookupCalls = 0;
  try {
    const name = resolveComposeProjectName(repoRoot, {
      composeFile: "deploy/compose/docker-compose.demo.yml",
      lookupComposeProjectName() {
        lookupCalls += 1;
        return "compose";
      }
    });
    assert.equal(name, "explicit-project");
    assert.equal(lookupCalls, 0);
  } finally {
    restoreComposeProjectName(prev);
  }
});

test("resolveComposeProjectName uses an injected compose config name", () => {
  const prev = process.env.COMPOSE_PROJECT_NAME;
  delete process.env.COMPOSE_PROJECT_NAME;
  try {
    const name = resolveComposeProjectName(repoRoot, {
      composeFile: "deploy/compose/docker-compose.demo.yml",
      lookupComposeProjectName() {
        return "compose";
      }
    });
    assert.equal(name, "compose");
    assert.notEqual(name, path.basename(repoRoot));
    assert.equal(fullVolumeName(name, "lucy-demo-data"), "compose_lucy-demo-data");
  } finally {
    restoreComposeProjectName(prev);
  }
});

test("empty target volume with a live container on another same-logical volume fails", () => {
  assert.throws(
    () => assertTargetVolumeNotEmptyShadow({
      targetVolume: "project-lucy_lucy-demo-data",
      logicalVolumeName: "lucy-demo-data",
      inspect() {
        return {
          targetExists: true,
          targetFileCount: 0,
          otherMounts: [
            {
              volumeName: "compose_lucy-demo-data",
              logicalVolumeName: "lucy-demo-data",
              fileCount: 7,
              containerId: "abc123",
              containerName: "compose-lucy-1"
            }
          ]
        };
      }
    }),
    (err) => {
      assert.ok(err instanceof EmptyVolumeShadowError);
      assert.equal(err.shadow.shadowVolume, "compose_lucy-demo-data");
      assert.match(err.message, /preserve check failed/);
      assert.match(err.message, /project-lucy_lucy-demo-data/);
      assert.match(err.message, /0 files/);
      assert.match(err.message, /compose_lucy-demo-data/);
      assert.doesNotMatch(err.message, /preserve check ok/);
      assert.doesNotMatch(err.message, /preserved=true/);
      return true;
    }
  );

  const quiet = {
    targetVolume: "project-lucy_lucy-demo-data",
    logicalVolumeName: "lucy-demo-data"
  };
  assert.doesNotThrow(() => assertTargetVolumeNotEmptyShadow({
    ...quiet,
    inspect: () => ({
      targetExists: true,
      targetFileCount: 4,
      otherMounts: [{
        volumeName: "compose_lucy-demo-data",
        logicalVolumeName: "lucy-demo-data",
        fileCount: 9
      }]
    })
  }));
  assert.doesNotThrow(() => assertTargetVolumeNotEmptyShadow({
    ...quiet,
    inspect: () => ({
      targetExists: true,
      targetFileCount: 0,
      otherMounts: [{
        volumeName: "compose_lucy-demo-data",
        logicalVolumeName: "lucy-demo-data",
        fileCount: 0
      }]
    })
  }));
  assert.doesNotThrow(() => assertTargetVolumeNotEmptyShadow({
    ...quiet,
    inspect: () => ({
      targetExists: false,
      targetFileCount: 0,
      otherMounts: [{
        volumeName: "compose_lucy-demo-data",
        logicalVolumeName: "lucy-demo-data",
        fileCount: 9
      }]
    })
  }));
  assert.doesNotThrow(() => assertTargetVolumeNotEmptyShadow({
    ...quiet,
    inspect: () => ({
      targetExists: true,
      targetFileCount: 0,
      otherMounts: [{
        volumeName: "project-lucy_lucy-demo-data",
        logicalVolumeName: "lucy-demo-data",
        fileCount: 9
      }]
    })
  }));
});

test("parsePreserveSnapshot reads file and directory markers", () => {
  const snapshot = parsePreserveSnapshot([
    "webui/config/admins.yaml|file|128",
    "webui/config/access.yaml|file|512",
    ".ktx-ui/audit.sqlite|file|4096",
    ".ktx/secrets|dir|2"
  ].join("\n"));
  assert.equal(snapshot.get("webui/config/admins.yaml")?.size, 128);
  assert.equal(snapshot.get(".ktx/secrets")?.kind, "dir");
});

test("diffPreserveSnapshots flags missing and shrunk paths", () => {
  const before = parsePreserveSnapshot([
    "webui/config/admins.yaml|file|128",
    ".ktx-ui/audit.sqlite|file|4096"
  ].join("\n"));
  const after = parsePreserveSnapshot([
    ".ktx-ui/audit.sqlite|file|1024"
  ].join("\n"));
  const { missing, shrunk } = diffPreserveSnapshots(before, after);
  assert.deepEqual(missing, ["webui/config/admins.yaml"]);
  assert.deepEqual(shrunk, [{ rel: ".ktx-ui/audit.sqlite", before: 4096, after: 1024 }]);
});

test("buildPreserveCheckScript covers all preserve rel paths", () => {
  const script = buildPreserveCheckScript(PRESERVE_REL_PATHS);
  for (const rel of PRESERVE_REL_PATHS) {
    assert.match(script, new RegExp(rel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

// L25-05 / SMTP-25: the notification outbox lives in the audit database, so an
// upgrade that drops that file silently drops the queued notifications. The
// preserve list is what the upgrade script actually keeps.
test("the upgrade preserve list keeps the audit database that now carries notification_outbox", () => {
  assert.ok(
    PRESERVE_REL_PATHS.includes(".ktx-ui/audit.sqlite"),
    "the audit database (which now holds notification_outbox) must survive an upgrade"
  );
});

test("P1-87 Q4 preserve list covers security.sqlite and semantic trees", () => {
  for (const rel of [".ktx-ui/security.sqlite", "wiki", "config/semantic-layer", "config/skills"]) {
    assert.ok(PRESERVE_REL_PATHS.includes(rel), `missing preserve path ${rel}`);
  }
});

test("diffPreserveSnapshots flags sqlite table-count regression", () => {
  const before = parsePreserveSnapshot(".ktx-ui/audit.sqlite|sqlite|4096|rows:12");
  const after = parsePreserveSnapshot(".ktx-ui/audit.sqlite|sqlite|4096|rows:10");
  const { shrunk } = diffPreserveSnapshots(before, after);
  assert.equal(shrunk.length, 1);
  assert.equal(shrunk[0].unit, "sqlite_tables");
  assert.equal(shrunk[0].after, 10);
});

test("upgrade-lucy.sh defaults MCP compat on and allows LUCY_MCP_COMPAT=0 escape", () => {
  const src = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  assert.match(src, /export LUCY_MCP_COMPAT=1/);
  assert.match(src, /LUCY_MCP_COMPAT=0 explicit escape/);
});

test("upgrade-lucy.sh avoids bash 4-only syntax (stock macOS bash 3.2 compatible)", () => {
  const src = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  assert.doesNotMatch(src, /^\s*readarray\b/m, "readarray requires bash 4; use a while-read loop");
  assert.doesNotMatch(src, /^\s*mapfile\b/m, "mapfile requires bash 4; use a while-read loop");
  assert.doesNotMatch(src, /\[\s*-\d+\s*\]/, "negative array subscripts require bash 4.3+");
});

test("upgrade-lucy.sh parses under stock macOS bash 3.2 when available", () => {
  let versionOut;
  try {
    versionOut = execFileSync("/bin/bash", ["-c", "echo $BASH_VERSION"], { encoding: "utf8" }).trim();
  } catch {
    return; // /bin/bash absent (non-macOS host): static assertions above still apply
  }
  const match = versionOut.match(/^(\d+)\.(\d+)/);
  if (!match || Number(match[1]) >= 4) return; // only gate when host ships bash 3.x
  execFileSync("/bin/bash", ["-n", path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh")]);
});

test("ensure-bootstrap-token.sh generates a 0600 secret once and prints only the path", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-bootstrap-token-"));
  const target = path.join(dir, "secrets", "webui-bootstrap-token");
  const script = path.join(repoRoot, "scripts/upgrade/ensure-bootstrap-token.sh");
  try {
    const first = execFileSync("bash", [script, target], { encoding: "utf8" });
    const secret = readFileSync(target, "utf8").trim();
    assert.match(secret, /^[a-f0-9]{64}$/);
    assert.equal(statSync(target).mode & 0o777, 0o600);
    assert.ok(first.includes(target));
    assert.ok(!first.includes(secret));

    const second = execFileSync("bash", [script, target], { encoding: "utf8" });
    assert.equal(readFileSync(target, "utf8").trim(), secret);
    assert.ok(!second.includes(secret));

    // An empty file is treated as missing.
    writeFileSync(target, "");
    execFileSync("bash", [script, target], { encoding: "utf8" });
    assert.match(readFileSync(target, "utf8").trim(), /^[a-f0-9]{64}$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("demo compose files mount the bootstrap secret as a file secret", () => {
  const tokenFile = String.raw`file: (?:\.\/secrets\/webui-bootstrap-token|\$\{[A-Z0-9_]+:-\.\/secrets\}\/webui-bootstrap-token)`;
  for (const name of ["demo", "postgres-demo", "executive-poc", "customer-config"]) {
    const text = readFileSync(path.join(repoRoot, `deploy/compose/docker-compose.${name}.yml`), "utf8");
    assert.match(text, /LUCY_WEBUI_BOOTSTRAP_TOKEN_FILE: \/run\/secrets\/webui_bootstrap_token/, name);
    assert.match(text, new RegExp(tokenFile), name);
    assert.match(text, /webui-bootstrap-token/, name);
  }
});

test("demo compose must not cache_from bare project-lucy:demo (registry hang)", () => {
  const text = readFileSync(path.join(repoRoot, "deploy/compose/docker-compose.demo.yml"), "utf8");
  assert.doesNotMatch(
    text,
    /cache_from:\s*\n\s*-\s*project-lucy:demo/,
    "cache_from: project-lucy:demo triggers DaoCloud/registry HEAD 403/hang; rely on BuildKit local cache"
  );
});

test("upgrade-lucy.sh clears default compose only once so later -f append", () => {
  const text = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  assert.ok(text.includes("DEFAULT_COMPOSE_REPLACED=0"));
  assert.ok(text.includes('"${DEFAULT_COMPOSE_REPLACED}" -eq 0'));
  assert.ok(text.includes('DOCKER_HOST="unix://${_lucy_user_sock}"'));
});

test("parseKtxInstallLayerStatus detects CACHED and MISS", () => {
  assert.equal(
    parseKtxInstallLayerStatus(`
#12 [ 5/17] RUN sh /tmp/docker-build-mirrors.sh npm install -g "@kaelio/ktx@0.16.0"
#12 CACHED
#13 [ 6/17] COPY scripts/runtime/patch-ktx-mysql-starrocks-compat.js /tmp/patch-ktx-mysql-starrocks-compat.js
`),
    "CACHED"
  );
  assert.equal(
    parseKtxInstallLayerStatus(`
#13 [ 5/17] RUN sh /tmp/docker-build-mirrors.sh npm install -g "@kaelio/ktx@0.16.0"
#13 0.095 docker-build-mirrors: npm https://mirrors.cloud.tencent.com/npm/
#13 DONE 12.0s
`),
    "MISS"
  );
  assert.equal(parseKtxInstallLayerStatus("no ktx layer here"), "UNKNOWN");
});

test("KTX cache classification survives interleaved supervisor progress", () => {
  const log = [
    '#17 [stage-1 6/18] RUN sh /tmp/docker-build-mirrors.sh npm install -g "@kaelio/ktx@0.16.0"',
    '#12 [supervisor 2/5] RUN download-go',
    ...Array.from({ length: 40 }, (_, i) => `#12 ${i}.0 downloading`),
    '#12 DONE 40.0s',
    '#17 CACHED'
  ].join('\n');
  assert.equal(parseKtxInstallLayerStatus(log), "CACHED");
});

test("upgrade-lucy.sh applies demo mirror defaults and reports ktx layer", () => {
  const text = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  assert.match(text, /apply_demo_build_defaults/);
  assert.match(text, /mirrors\.cloud\.tencent\.com\/npm/);
  assert.match(text, /LUCY_DEMO_BUILD_MIRRORS/);
  assert.match(text, /ktx install layer/);
  assert.match(text, /BUILDKIT_PROGRESS=plain/);
});

test("upgrade-lucy.sh documents --scale after preserve check", () => {
  const text = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  assert.match(text, /--scale\)/);
  assert.match(text, /maybe_ensure_scale_baseline/);
  assert.match(text, /ensure-scale-baseline\.mjs/);
  const preserveIdx = text.indexOf("verify-snapshot");
  const scaleIdx = text.indexOf("maybe_ensure_scale_baseline");
  assert.ok(preserveIdx > 0 && scaleIdx > preserveIdx, "preserve check must run before scale seed");
});

test("P1-78 PRE runs before image mutation and POST uses the same volume after preserve verification", () => {
  const script = path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh");
  const source = readFileSync(script, "utf8");
  assert.ok(source.indexOf("  run_mcp_perf_phase pre") < source.indexOf("\nbuild_and_up\n"));
  assert.ok(source.indexOf("  run_mcp_perf_phase post") > source.indexOf(' verify-snapshot '));
  assert.match(source, /--instance-id "\$\{instance\}" --candidate-fingerprint "\$\{image\}"/);
  assert.throws(() => execFileSync("bash", [script, "--fresh", "--mcp-perf"], { stdio: "pipe" }),
    (error) => error.status === 2 && String(error.stderr).includes("requires a healthy preserved instance"));
});

test("P1-78 resolves the Compose name for the ops oracle on both sides of a non-default port upgrade", () => {
  const source = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  const phase = source.match(/^run_mcp_perf_phase\(\) \{[\s\S]*?^\}/m)?.[0];
  assert.ok(phase);
  // Exercise only the phase function with local stand-ins for Compose, Docker and the runners.
  const probe = [
    "set -eu",
    "COMPOSE=(compose_stub); SERVICE=lucy; VOLUME_FULL=fixture; ROOT=/stub; MCP_PERF_EVIDENCE=/evidence",
    "compose_stub() { case $1 in ps) echo \"$3-$phase-id\" ;; port) echo '127.0.0.1:61543' ;; *) return 1 ;; esac; }",
    "docker() { case $1:$3 in inspect:{{.Name}}) echo /custom-lucy-1 ;; inspect:{{.Image}}) echo \"image-$phase\" ;; volume:*) echo fixture@created ;; *) return 1 ;; esac; }",
    'node() { echo "$phase $1 $UAT_LUCY_CONTAINER $UAT_DEMO_DB_CONTAINER ${LUCY_MCP_URL:-none}"; }',
    phase,
    "run_mcp_perf_phase pre",
    "run_mcp_perf_phase post"
  ].join("\n");
  const lines = execFileSync("bash", ["-c", probe], {
    encoding: "utf8", env: { UAT_LUCY_CONTAINER: "stale-lucy-1", UAT_DEMO_DB_CONTAINER: "stale-db" }
  }).split("\n").filter((line) => line.includes("/stub/"));
  assert.deepEqual(lines, ["pre", "post"].flatMap((name) => [
    `${name} /stub/scripts/uat/check-uat-scale-baseline.mjs lucy-${name}-id demo-db-${name}-id none`,
    `${name} /stub/scripts/e2e/run-mcp-inquiry-performance-formal.mjs custom-lucy-1 demo-db-${name}-id http://127.0.0.1:61543/mcp`
  ]));
  assert.throws(() => execFileSync("bash", ["-c", probe.replace("/custom-lucy-1", "/other-db-1")], { stdio: "pipe" }),
    (error) => error.status === 2 && String(error.stderr).includes("Compose Lucy service name"));
});

const INSTALL_SHA = "a".repeat(40);
const INSTALL_OTHER_SHA = "b".repeat(40);
const INSTALL_IMAGE_ID = `sha256:${"c".repeat(64)}`;

function installFixture(opts = {}) {
  const productVersion = opts.productVersion ?? "0.45.0";
  const releaseChannel = opts.releaseChannel ?? "preview";
  const gitSha = opts.gitSha ?? INSTALL_SHA;
  const gitDirty = opts.gitDirty ?? false;
  const revision = gitDirty ? `${gitSha}-dirty` : gitSha;
  const displayVersion = releaseChannel === "preview" ? `${productVersion} Preview` : productVersion;
  const imageId = opts.imageId ?? INSTALL_IMAGE_ID;
  const source = { productVersion, releaseChannel, gitSha, gitDirty };
  const receipt = opts.receipt === undefined
    ? createBuildReceipt({
      entry: "test",
      identityFormat: "schema1",
      source,
      platform: "linux/amd64",
      imageId,
      recordedAt: "2026-12-27T00:00:00.000Z"
    })
    : opts.receipt;
  const rootDir = (mode) => ({ exists: true, type: "dir", uid: 0, gid: 0, mode, symlink: false });
  const dirEntry = rootDir(0o555);
  const fileEntry = (content, mode = 0o444, extra = {}) => ({
    exists: true, type: "file", uid: 0, gid: 0, mode, symlink: false, content, ...extra
  });
  const info = { schemaVersion: 1, productVersion, releaseChannel, gitSha, gitDirty };
  const responseData = {
    productVersion,
    lucyVersion: productVersion,
    gitSha,
    gitDirty,
    bundledKtxVersion: "0.16.0",
    releaseChannel,
    candidateVersion: null,
    displayVersion
  };
  const observed = {
    image: { id: imageId, platform: "linux/amd64", schemaLabel: "1", user: "10001:10001" },
    container: {
      id: "cid-1",
      imageId,
      running: true,
      health: "healthy",
      user: "10001:10001",
      env: [],
      mounts: [{ type: "volume", name: "proj_lucy-demo-data", source: "", destination: "/data/lucy" }]
    },
    probe: {
      ancestors: {
        "/usr": rootDir(0o755),
        "/usr/share": rootDir(0o755),
        "/usr/share/lucy": rootDir(0o555),
        "/usr/share/lucy/build": dirEntry
      },
      identityDir: dirEntry,
      files: {
        VERSION: fileEntry(`${productVersion}\n`),
        BUILD_REVISION: fileEntry(`${revision}\n`),
        "BUILD_INFO.json": fileEntry(`${JSON.stringify(info, null, 2)}\n`)
      },
      compat: {
        VERSION: fileEntry(`${productVersion}\n`, 0o644, { uid: 10001, gid: 10001 }),
        BUILD_REVISION: fileEntry(`${revision}\n`, 0o644, { uid: 10001, gid: 10001 })
      }
    },
    version: { status: 200, body: { ok: true, data: JSON.parse(JSON.stringify(responseData)) } },
    health: { status: 200, body: { ok: true, data: JSON.parse(JSON.stringify(responseData)) } }
  };
  const expected = {
    format: "schema1",
    productVersion,
    releaseChannel,
    gitSha,
    gitDirty,
    dataMount: { type: "volume", name: "proj_lucy-demo-data" }
  };
  return { expected, receipt, observed };
}

function cloneFixture(fixture) {
  return JSON.parse(JSON.stringify(fixture));
}

function hasCode(result, code) {
  return result.errors.some((error) => error.code === code);
}

function assertInstallError(fixture, code) {
  const result = evaluateInstall(fixture);
  assert.equal(result.ok, false, `expected ${code}`);
  assert.ok(hasCode(result, code), `missing ${code}; got ${result.errors.map((error) => error.code).join(", ")}`);
  return result;
}

test("install verify accepts a consistent preview schema1 installation and unknown channel", () => {
  const preview = evaluateInstall(installFixture());
  assert.equal(preview.ok, true, JSON.stringify(preview.errors));
  assert.equal(preview.format, "schema1");
  assert.equal(preview.summary.imageId, INSTALL_IMAGE_ID);
  assert.equal(preview.summary.containerId, "cid-1");

  const unknown = evaluateInstall(installFixture({ releaseChannel: "unknown" }));
  assert.equal(unknown.ok, true, JSON.stringify(unknown.errors));

  const dirty = evaluateInstall(installFixture({ gitDirty: true }));
  assert.equal(dirty.ok, true, JSON.stringify(dirty.errors));
});

test("install verify rejects missing or damaged identity files, copies and labels", () => {
  for (const [mutate, code] of [
    [(f) => { delete f.observed.image.schemaLabel; }, "image_schema_label_invalid"],
    [(f) => { f.observed.probe.identityDir = { exists: false }; }, "identity_dir_missing"],
    [(f) => { delete f.observed.probe.files.VERSION; }, "identity_file_missing"],
    [(f) => { f.observed.probe.files.VERSION.content = "v0.45.0\n"; }, "identity_version_invalid"],
    [(f) => { f.observed.probe.files.VERSION.content = "0.44.2\n"; }, "identity_version_mismatch"],
    [(f) => { f.observed.probe.files.BUILD_REVISION.content = "not-a-sha\n"; }, "identity_revision_invalid"],
    [(f) => { f.observed.probe.files.BUILD_REVISION.content = `${INSTALL_OTHER_SHA}\n`; }, "identity_revision_mismatch"],
    [(f) => { f.observed.probe.files["BUILD_INFO.json"].content = "{not-json"; }, "identity_info_invalid"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.schemaVersion = 2;
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_info_invalid"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.extra = true;
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_info_invalid"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.releaseChannel = "stable";
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_info_invalid"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.gitDirty = "false";
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_info_invalid"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.productVersion = "0.46.0";
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_fields_conflict"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.gitSha = INSTALL_OTHER_SHA;
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_fields_conflict"],
    [(f) => {
      const info = JSON.parse(f.observed.probe.files["BUILD_INFO.json"].content);
      info.releaseChannel = "unknown";
      f.observed.probe.files["BUILD_INFO.json"].content = JSON.stringify(info);
    }, "identity_channel_mismatch"],
    [(f) => { f.observed.probe.compat.VERSION = { exists: false }; }, "compat_version_missing"],
    [(f) => { f.observed.probe.compat.VERSION.content = "0.44.2\n"; }, "compat_version_mismatch"],
    [(f) => { f.observed.probe.compat.BUILD_REVISION = { exists: false }; }, "compat_revision_missing"],
    [(f) => { f.observed.probe.compat.BUILD_REVISION.content = `${INSTALL_OTHER_SHA}\n`; }, "compat_revision_mismatch"]
  ]) {
    const fixture = cloneFixture(installFixture());
    mutate(fixture);
    assertInstallError(fixture, code);
  }
});

test("install verify enforces root ownership and UID 10001 write protection", () => {
  for (const [mutate, code] of [
    [(f) => { f.observed.probe.identityDir.symlink = true; }, "identity_dir_not_regular"],
    [(f) => { f.observed.probe.identityDir.uid = 10001; }, "identity_dir_ownership_invalid"],
    [(f) => { f.observed.probe.identityDir.mode = 0o777; }, "identity_dir_writable"],
    [(f) => { f.observed.probe.ancestors["/usr/share/lucy"].mode = 0o777; }, "identity_ancestor_writable"],
    [(f) => { f.observed.probe.ancestors["/usr/share/lucy"].symlink = true; }, "identity_ancestor_invalid"],
    [(f) => { f.observed.probe.ancestors["/usr/share"].uid = 10001; }, "identity_ancestor_ownership_invalid"],
    [(f) => { f.observed.probe.files.VERSION.uid = 10001; }, "identity_file_ownership_invalid"],
    [(f) => { f.observed.probe.files.VERSION.mode = 0o666; }, "identity_file_writable"],
    [(f) => { f.observed.probe.files.VERSION.mode = 0o400; }, "identity_file_unreadable"],
    [(f) => { f.observed.probe.files.VERSION.symlink = true; }, "identity_file_not_regular"]
  ]) {
    const fixture = cloneFixture(installFixture());
    mutate(fixture);
    assertInstallError(fixture, code);
  }
});

test("install verify detects shadow mounts, wrong data mounts and local tag/container drift", () => {
  for (const [mutate, code] of [
    [(f) => { f.observed.container.mounts.push({ type: "bind", source: "/tmp/x", destination: "/usr/share/lucy/build" }); }, "identity_shadowed"],
    [(f) => { f.observed.container.mounts.push({ type: "bind", source: "/tmp/x", destination: "/usr/share/lucy" }); }, "identity_shadowed"],
    [(f) => { f.observed.container.mounts.push({ type: "bind", source: "/tmp/x", destination: "/app" }); }, "identity_shadowed"],
    [(f) => { f.observed.container.mounts[0].name = "other_lucy-demo-data"; }, "data_mount_mismatch"],
    [(f) => { f.observed.container.mounts = []; }, "data_mount_mismatch"],
    [(f) => { f.observed.image.id = `sha256:${"d".repeat(64)}`; }, "local_tag_drift"],
    [(f) => { f.observed.container.imageId = `sha256:${"e".repeat(64)}`; }, "container_image_mismatch"],
    [(f) => { f.observed.container.running = false; }, "container_not_running"],
    [(f) => { f.observed.container.health = null; }, "health_unverified"],
    [(f) => { f.observed.container.health = "starting"; }, "container_unhealthy"],
    [(f) => { f.observed.image.platform = "linux/arm64"; }, "image_platform_mismatch"],
    [(f) => { f.observed.container.user = "0:0"; }, "container_user_invalid"],
    [(f) => { f.observed.image.schemaLabel = "2"; }, "image_schema_label_invalid"]
  ]) {
    const fixture = cloneFixture(installFixture());
    mutate(fixture);
    assertInstallError(fixture, code);
  }
  assert.equal(pathsOverlap("/usr/share/lucy/build", "/usr/share/lucy/build/VERSION"), true);
  assert.equal(pathsOverlap("/app", "/app/VERSION"), true);
  assert.equal(pathsOverlap("/data/lucy", "/usr/share/lucy/build"), false);
  assert.equal(normalizeBindSource("/host_mnt/tmp/state"), process.platform === "darwin" ? "/tmp/state" : "/host_mnt/tmp/state");
  assert.equal(parseVersionFileText("0.45.0\n"), "0.45.0");
  assert.equal(parseVersionFileText("0.45.0"), "0.45.0");
  assert.equal(parseVersionFileText("0.45.0\n\n"), null);
  assert.equal(parseVersionFileText("v0.45.0\n"), null);
  assert.equal(validateBuildInfoObject({ schemaVersion: 1, productVersion: "0.45.0", releaseChannel: "preview", gitSha: INSTALL_SHA, gitDirty: false }).ok, true);
});

test("install verify compares receipt, dual interfaces and warns on ignored env conflicts", () => {
  const missing = cloneFixture(installFixture());
  missing.receipt = null;
  assertInstallError(missing, "receipt_missing");

  const mismatch = cloneFixture(installFixture());
  mismatch.receipt = createBuildReceipt({
    entry: "test",
    identityFormat: "schema1",
    source: { productVersion: "0.45.0", releaseChannel: "unknown", gitSha: INSTALL_SHA, gitDirty: false },
    platform: "linux/amd64",
    imageId: INSTALL_IMAGE_ID,
    recordedAt: "2026-12-27T00:00:00.000Z"
  });
  assertInstallError(mismatch, "receipt_source_mismatch");

  const legacyReceipt = cloneFixture(installFixture());
  legacyReceipt.receipt = createBuildReceipt({
    entry: "test",
    identityFormat: "legacy",
    source: { productVersion: "0.45.0", releaseChannel: "preview", gitSha: INSTALL_SHA, gitDirty: false },
    platform: "linux/amd64",
    imageId: INSTALL_IMAGE_ID,
    recordedAt: "2026-12-27T00:00:00.000Z"
  });
  assertInstallError(legacyReceipt, "receipt_format_mismatch");

  for (const [mutate, code] of [
    [(f) => { f.observed.health.body.data.gitSha = INSTALL_OTHER_SHA; }, "dual_interface_mismatch"],
    [(f) => { f.observed.version.body.data.productVersion = "0.44.2"; f.observed.version.body.data.lucyVersion = "0.44.2"; }, "version_api_product_version_mismatch"],
    [(f) => { f.observed.version.body.data.lucyVersion = "0.44.2"; }, "version_api_product_version_invalid"],
    [(f) => { f.observed.version.body.data.productVersion = "v0.45.0"; f.observed.version.body.data.lucyVersion = "v0.45.0"; }, "version_api_product_version_invalid"],
    [(f) => { f.observed.version.body.data.releaseChannel = "unknown"; }, "version_api_channel_mismatch"],
    [(f) => { f.observed.version.body.data.candidateVersion = "0.45.0-rc.1"; }, "version_api_candidate_invalid"],
    [(f) => { f.observed.version.body.data.displayVersion = "0.45.0"; }, "version_api_display_mismatch"],
    [(f) => { f.observed.version.body.data.gitDirty = true; }, "version_api_revision_mismatch"],
    [(f) => { f.observed.version.body.data.gitSha = "unknown"; }, "version_api_revision_invalid"],
    [(f) => { delete f.observed.version.body.data.bundledKtxVersion; }, "version_api_ktx_invalid"],
    [(f) => { f.observed.version.status = 500; }, "version_api_invalid"],
    [(f) => { f.observed.health.status = 0; }, "health_api_invalid"],
    [(f) => { delete f.observed.version.body.data.releaseChannel; }, "dual_interface_mismatch"]
  ]) {
    const fixture = cloneFixture(installFixture());
    mutate(fixture);
    assertInstallError(fixture, code);
  }

  const envConflict = cloneFixture(installFixture());
  envConflict.observed.container.env = [
    "LUCY_VERSION=0.1.0",
    "LUCY_GIT_SHA=forged",
    "LUCY_GIT_DIRTY=1",
    "LUCY_RELEASE_CHANNEL=unknown"
  ];
  const warned = evaluateInstall(envConflict);
  assert.equal(warned.ok, true, JSON.stringify(warned.errors));
  assert.ok(warned.warnings.some((warning) => warning.code === "env_conflict_ignored"));
});

test("install verify keeps legacy old-format images usable but rejects new-format damage", () => {
  const legacy = {
    expected: {
      format: "legacy",
      productVersion: "0.44.2",
      releaseChannel: "unknown",
      gitSha: "unknown",
      gitDirty: false,
      dataMount: { type: "volume", name: "proj_lucy-demo-data" }
    },
    receipt: null,
    observed: {
      image: { id: INSTALL_IMAGE_ID, platform: "linux/amd64", schemaLabel: null, user: "10001:10001" },
      container: {
        id: "cid-old",
        imageId: INSTALL_IMAGE_ID,
        running: true,
        health: "healthy",
        user: "10001:10001",
        env: [],
        mounts: [{ type: "volume", name: "proj_lucy-demo-data", source: "", destination: "/data/lucy" }]
      },
      probe: {
        ancestors: {},
        identityDir: { exists: false },
        files: {},
        compat: {
          VERSION: { exists: true, type: "file", mode: 0o644, content: "0.44.2\n" },
          BUILD_REVISION: { exists: true, type: "file", mode: 0o644, content: "unknown\n" }
        }
      },
      version: { status: 200, body: { ok: true, data: { productVersion: "0.44.2", lucyVersion: "0.44.2", gitSha: "unknown", gitDirty: false, bundledKtxVersion: "0.16.0" } } },
      health: { status: 200, body: { ok: true, data: { productVersion: "0.44.2", lucyVersion: "0.44.2", gitSha: "unknown", gitDirty: false, bundledKtxVersion: "0.16.0" } } }
    }
  };
  const ok = evaluateInstall(legacy);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.format, "legacy");

  const withDir = cloneFixture(legacy);
  withDir.observed.probe.identityDir = { exists: true, type: "dir" };
  assertInstallError(withDir, "legacy_identity_dir_present");

  const withLabel = cloneFixture(legacy);
  withLabel.observed.image.schemaLabel = "1";
  assertInstallError(withLabel, "legacy_image_has_schema_label");

  const badVersion = cloneFixture(legacy);
  badVersion.observed.probe.compat.VERSION.content = "0.45.0\n";
  assertInstallError(badVersion, "legacy_version_mismatch");

  const badRevision = cloneFixture(legacy);
  badRevision.observed.probe.compat.BUILD_REVISION.content = "bad\n";
  assertInstallError(badRevision, "legacy_revision_invalid");

  const previewClaim = cloneFixture(legacy);
  previewClaim.observed.health.body.data.releaseChannel = "preview";
  assertInstallError(previewClaim, "health_api_channel_mismatch");

  // A damaged new-format image is never accepted as a legacy artifact.
  const damagedNew = cloneFixture(installFixture());
  damagedNew.receipt = null;
  damagedNew.expected = {
    ...damagedNew.expected,
    format: "legacy",
    releaseChannel: "unknown",
    gitSha: "unknown"
  };
  damagedNew.observed.health.body.data = { productVersion: "0.44.2", lucyVersion: "0.44.2", gitSha: "unknown", gitDirty: false, bundledKtxVersion: "0.16.0" };
  damagedNew.observed.version.body.data = damagedNew.observed.health.body.data;
  damagedNew.observed.image.schemaLabel = "1";
  assertInstallError(damagedNew, "legacy_image_has_schema_label");
});

test("install verify CLI wires receipt, docker evidence and interface fetches", async () => {
  const fixture = installFixture();
  const dir = mkdtempSync(path.join(tmpdir(), "lucy-install-cli-"));
  const receiptPath = path.join(dir, "receipt.json");
  const outPath = path.join(dir, "verify.json");
  writeFileSync(receiptPath, `${JSON.stringify(fixture.receipt, null, 2)}\n`);
  const docker = (args) => {
    if (args[0] === "image" && args[1] === "inspect") {
      return JSON.stringify([{
        Id: INSTALL_IMAGE_ID,
        Os: "linux",
        Architecture: "amd64",
        Config: { Labels: { "io.lucy.build.schema": "1" }, User: "10001:10001" }
      }]);
    }
    if (args[0] === "inspect") {
      return JSON.stringify([{
        Id: "cid-1",
        Image: INSTALL_IMAGE_ID,
        State: { Running: true, Health: { Status: "healthy" } },
        Mounts: [{ Type: "volume", Name: "proj_lucy-demo-data", Destination: "/data/lucy" }],
        Config: { User: "10001:10001", Env: [] }
      }]);
    }
    if (args[0] === "exec") {
      assert.ok(args.includes(CONTAINER_PROBE_SCRIPT));
      return JSON.stringify(fixture.observed.probe);
    }
    throw new Error(`unexpected docker call ${args.join(" ")}`);
  };
  const fetchImpl = async (url) => ({
    status: 200,
    text: async () => JSON.stringify(url.endsWith("/api/version") ? fixture.observed.version.body : fixture.observed.health.body)
  });
  try {
    const result = await runInstallVerifyCli([
      "--image-ref", "project-lucy:test",
      "--container", "cid-1",
      "--data-volume", "proj_lucy-demo-data",
      "--webui-url", "http://127.0.0.1:55176",
      "--receipt", receiptPath,
      "--out", outPath
    ], { docker, fetchImpl });
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.equal(JSON.parse(readFileSync(outPath, "utf8")).ok, true);

    const noReceipt = await runInstallVerifyCli([
      "--image-ref", "project-lucy:test",
      "--container", "cid-1",
      "--data-volume", "proj_lucy-demo-data",
      "--webui-url", "http://127.0.0.1:55176",
      "--expected-format", "schema1",
      "--product-version", "0.45.0",
      "--release-channel", "preview",
      "--git-sha", INSTALL_SHA,
      "--git-dirty", "0"
    ], { docker, fetchImpl });
    assert.equal(noReceipt.ok, false);
    assert.ok(hasCode(noReceipt, "receipt_missing"));

    await assert.rejects(() => runInstallVerifyCli([
      "--image-ref", "project-lucy:test",
      "--container", "cid-1",
      "--data-volume", "x",
      "--data-bind", "/tmp/x",
      "--webui-url", "http://127.0.0.1:1"
    ], { docker, fetchImpl }), /exactly one of --data-volume or --data-bind/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("build and install entries pass schema1 identity inputs and reject raw drift", () => {
  const repoVersion = readFileSync(path.join(repoRoot, "VERSION"), "utf8").trim();
  const escapedVersion = repoVersion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const dockerfile = readFileSync(path.join(repoRoot, "Dockerfile"), "utf8");
  assert.match(dockerfile, /^ARG LUCY_RELEASE_CHANNEL=preview$/m);
  assert.match(dockerfile, /^LABEL io\.lucy\.build\.schema=1$/m);
  assert.match(dockerfile, /--verify-build-inputs/);
  assert.match(dockerfile, /--write-build-identity/);
  assert.ok(dockerfile.indexOf("node scripts/release/lucy-build-revision.mjs") < dockerfile.indexOf("LUCY_VERSION=\"${LUCY_VERSION}\" VITE_LUCY_VERSION=\"${LUCY_VERSION}\" npm run build"));
  assert.ok(dockerfile.indexOf("chown -R lucy:lucy /app /data/lucy /home/lucy") < dockerfile.indexOf("--write-build-identity"));
  assert.match(dockerfile, /stat -c '%u:%g:%a' \/usr\/share\/lucy\/build\)" = "0:0:555"/);
  assert.doesNotMatch(dockerfile, /^ENV\b[^\n]*LUCY_RELEASE_CHANNEL/m);

  const upgrade = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  assert.match(upgrade, /export LUCY_RELEASE_CHANNEL="preview"/);
  assert.match(upgrade, /--print-build-source --repo-root/);
  assert.match(upgrade, /--exit-code-from lucy-data-init lucy-data-init/);
  assert.ok(upgrade.includes('"$init_result" != "$EXPECTED_IMAGE 0"'));
  assert.ok(upgrade.indexOf("run_step init-identity") < upgrade.indexOf("run_step recreate"));
  assert.match(upgrade, /verify_source_unchanged_after_build/);
  assert.match(upgrade, /lucy-build-receipt\.mjs/);
  assert.match(upgrade, /lucy-install-verify\.mjs/);
  assert.match(upgrade, /raw value 0 or 1/);
  assert.doesNotMatch(upgrade, /git -C "\$\{ROOT\}" status --porcelain 2>\/dev\/null \|\| true/);
  assert.doesNotMatch(upgrade, /git -C "\$\{ROOT\}" rev-parse HEAD 2>\/dev\/null \|\| true/);

  const split = readFileSync(path.join(repoRoot, "scripts/demo/upgrade-demo-split.sh"), "utf8");
  assert.match(split, /LUCY_IMAGE="\$\{LUCY_IMAGE:-project-lucy:\$\{COMPOSE_PROJECT_NAME\}\}"/);
  assert.match(split, /--build-arg "LUCY_VERSION=\$\{LUCY_VERSION\}"/);
  assert.match(split, /--build-arg "LUCY_RELEASE_CHANNEL=\$\{LUCY_RELEASE_CHANNEL\}"/);
  assert.match(split, /assert_source_unchanged/);
  assert.match(split, /lucy-build-receipt\.mjs/);
  assert.doesNotMatch(split, /git status --porcelain 2>\/dev\/null \|\| true/);

  const p0 = readFileSync(path.join(repoRoot, "scripts/gates/p0-smoke.mjs"), "utf8");
  assert.match(p0, /resolveOrdinaryBuildSource/);
  assert.match(p0, /assertBuildSourceUnchanged/);
  assert.match(p0, /LUCY_RELEASE_CHANNEL: "preview"/);
  assert.match(p0, /verifyImageBuildIdentity/);
  assert.match(p0, /p0-smoke-build-receipt\.json/);

  const h3 = readFileSync(path.join(repoRoot, "scripts/gates/k8s-kind-h3-gate.sh"), "utf8");
  assert.match(h3, /capture_tree_source/);
  assert.match(h3, /cannot collect VERSION\/git state/);
  assert.match(h3, /--build-arg "LUCY_VERSION=\$\{N_VERSION\}"/);
  assert.match(h3, /--build-arg "LUCY_RELEASE_CHANNEL=preview"/);
  assert.match(h3, /--build-arg "LUCY_VERSION=\$\{N1_VERSION\}"/);
  assert.match(h3, /source changed during build/);
  assert.doesNotMatch(h3, /N_DIRTY=0\n  \[\[ -n "\$\(git -C "\$\{ROOT\}" status --porcelain 2>\/dev\/null \|\| true\)" \]\]/);

  const demoCompose = readFileSync(path.join(repoRoot, "deploy/compose/docker-compose.demo.yml"), "utf8");
  assert.match(demoCompose, /LUCY_RELEASE_CHANNEL: "preview"/);
  assert.match(demoCompose, new RegExp(`LUCY_VERSION: "\\$\\{LUCY_VERSION:-${escapedVersion}\\}"`));
  assert.equal((demoCompose.match(/image: "\$\{LUCY_IMAGE:-project-lucy:demo\}"/g) ?? []).length, 2);

  const rootCompose = readFileSync(path.join(repoRoot, "docker-compose.yml"), "utf8");
  assert.match(rootCompose, /LUCY_RELEASE_CHANNEL: "preview"/);
  assert.match(rootCompose, /image: "\$\{LUCY_IMAGE:-project-lucy:local\}"/);
});
