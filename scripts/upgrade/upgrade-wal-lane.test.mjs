#!/usr/bin/env node
// REQ-0171 Wave 4a (SC-07): the preserved-volume WAL lane of upgrade-lucy.sh.
// Sources the real lane under /bin/bash (stock macOS bash 3.2 where present)
// against a recording fake `docker`; no Docker daemon, no network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const repoRoot = path.resolve(new URL("../..", import.meta.url).pathname);
const BASH = existsSync("/bin/bash") ? "/bin/bash" : "bash";
const fakeDir = mkdtempSync(path.join(tmpdir(), "lucy-wal-lane-"));
after(() => rmSync(fakeDir, { recursive: true, force: true }));

writeFileSync(path.join(fakeDir, "docker"), [
  "#!/bin/bash",
  "echo \"docker $*\" >> \"$FAKE_LOG\"",
  "all=\"$*\"",
  "running='{\"status\":\"completed\"}'",
  "exported='{\"status\":\"published\",\"bundleDir\":\"/data/lucy/.lucy-rollback/rollback-1-abc\"}'",
  "verified='{\"status\":\"verified\",\"manifest\":{\"counts\":{\"revokedTokens\":3}}}'",
  "[ -z \"${FAKE_RUNNING_JSON-}\" ] || running=\"$FAKE_RUNNING_JSON\"",
  "[ -z \"${FAKE_EXPORT_JSON-}\" ] || exported=\"$FAKE_EXPORT_JSON\"",
  "[ -z \"${FAKE_VERIFY_JSON-}\" ] || verified=\"$FAKE_VERIFY_JSON\"",
  "case \"$1\" in",
  "  compose) echo \"${FAKE_OLD_CONTAINER-old-cid}\" ;;",
  "  stop) echo \"$2\" ;;",
  "  start) echo \"$2\"; exit \"${FAKE_START_EXIT:-0}\" ;;",
  "  exec)",
  "    case \"$all\" in",
  "      *\"wal-rollback-cli.ts export\"*)",
  "        n=0; [ ! -f \"$FAKE_LOG.export\" ] || n=$(cat \"$FAKE_LOG.export\"); echo $((n + 1)) > \"$FAKE_LOG.export\"",
  "        if [ \"$n\" -lt \"${FAKE_EXPORT_UNSETTLED_FIRST:-0}\" ]; then printf '%s\\n' '{\"status\":\"blocked\",\"reason\":\"unsettled_operations\"}'; exit 1; fi",
  "        printf '%s\\n' \"$exported\"; exit \"${FAKE_EXPORT_EXIT:-0}\" ;;",
  "      *\"wal-rollback-cli.ts verify\"*) printf '%s\\n' \"$verified\" ;;",
  "      *) printf '%s\\n' \"$running\" ;;",
  "    esac ;;",
  "  run)",
  "    case \"$all\" in",
  "      *wal-migration-status.ts*) printf '%s\\n' \"$FAKE_STATUS_JSON\"; exit \"${FAKE_STATUS_EXIT:-0}\" ;;",
  "      *lucy_ensure_wal_authority_staged*) exit \"${FAKE_STAGE_EXIT:-0}\" ;;",
  "      *\"wal-rollback-cli.ts export\"*) printf '%s\\n' \"$exported\"; exit \"${FAKE_EXPORT_EXIT:-0}\" ;;",
  "      *\"wal-rollback-cli.ts verify\"*) printf '%s\\n' \"$verified\" ;;",
  "      *) exit 97 ;;",
  "    esac ;;",
  "  *) exit 98 ;;",
  "esac",
  ""
].join("\n"));
chmodSync(path.join(fakeDir, "docker"), 0o755);
writeFileSync(path.join(fakeDir, "sleep"), "#!/bin/bash\necho \"sleep $*\" >> \"$FAKE_LOG\"\n");
chmodSync(path.join(fakeDir, "sleep"), 0o755);

const HARNESS = `
set -Eeuo pipefail
ROOT="$1"
source "$ROOT/scripts/upgrade/upgrade-wal-lane.sh"
run_step() { shift 2; "$@"; }
maybe_backup_volume() {
  echo "backup dir=\${BACKUP_DIR}" >> "$FAKE_LOG"
  [[ "\${FAKE_BACKUP_FAIL:-0}" != "1" ]] || return 1
  BACKUP_FILE="\${BACKUP_DIR}/lucy-data-test.tgz"
}
COMPOSE=(docker compose -f deploy/compose/docker-compose.demo.yml)
SERVICE=lucy VOLUME_KIND=named VOLUME_FULL=proj_lucy-demo-data VOLUME_BIND=""
EXPECTED_IMAGE=sha256:new UPGRADED_CONTAINER=new-cid
BACKUP_DIR="\${PRESET_BACKUP_DIR:-}" BACKUP_FILE="\${PRESET_BACKUP_FILE:-}"
BEFORE_SNAPSHOT_CAPTURED="\${PRESET_SNAPSHOT_CAPTURED:-0}" BEFORE_SNAPSHOT="\${PRESET_SNAPSHOT:-}"
rc=0; wal_lane_resolve_target "$PAIRS" || rc=$?
echo "target=\${WAL_TARGET} resolve_rc=\${rc}"
[[ "\${rc}" -eq 0 ]] || exit 0
rc=0; wal_lane_prepare || rc=$?
echo "prepare_rc=\${rc} migrated=\${WAL_MIGRATED_NOW} bundle=\${WAL_BUNDLE_DIR} backup_dir=\${BACKUP_DIR} backup_file=\${BACKUP_FILE}"
echo "problem=\${WAL_BUNDLE_PROBLEM}"
if [[ "\${rc}" -eq 0 && "\${RUN_FINISH:-0}" == "1" ]]; then
  rc=0; wal_lane_finish "\${SKIP_HEALTH_FLAG:-0}" || rc=$?
  echo "finish_rc=\${rc}"
  echo "final_bundle=\${WAL_BUNDLE_DIR}"
  echo "final_problem=\${WAL_BUNDLE_PROBLEM}"
fi
`;

const DEMO_DEFAULT = "LUCY_RUNTIME_MODE=split-wal LUCY_WEBUI_TEST_PROFILE=1";
const status = (value) => `{"status":"${value}"}`;

function lane(env) {
  const log = path.join(mkdtempSync(path.join(fakeDir, "run-")), "calls.log");
  writeFileSync(log, "");
  const result = spawnSync(BASH, ["-c", HARNESS, "harness", repoRoot], {
    cwd: repoRoot,
    encoding: "utf8",
    env: { PATH: `${fakeDir}:${path.dirname(process.execPath)}:/usr/bin:/bin`, FAKE_LOG: log, PAIRS: DEMO_DEFAULT, ...env }
  });
  assert.equal(result.status, 0, result.stderr);
  const fields = {};
  for (const match of result.stdout.matchAll(/(\w+)=(\S*)/g)) fields[match[1]] = match[2];
  const problem = /^problem=(.*)$/m.exec(result.stdout)?.[1] ?? "";
  const finalProblem = /^final_problem=(.*)$/m.exec(result.stdout)?.[1] ?? "";
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { fields, problem, finalProblem, calls, stdout: result.stdout, stderr: result.stderr };
}

const kinds = (calls) => calls.map((call) => {
  if (call.startsWith("sleep")) return "sleep";
  if (call.startsWith("backup")) return "backup";
  if (call.includes("wal-migration-status.ts")) return call.startsWith("docker exec") ? "running-status" : "status";
  if (call.includes("lucy_ensure_wal_authority_staged")) return "stage";
  if (call.includes("wal-rollback-cli.ts export")) return call.startsWith("docker exec") ? "live-export" : "export";
  if (call.includes("wal-rollback-cli.ts verify")) return call.startsWith("docker exec") ? "live-verify" : "verify";
  if (call.startsWith("docker compose ") && / ps -q lucy$/.test(call)) return "compose ps";
  if (call.startsWith("docker compose ") && / stop lucy$/.test(call)) return "compose stop";
  return call.split(" ").slice(1, 3).join(" ");
});

test("the runtime target follows LUCY_RUNTIME_MODE and the explicit overlay flags", () => {
  for (const [pairs, target] of [
    [DEMO_DEFAULT, "wal"],
    ["LUCY_RUNTIME_MODE=split-wal", "wal"],
    ["LUCY_SPLIT_READONLY_TEST=1 LUCY_SPLIT_RUNTIME=1 LUCY_SPLIT_WAL_READONLY_TEST=1 LUCY_SPLIT_WAL_WRITE_TEST=1", "wal"],
    ["LUCY_RUNTIME_MODE=split LUCY_WEBUI_TEST_PROFILE=1", "legacy"],
    ["LUCY_RUNTIME_MODE=monolith LUCY_WEBUI_TEST_PROFILE=1", "legacy"],
    ["", "legacy"],
    ["LUCY_SPLIT_WAL_READONLY_TEST=1", "legacy"]
  ]) {
    const run = lane({ PAIRS: pairs, FAKE_STATUS_JSON: status("absent"), FAKE_OLD_CONTAINER: "" });
    assert.equal(run.fields.target, target, pairs);
    assert.equal(run.fields.resolve_rc, "0", pairs);
  }
  for (const pairs of ["LUCY_RUNTIME_MODE=invalid", "LUCY_RUNTIME_MODE=monolith LUCY_SPLIT_READONLY_TEST=1"]) {
    const run = lane({ PAIRS: pairs });
    assert.equal(run.fields.resolve_rc, "2", pairs);
    assert.deepEqual(run.calls, [], "nothing runs on an invalid runtime environment");
  }
});

test("a legacy volume is backed up after the stop and migrated; its rollback bundle is exported from the live runtime", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), RUN_FINISH: "1" });
  // The migration row is persisted=1, runtime_ack=0 until the first live runtime
  // activates policyRev 1, so no offline export may run right after the stage.
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "backup", "stage", "running-status", "live-export", "live-verify"]);
  assert.equal(run.fields.prepare_rc, "0");
  assert.equal(run.fields.migrated, "1");
  assert.equal(run.fields.backup_dir, "inbox/backups");
  assert.equal(run.fields.backup_file, "inbox/backups/lucy-data-test.tgz");
  assert.equal(run.fields.final_bundle, "/data/lucy/.lucy-rollback/rollback-1-abc");
  assert.equal(run.fields.finish_rc, "0");
  assert.match(run.stdout, /revoked_tokens=3/);
  assert.match(run.calls.find((call) => call.includes("wal-rollback-cli.ts export")),
    /^docker exec -w \/app\/webui new-cid node --import tsx server\/access-store\/wal-rollback-cli\.ts export --root \/data\/lucy --bundle-root \/data\/lucy\/\.lucy-rollback$/);
});

test("right after the first migration no offline export is attempted and no bundle problem is pending", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent") });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "backup", "stage"]);
  assert.equal(run.problem, "");
  assert.equal(run.fields.bundle, "");
});

test("the first-migration export waits for the runtime acknowledgement of policyRev 1", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), RUN_FINISH: "1", FAKE_EXPORT_UNSETTLED_FIRST: "2", WAL_LANE_ACK_INTERVAL: "1" });
  assert.deepEqual(kinds(run.calls).slice(5),
    ["running-status", "live-export", "sleep", "live-export", "sleep", "live-export", "live-verify"]);
  assert.equal(run.fields.finish_rc, "0");
  assert.match(run.stdout, /rollback bundle verified/);
});

test("an acknowledgement that never converges fails the finish after the bounded wait", () => {
  const run = lane({
    FAKE_STATUS_JSON: status("absent"), RUN_FINISH: "1", FAKE_EXPORT_UNSETTLED_FIRST: "99",
    WAL_LANE_ACK_INTERVAL: "1", WAL_LANE_ACK_WAIT: "2"
  });
  assert.deepEqual(kinds(run.calls).slice(5), ["running-status", "live-export", "sleep", "live-export", "sleep", "live-export"]);
  assert.equal(run.fields.finish_rc, "1");
  assert.equal(run.finalProblem, "export blocked: unsettled_operations");
  assert.match(run.stderr, /no verified rollback bundle \(export blocked: unsettled_operations\)/);
  assert.match(run.stderr, /pre-migration backup is inbox\/backups\/lucy-data-test\.tgz/);
});

test("skipped health does not fail the finish and exports nothing from a runtime that is not proven up", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), RUN_FINISH: "1", SKIP_HEALTH_FLAG: "1" });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "backup", "stage"]);
  assert.equal(run.fields.finish_rc, "0");
  assert.match(run.stderr, /WARN: rollback bundle not exported/);
});

test("an interrupted migration (pending) is re-staged, honouring an explicit --backup-dir", () => {
  const run = lane({ FAKE_STATUS_JSON: status("pending"), PRESET_BACKUP_DIR: "inbox/custom" });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "backup", "stage"]);
  assert.equal(run.fields.backup_dir, "inbox/custom");
  assert.equal(run.fields.migrated, "1");
});

test("a backup already taken by --backup-dir is not repeated", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), PRESET_BACKUP_DIR: "inbox/b", PRESET_BACKUP_FILE: "inbox/b/early.tgz" });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "stage"]);
  assert.equal(run.fields.backup_file, "inbox/b/early.tgz");
});

test("an already migrated volume skips backup and stage but refreshes the rollback bundle", () => {
  const run = lane({ FAKE_STATUS_JSON: status("completed"), RUN_FINISH: "1" });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "export", "verify", "running-status"]);
  assert.equal(run.fields.migrated, "0");
  assert.equal(run.fields.backup_file, "");
  assert.equal(run.fields.finish_rc, "0");
});

test("a failed migration restarts the previous container and fails the upgrade", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), FAKE_STAGE_EXIT: "1" });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "backup", "stage", "start old-cid"]);
  assert.equal(run.fields.prepare_rc, "1");
  assert.equal(run.fields.migrated, "0");
  assert.match(run.stderr, /legacy→WAL migration failed/);
  assert.match(run.stderr, /restarted on its original image and the legacy authority/);
});

test("a failed pre-migration backup restarts the previous container without staging", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), FAKE_BACKUP_FAIL: "1" });
  assert.deepEqual(kinds(run.calls), ["status", "compose ps", "compose stop", "backup", "start old-cid"]);
  assert.equal(run.fields.prepare_rc, "1");
});

test("an unverifiable migration state stops before the running container is touched", () => {
  for (const env of [{ FAKE_STATUS_JSON: '{"status":"error","reason":"access_authority_directory_unverified"}', FAKE_STATUS_EXIT: "1" },
    { FAKE_STATUS_JSON: "not json" }]) {
    const run = lane(env);
    assert.deepEqual(kinds(run.calls), ["status"]);
    assert.equal(run.fields.prepare_rc, "1");
  }
});

test("switching a migrated volume back to the legacy authority is refused without touching it", () => {
  for (const pairs of ["LUCY_RUNTIME_MODE=split", "LUCY_RUNTIME_MODE=monolith", ""]) {
    const run = lane({ PAIRS: pairs, FAKE_STATUS_JSON: status("completed") });
    assert.equal(run.fields.prepare_rc, "2", pairs);
    assert.deepEqual(kinds(run.calls), ["status"], pairs);
    assert.match(run.stderr, /refusing to switch it back to the legacy authority/);
  }
  const legacy = lane({ PAIRS: "LUCY_RUNTIME_MODE=monolith", FAKE_STATUS_JSON: status("absent") });
  assert.equal(legacy.fields.prepare_rc, "0");
  assert.deepEqual(kinds(legacy.calls), ["status"], "without a snapshot the probe decides");
  const marked = lane({
    PAIRS: "LUCY_RUNTIME_MODE=monolith", FAKE_STATUS_JSON: status("completed"),
    PRESET_SNAPSHOT_CAPTURED: "1", PRESET_SNAPSHOT: "ktx.yaml|file|10\n.lucy-access/access.sqlite|sqlite|4096|rows:na"
  });
  assert.equal(marked.fields.prepare_rc, "2", "a snapshot with the WAL authority still probes and refuses");
});

test("a legacy upgrade of data that never held a WAL authority runs no extra step", () => {
  for (const snapshot of ["ktx.yaml|file|10\nwebui/config/access.yaml|file|99", ""]) {
    const run = lane({ PAIRS: "", PRESET_SNAPSHOT_CAPTURED: "1", PRESET_SNAPSHOT: snapshot, FAKE_STATUS_JSON: status("completed") });
    assert.equal(run.fields.prepare_rc, "0");
    assert.deepEqual(run.calls, []);
  }
});

test("active guards block the rollback export without retry: fatal right after the first migration, a warning later", () => {
  const blocked = { FAKE_EXPORT_JSON: '{"status":"blocked","reason":"active_guards"}', FAKE_EXPORT_EXIT: "1", RUN_FINISH: "1" };
  const first = lane({ ...blocked, FAKE_STATUS_JSON: status("absent") });
  assert.deepEqual(kinds(first.calls), ["status", "compose ps", "compose stop", "backup", "stage", "running-status", "live-export"]);
  assert.equal(first.fields.prepare_rc, "0", "the migration completed, so the upgrade never falls back to legacy");
  assert.equal(first.fields.finish_rc, "1");
  assert.match(first.stderr, /no verified rollback bundle/);

  const later = lane({ ...blocked, FAKE_EXPORT_JSON: '{"status":"blocked","reason":"unsettled_operations"}', FAKE_STATUS_JSON: status("completed") });
  assert.equal(later.finalProblem, "export blocked: unsettled_operations");
  assert.equal(later.fields.finish_rc, "0");
  assert.match(later.stderr, /WARN: rollback bundle not refreshed/);
});

test("an unverified bundle counts as no bundle", () => {
  const run = lane({ FAKE_STATUS_JSON: status("absent"), FAKE_VERIFY_JSON: '{"status":"refused","reason":"bundle_unverified"}', RUN_FINISH: "1" });
  assert.equal(run.fields.final_bundle, "");
  assert.equal(run.finalProblem, "verify refused: /data/lucy/.lucy-rollback/rollback-1-abc");
  assert.equal(run.fields.finish_rc, "1");
});

test("the running runtime must report a completed migration unless health was skipped", () => {
  const notReady = { FAKE_STATUS_JSON: status("completed"), FAKE_RUNNING_JSON: status("pending"), RUN_FINISH: "1" };
  assert.equal(lane(notReady).fields.finish_rc, "1");
  const skipped = lane({ ...notReady, SKIP_HEALTH_FLAG: "1" });
  assert.equal(skipped.fields.finish_rc, "0");
  assert.ok(!kinds(skipped.calls).includes("running-status"));
});

test("upgrade-lucy.sh wires the lane between the image build and the recreate", () => {
  const source = readFileSync(path.join(repoRoot, "scripts/upgrade/upgrade-lucy.sh"), "utf8");
  const at = (needle) => {
    const index = source.indexOf(needle);
    assert.ok(index > 0, `missing: ${needle}`);
    return index;
  };
  assert.ok(at('source "${ROOT}/scripts/upgrade/upgrade-wal-lane.sh"') < at('wal_lane_resolve_target "${VOLUME_INFO[5]:-}" || exit 2'));
  assert.ok(at('wal_lane_resolve_target "${VOLUME_INFO[5]:-}"') < at("\nsnapshot_preserve_state() {"));
  assert.ok(at("EXPECTED_IMAGE=\"$(run_step image-id") < at("    wal_lane_prepare || return $?"));
  assert.ok(at("    wal_lane_prepare || return $?") < at("  run_step recreate 60"));
  assert.ok(at("  wal_lane_boot_failed\n") > at("\nbuild_and_up\n"));
  assert.ok(at('wal_lane_finish "${SKIP_HEALTH}" || exit 1') > at("\nverify_preserved_state\n"));
  assert.ok(at('wal_lane_finish "${SKIP_HEALTH}" || exit 1') < at("\nmaybe_run_mcp_compat_candidate\n"));
  assert.match(source, /BACKUP_FILE="\$\{backup_file\}"/);
});

test("the lane avoids bash 4-only syntax and parses under /bin/bash", () => {
  const file = path.join(repoRoot, "scripts/upgrade/upgrade-wal-lane.sh");
  const text = readFileSync(file, "utf8");
  assert.doesNotMatch(text, /^\s*(readarray|mapfile)\b/m);
  assert.doesNotMatch(text, /\[\s*-\d+\s*\]/);
  assert.equal(spawnSync(BASH, ["-n", file]).status, 0);
});
