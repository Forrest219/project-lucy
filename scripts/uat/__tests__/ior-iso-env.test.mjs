import assert from "node:assert/strict";
import test from "node:test";
import {
  FIXTURE_ENV, ISO_PROJECT, assertIsoProject, buildHivePathHooks, buildPathHooks, fixtureOverrideYaml, hashAdminPassword, isoNames, killAllowed, ktxCommands,
  parseEnvFile, parseHostPort, renderExports, replaceAdminHash, shellQuote, unavailableHooks
} from "../ior-iso-env.mjs";
import { scryptSync, timingSafeEqual } from "node:crypto";

/** 与 webui/server/auth/password.ts verifyPassword 同算法（scrypt:<salt>:<hex>，KEY_LEN 64）的独立实现。 */
const verifyPassword = async (password, stored) => {
  const [algo, salt, hex] = stored.split(":");
  if (algo !== "scrypt" || !salt || !hex) return false;
  const derived = scryptSync(password, salt, 64);
  const expected = Buffer.from(hex, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
};

test("项目名闸门：只收 lucy-ior-*，拒绝 demo 栈", () => {
  assert.equal(assertIsoProject("lucy-ior-uat"), "lucy-ior-uat");
  assert.equal(assertIsoProject("lucy-ior-mig"), "lucy-ior-mig");
  for (const bad of ["lucy-demo", "lucy-demo-split", "lucy", "", undefined, "lucy-ior-", "lucy-ior-UAT"]) {
    assert.throws(() => assertIsoProject(bad), /拒绝项目/);
  }
  assert.deepEqual(isoNames("lucy-ior-uat"), { project: "lucy-ior-uat", lucy: "lucy-ior-uat-lucy-1", db: "lucy-ior-uat-demo-db-1" });
});

test("杀进程授权只给 lucy-ior-uat，副本栈不给", () => {
  assert.equal(killAllowed(ISO_PROJECT), true);
  assert.equal(killAllowed("lucy-ior-mig"), false);
  assert.equal(killAllowed("lucy-demo"), false);
});

test("parseHostPort 取首行主机端口（IPv4／IPv6 两行时不串）", () => {
  assert.equal(parseHostPort("0.0.0.0:55186\n[::]:55186\n"), 55186);
  assert.equal(parseHostPort("[::]:57892"), 57892);
  assert.equal(parseHostPort(""), null);
  assert.equal(parseHostPort(null), null);
});

test("renderExports 单引号转义可被 eval，空值不导出", () => {
  const out = renderExports({ A: "x'y", B: "", C: undefined, D: '{"k":"v"}' });
  assert.equal(out, `export A='x'\\''y'\nexport D='{"k":"v"}'`);
  assert.equal(shellQuote("a b"), "'a b'");
});

test("replaceAdminHash 只改指定管理员，命中数≠1 报错", () => {
  const yaml = [
    "version: \"1\"", "admins:",
    "  - id: ioradmin", "    password_hash: scrypt:old:old", "    role: owner",
    "  - id: other", "    password_hash: scrypt:keep:keep", "    role: viewer"
  ].join("\n");
  const next = replaceAdminHash(yaml, "ioradmin", "scrypt:new:new");
  assert.match(next, /ioradmin\n    password_hash: scrypt:new:new/);
  assert.match(next, /other\n    password_hash: scrypt:keep:keep/);
  assert.throws(() => replaceAdminHash(yaml, "ghost", "x"), /命中 0 处/);
});

test("hashAdminPassword 与产品 password.ts 同格式可互验", async () => {
  const hash = await hashAdminPassword("ior-correct-horse");
  assert.match(hash, /^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal(await verifyPassword("ior-correct-horse", hash), true);
  assert.equal(await verifyPassword("wrong-password", hash), false);
});

test("parseEnvFile 读 KEY=VALUE，忽略杂行", () => {
  assert.deepEqual(parseEnvFile("# c\nLUCY_ADMIN_ID=ioradmin\nLUCY_ADMIN_PASSWORD=ior-abc\nbad line\n"), { LUCY_ADMIN_ID: "ioradmin", LUCY_ADMIN_PASSWORD: "ior-abc" });
});

test("钩子 JSON：可配置项带真实 pre/post 命令；缓冲上限未生效时不出 BUFFER 钩子并给原因", () => {
  const without = buildPathHooks({ lucyContainer: "lucy-ior-uat-lucy-1", bufferCapApplied: false });
  assert.ok(!("IOR_F_BUFFER_OVERFLOW" in without));
  assert.match(unavailableHooks({ bufferCapApplied: false }).IOR_F_BUFFER_OVERFLOW_UNAVAILABLE, /stack-apply/);
  const hooks = buildPathHooks({ lucyContainer: "lucy-ior-uat-lucy-1", bufferCapApplied: true });
  for (const [name, raw] of Object.entries(hooks)) {
    const spec = JSON.parse(raw);
    assert.ok(spec.tool && spec.arguments, `${name} 需有 tool／arguments`);
    for (const cmd of [spec.preCmd, spec.postCmd].filter(Boolean)) assert.match(cmd, /lucy-ior-uat-lucy-1/, `${name} 的命令只能指向隔离容器`);
  }
  assert.deepEqual(JSON.parse(hooks.IOR_F_PRE_SEND_FAILURE).expect.attemptResult, ["failed_before_send"]);
  assert.equal(JSON.parse(hooks.IOR_F_SESSION_RECOVER).warm.tool, "lucy_query");
  const overflow = JSON.parse(hooks.IOR_F_BUFFER_OVERFLOW).arguments;
  assert.equal(overflow.filters[0].value.length, 20000);
  assert.ok(Buffer.byteLength(JSON.stringify(overflow)) < 1_048_576, "请求体须低于代理 1 MiB 上限");
  assert.ok(Buffer.byteLength(JSON.stringify(overflow)) * 2 > Number(FIXTURE_ENV.LUCY_MCP_UPSTREAM_BODY_MAX_BYTES), "两份 SQL 的响应须超过缓冲上限");
  assert.equal(JSON.parse(hooks.IOR_F_SOURCE_AMBIGUITY).expectText, "ambiguous_field");
  assert.equal(Object.keys(unavailableHooks({ bufferCapApplied: true })).some((k) => k.includes("BUFFER")), false);
  const hiveHooks = buildHivePathHooks({});
  assert.equal(Object.keys(hiveHooks).length, 6);
  assert.ok(!unavailableHooks({ bufferCapApplied: true, hiveReady: true, iorFixtures: true }).IOR_F_HIVE_DISPATCH_UNAVAILABLE);
  assert.ok(unavailableHooks({ bufferCapApplied: true, hiveReady: true, iorFixtures: true }).IOR_F_CERTIFIED_ROUTE_UNAVAILABLE.includes("dbl_marker"));
});

test("ktxCommands 只作用于传入容器", () => {
  const c = ktxCommands("lucy-ior-uat-lucy-1");
  for (const cmd of Object.values(c)) assert.match(cmd, /docker exec lucy-ior-uat-lucy-1 /);
  assert.match(c.pause, /kill -STOP/);
  assert.match(c.resume, /kill -CONT/);
  assert.match(c.killAndWaitReady, /ktx-ready/);
});

test("fixtureOverrideYaml：钉镜像、开故障点、带夹具上限", () => {
  const y = fixtureOverrideYaml({ image: "sha256:abc", publicMcpUrl: "http://127.0.0.1:57892/mcp" });
  assert.match(y, /image: sha256:abc/);
  assert.match(y, /LUCY_AUDIT_TEST_FAULTS: "1"/);
  assert.match(y, /LUCY_IOR_UAT_FIXTURES: "1"/);
  assert.match(y, /LUCY_MCP_UPSTREAM_BODY_MAX_BYTES: "1048576"/);
  assert.match(y, /LUCY_PROXY_UPSTREAM_TIMEOUT_MS: "30000"/);
  assert.match(y, /LUCY_BUDGET_AUTO_ESCAPE: "0"/);
  assert.doesNotMatch(fixtureOverrideYaml({ image: "x", env: {} }), /UPSTREAM_BODY/);
});
