#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  evaluateCase07,
  evaluateOpsProcessContinuity,
  parseOnlyArg,
  resolveLoginCredentials,
  resolveOpsContainer,
  resolveOpsWebuiUrl,
} from "../ops-step-suite.mjs";

const okStdoutFailures = [
  { status: 200, json: { ok: true } },
  { status: 200, json: { ok: true } },
];
const okSyncSections = [
  { status: 202, json: { ok: true } },
  { status: 202, json: { ok: true } },
  { status: 202, json: { ok: true } },
];
const okModel = {
  status: 200,
  json: {
    ok: true,
    data: {
      stdoutWriteFailed: true,
      stdoutDroppedCount: 12,
      fileWritable: "error",
      fileDroppedCount: 0,
      formatDroppedCount: 0,
      fileWriteReason: null,
      historyResidual: 0,
    },
  },
};

test("parseOnlyArg：同时兼容 --only=07 与空格分隔 --only 07", () => {
  assert.deepEqual([...parseOnlyArg(["--only=07"])], ["07"]);
  assert.deepEqual([...parseOnlyArg(["--only", "07"])], ["07"]);
  assert.deepEqual([...parseOnlyArg(["--only", "R0,01,07"])], ["R0", "01", "07"]);
  assert.deepEqual([...parseOnlyArg(["--only=R0,07", "--skip-age"])], ["R0", "07"]);
  assert.equal(parseOnlyArg([]).size, 0);
});

test("evaluateCase07：200/202 精确状态 + 顶层平铺字段合法时 PASS", () => {
  const r = evaluateCase07({
    stdoutFailureResponses: okStdoutFailures,
    syncSectionResponses: okSyncSections,
    opsStepsModel: okModel,
  });
  assert.equal(r.pass, true);
  assert.equal(r.verdict, "PASS");
  assert.deepEqual(r.detail.stdoutFailureStatuses, [200, 200]);
  assert.deepEqual(r.detail.syncSectionStatuses, [202, 202, 202]);
  assert.equal(r.detail.stdoutWriteFailed, true);
  assert.equal(r.detail.stdoutDroppedCount, 12);
  assert.equal(r.detail.fileWritable, "error");
  assert.deepEqual(r.detail.failures, []);
});

test("evaluateCase07：stdout-failure 非 200 或 sync-section 非精确 202 必判 FAIL", () => {
  const badStdout = evaluateCase07({
    stdoutFailureResponses: [{ status: 500 }, { status: 200 }],
    syncSectionResponses: okSyncSections,
    opsStepsModel: okModel,
  });
  assert.equal(badStdout.verdict, "FAIL");
  assert.ok(badStdout.detail.failures.some((x) => x.includes("stdout-failure[0]")));

  for (const badStatus of [200, 500, 404, 0]) {
    const r = evaluateCase07({
      stdoutFailureResponses: okStdoutFailures,
      syncSectionResponses: [{ status: badStatus }, okSyncSections[1], okSyncSections[2]],
      opsStepsModel: okModel,
    });
    assert.equal(r.verdict, "FAIL", `sync-section 返回 ${badStatus} 必须失败`);
    assert.ok(r.detail.failures.some((x) => x.includes("HTTP 202")));
  }
});

test("evaluateCase07：GET /api/admin/ops-steps 非 200 或缺顶层平铺字段必判 FAIL", () => {
  const badStatus = evaluateCase07({
    stdoutFailureResponses: okStdoutFailures,
    syncSectionResponses: okSyncSections,
    opsStepsModel: { status: 500, json: okModel.json },
  });
  assert.equal(badStatus.verdict, "FAIL");

  // 旧实现误读的 data.writeHealth 嵌套对象不满足真实平铺契约
  const nestedOnly = evaluateCase07({
    stdoutFailureResponses: okStdoutFailures,
    syncSectionResponses: okSyncSections,
    opsStepsModel: { status: 200, json: { ok: true, data: { writeHealth: { stdoutWriteFailed: true, stdoutDroppedCount: 3, fileWritable: "ok" } } } },
  });
  assert.equal(nestedOnly.verdict, "FAIL");
  assert.ok(nestedOnly.detail.failures.some((x) => x.includes("stdoutWriteFailed")));

  for (const badData of [
    { ...okModel.json.data, stdoutWriteFailed: false },
    { ...okModel.json.data, stdoutDroppedCount: 0 },
    { ...okModel.json.data, fileWritable: "weird" },
    { ...okModel.json.data, stdoutWriteFailed: "true" },
    { ...okModel.json.data, stdoutDroppedCount: "12" },
  ]) {
    const r = evaluateCase07({
      stdoutFailureResponses: okStdoutFailures,
      syncSectionResponses: okSyncSections,
      opsStepsModel: { status: 200, json: { ok: true, data: badData } },
    });
    assert.equal(r.verdict, "FAIL", JSON.stringify(badData));
  }
});

test("环境变量回退：LUCY_WEBUI_URL/LUCY_CONTAINER 优先，其次 LUCY_DEMO_WEBUI/LUCY_DEMO_CONTAINER", () => {
  assert.equal(resolveOpsWebuiUrl({}), "http://127.0.0.1:55176");
  assert.equal(resolveOpsWebuiUrl({ LUCY_DEMO_WEBUI: "http://demo:55176" }), "http://demo:55176");
  assert.equal(
    resolveOpsWebuiUrl({ LUCY_WEBUI_URL: "http://primary:1", LUCY_DEMO_WEBUI: "http://demo:55176" }),
    "http://primary:1",
  );
  assert.equal(resolveOpsContainer({}), "compose-lucy-1");
  assert.equal(resolveOpsContainer({ LUCY_DEMO_CONTAINER: "demo-lucy-1" }), "demo-lucy-1");
  assert.equal(
    resolveOpsContainer({ LUCY_CONTAINER: "primary-lucy-1", LUCY_DEMO_CONTAINER: "demo-lucy-1" }),
    "primary-lucy-1",
  );
});

test("evaluateOpsProcessContinuity：before.serverNowMs 为 null 时采集用 effectiveSinceMs，评估传原始 runStartedAtMs", async () => {
  const rawSince = 1_700_000_000_000;
  const captureCalls = [];
  const captureHttp = async (args) => {
    captureCalls.push(args.sinceMs);
    return { processRunId: "run-1", uncleanExitCount: 0, serverNowMs: null };
  };
  const continuityBefore = { processRunId: "run-1", uncleanExitCount: 0, serverNowMs: null };
  const res = await evaluateOpsProcessContinuity({
    continuityBefore,
    cookie: "sid=1",
    runStartedAtMs: rawSince,
    captureHttp,
    baseUrl: "http://127.0.0.1:1",
  });
  assert.equal(captureCalls[0], rawSince - 1000, "跑后采集使用 effectiveSinceMs");
  assert.equal(res.detail.effectiveSinceMs, rawSince - 1000, "评估只回退一次 -1000ms");
  assert.equal(res.pass, true);
});

test("resolveLoginCredentials：优先 LUCY_DEMO_ADMIN_*，其次 LUCY_DEMO_LOGIN_FILE（JSON/文本）", (t) => {
  assert.deepEqual(
    resolveLoginCredentials({ LUCY_DEMO_ADMIN_ID: "env-id", LUCY_DEMO_ADMIN_PASSWORD: "env-pw" }),
    { adminId: "env-id", password: "env-pw" },
  );

  const dir = mkdtempSync(path.join(tmpdir(), "ops-step-login-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const jsonFile = path.join(dir, "login.json");
  writeFileSync(jsonFile, JSON.stringify({ adminId: "json-id", password: "json-pw" }));
  assert.deepEqual(
    resolveLoginCredentials({ LUCY_DEMO_LOGIN_FILE: jsonFile }),
    { adminId: "json-id", password: "json-pw" },
  );

  const txtFile = path.join(dir, "login.txt");
  writeFileSync(txtFile, "姓名：文本账号\n密码：文本密码\n");
  assert.deepEqual(
    resolveLoginCredentials({ LUCY_DEMO_LOGIN_FILE: txtFile }),
    { adminId: "文本账号", password: "文本密码" },
  );
});
