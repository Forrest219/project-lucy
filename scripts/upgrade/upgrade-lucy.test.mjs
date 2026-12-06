#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  readLucyRuntimeEnvPairs,
  readLucyVolumeFromCompose,
  readLucyVolumeFromResolvedCompose,
  resolveComposeProjectName
} from "./upgrade-lucy-lib.mjs";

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

test("REQ-0171 Wave 4a preserve list covers the WAL access authority", () => {
  assert.ok(PRESERVE_REL_PATHS.includes(".lucy-access/access.sqlite"));
});

test("REQ-0171 Wave 4a volume-info reports only the runtime keys, as shell-safe words", () => {
  const doc = (environment) => ({ services: { lucy: { environment } } });
  assert.equal(readLucyRuntimeEnvPairs(doc({
    LUCY_RUNTIME_MODE: " split-wal ", LUCY_WEBUI_TEST_PROFILE: "1", LUCY_PROXY_PORT: "7879", KTX_INTERNAL_TOKEN: "secret"
  })), "LUCY_RUNTIME_MODE=split-wal LUCY_WEBUI_TEST_PROFILE=1");
  assert.equal(readLucyRuntimeEnvPairs(doc({ LUCY_SPLIT_READONLY_TEST: 1, LUCY_SPLIT_WAL_WRITE_TEST: null })), "LUCY_SPLIT_READONLY_TEST=1");
  assert.equal(readLucyRuntimeEnvPairs(doc({ LUCY_RUNTIME_MODE: "split;rm -rf /" })), "LUCY_RUNTIME_MODE=invalid");
  assert.equal(readLucyRuntimeEnvPairs(doc({ LUCY_RUNTIME_MODE: "$(id)" })), "LUCY_RUNTIME_MODE=invalid");
  assert.equal(readLucyRuntimeEnvPairs({}), "");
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
