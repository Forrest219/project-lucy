/**
 * REQ-0207 UAT-API-13 · visible Chrome against the isolated Compose fixture.
 * node scripts/uat/api-source-mcp/browser.mjs <empty|publish|grant|trade|inspect|desktop|db|dbcheck|ops|recover|pending> [fixture-dir] [run-dir]
 * Read owner.json, operator.json and contracts/load_5.json from the private fixture dir.
 * No credentials, raw response bodies, traces, request headers or query strings in evidence.
 * Run empty before publishing any assets. Use only the dedicated apiuitest role.
 * Set API_UI_DB to apiui_db2 to repeat database creation on a newer build.
 * recover runs only on the dedicated 55237 split fixture. Hold the first
 * readback and drop the real committed PATCH response, never stub a response.
 * pending expects an externally paused proxy immediately after the next WAL
 * commit on that fixture. No request or response interception in this phase.
 */
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const { chromium } = createRequire(path.join(repo, "webui/package.json"))("@playwright/test");
const [phase, fixtureDir = path.join(repo, "inbox/uat-api-source-mcp"), out = path.join(repo, "inbox/api-source-browser")] = process.argv.slice(2);
const split = phase === "recover" || phase === "pending";
const base = split ? "http://127.0.0.1:55237" : "http://127.0.0.1:55207";
const dbName = process.env.API_UI_DB || "apiui_db";
if (!/^apiui_db[0-9]*$/.test(dbName)) throw new Error("Dedicated connection ID required");
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error("This suite requires an isolated loopback instance");
const fixture = (file) => JSON.parse(readFileSync(path.join(fixtureDir, file), "utf8"));
const account = phase === "ops" ? "operator" : "owner";
const principal = fixture(account + ".json");
const connection = "/connections";
const role = "/admin/roles/apiuitest";
const grants = role + "?tab=tools";
const root = "/api/admin/api-sources";
const roleApi = "/api" + role;
const dir = path.join(out, new Date().toISOString().replace(/[:.]/g, "-") + "-" + phase);
mkdirSync(dir, { recursive: true, mode: 0o700 });
const start = performance.now();
const ms = (timestamp = start) => Math.round(performance.now() - timestamp);
const report = {
  phase, identity: account, ...(phase.startsWith("db") ? { dbName } : {}), startedAt: new Date().toISOString(), base,
  steps: [], api: [], replay: [], faults: [], result: "NOT RUN",
};
const flush = () => writeFileSync(path.join(dir, "browser.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
function check(condition, issue) {
  if (!condition) throw Object.assign(new Error(issue), { publicReason: issue });
}
let action = "launch";
const browser = await chromium.launch({ headless: false, channel: "chrome", args: ["--window-size=1920,1150"] });
report.chrome = browser.version();
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, locale: "zh-CN" });
const page = await context.newPage();
page.setDefaultTimeout(12000);
const tid = (id) => page.getByTestId(id);
const button = (name, scope = page) => scope.getByRole("button", { name, exact: true });
const label = (name, scope = page) => scope.getByLabel(name, { exact: true });
const text = (name, scope = page) => scope.getByText(name, { exact: true });
const panel = tid("api-sources-panel");
const drawer = tid("api-source-drawer");
const editor = page.getByRole("region", { name: "API 数据源授权" });
const review = tid("role-permission-review-drawer");
const visible = (locator, options = {}) => locator.waitFor({ state: "visible", ...options });
const focusState = () => page.evaluate(() => ({
  visibility: document.visibilityState, focused: document.hasFocus(), width: innerWidth, height: innerHeight,
  focusLosses: window.__apiUatBlurs ?? 0,
}));
await page.addInitScript(() => {
  window.__apiUatBlurs = 0;
  window.addEventListener("blur", () => { window.__apiUatBlurs += 1; });
});
async function foreground() {
  await page.bringToFront();
  await page.waitForFunction(() => document.visibilityState === "visible" && document.hasFocus());
  return focusState();
}
const requests = new WeakMap();
page.on("request", (req) => {
  const url = new URL(req.url());
  if (url.origin !== base || !url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/auth/")) return;
  const row = { start_ms: ms(), action, path: url.pathname, method: req.method(), status: null, completed_ms: null };
  requests.set(req, row);
  report.api.push(row);
});
page.on("response", (response) => {
  const row = requests.get(response.request());
  if (row) row.status = response.status();
});
page.on("requestfinished", (req) => {
  const row = requests.get(req);
  if (row) {
    row.completed_ms = ms() - row.start_ms;
    const timing = req.timing();
    row.api_ms = timing.responseEnd >= 0 && timing.requestStart >= 0
      ? Math.round(timing.responseEnd - timing.requestStart) : row.completed_ms;
  }
});
page.on("requestfailed", (req) => {
  const row = requests.get(req);
  if (row) row.canceled = true;
});
page.on("pageerror", () => report.faults.push({ action, issue: "page-error" }));

async function snapshot(name) {
  check(!page.url().includes("/login"), "login-page");
  check(await page.locator('input[type=password]:visible').evaluateAll((items) => items.every((el) => !el.value)), "credentials-visible");
  const body = await page.locator("body").innerText();
  check(!body.includes(principal.password), "password-leak");
  check(!/接口表|接口镜像|任意代理|只读 GET|已核验新鲜度/.test(body), "terminology");
  await page.screenshot({ path: path.join(dir, name + ".png"), animations: "disabled" });
  return name + ".png";
}

async function step(ids, name, description, work, kind = "action") {
  action = name;
  const before = await foreground();
  const startIndex = report.api.length;
  const timestamp = performance.now();
  await work();
  const elapsed = ms(timestamp);
  const after = await focusState();
  check(after.focused && after.visibility === "visible", "background");
  if (kind !== "navigation") check(after.focusLosses === before.focusLosses, "focus-lost");
  else check(after.focusLosses === 0, "navigation-focus-lost");
  const row = { ids, name, description, path: new URL(page.url()).pathname, kind, before, after, ui_ms: elapsed,
    api_indexes: report.api.slice(startIndex).map((_, i) => i + startIndex), screenshot: await snapshot(name) };
  report.steps.push(row);
  flush();
  console.log(name, elapsed + "ms");
}

async function navigate(ids, name, url, target) {
  await step(ids, name, "导航至关键内容可见", async () => {
    await page.goto(base + url, { waitUntil: "domcontentloaded" });
    await visible(target);
    await target.scrollIntoViewIfNeeded();
  }, "navigation");
}

async function replay(method, endpoint, data, status = 200) {
  const started = performance.now();
  const response = await context.request.fetch(base + endpoint, { method, data, headers: { Origin: base } });
  const body = await response.json();
  report.replay.push({ action, method, endpoint, api_ms: ms(started), status: response.status(), success: body.ok });
  check(response.status() === status && (status !== 200 || body.ok), "api-replay-" + response.status());
  return body.data;
}

async function login() {
  action = "login";
  await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
  await foreground();
  await page.locator('input[autocomplete="username"]').fill(principal.adminId);
  await page.locator("#login-password").fill(principal.password);
  await button("登录").click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  const auth = await context.request.get(base + "/api/auth/status");
  const { data } = await auth.json();
  check(data?.me?.id === principal.adminId && data.me.role === account, "wrong-identity");
}

async function empty() {
  await navigate(["E2"], "E02-no-sources", connection, text("尚未接入 API 数据源", panel));
  check(await button("新建 API 数据源", panel).isEnabled(), "missing-create-action");
  const data = await replay("GET", root);
  check(data.enabled && !data.assets.length, "not-empty");
  await navigate(["E11"], "E11-no-grants", grants, editor.getByText(/还没有可用的只读操作/));
  check(!(await replay("GET", roleApi)).role.allow.api_sources?.length, "unexpected-grant");
}

async function openNew() {
  await tid("create-connection-btn").click();
  const type = tid("create-connection-type");
  check(await type.inputValue() === "database" && await tid("create-connection-id").isVisible(), "database-path");
  await type.selectOption("api");
  await visible(button("手工配置", drawer));
  await visible(label("导入 OpenAPI 文件", drawer).or(drawer.locator("input[type=file]")).first());
  check(await drawer.evaluate((el) => el.contains(document.activeElement)), "drawer-focus");
}

const load = () => fixture(split ? "contracts/daily_net.json" : "contracts/load_5.json");
const row = () => panel.getByRole("row").filter({ has: text(load().connection_id) });
const daily = () => editor.locator("div").filter({
  has: text(load().connection_id + "." + load().source),
}).filter({ has: button("添加固定操作授权") }).last();

async function fileImport() {
  // Hold only this real outbound request so the transient busy state can be inspected.
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**/api/admin/api-sources/import", async (route) => {
    await gate;
    await route.continue();
  }, { times: 1 });
  const sample = {
    openapi: "3.0.3", paths: {
      "/sales/daily": { get: { operationId: "daily_net", responses: { 200: { content: {
        "application/json": { schema: { type: "object", properties: { day: { type: "string", format: "date" } } } },
      } } } } }, "/write": { post: { operationId: "write" } },
    },
  };
  try {
    await step(["E3"], "E03-busy", "仅延迟首个真实上传请求，核对解析中的重复提交保护", async () => {
      await drawer.locator("input[type=file]").setInputFiles({
        name: "sample.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(sample)),
      });
      await visible(text("正在解析文件…", drawer));
      check(await button("取消", drawer).isDisabled(), "parsing-duplicate");
    });
  } finally { release(); }
  await step(["E7"], "E07-partial", "放行真实请求，确认未导入项及原因", async () => {
    await visible(drawer.getByText(/识别 2 个操作，1 个不可导入/));
    await visible(drawer.getByText(/缺少只读声明/));
    await visible(button("选择此操作", drawer));
  });
  const result = await replay("POST", root + "/import", { raw: JSON.stringify(sample) });
  check(result.operations.length === 2 && result.operations.filter((op) => op.disabled).length === 1, "import-mismatch");
}

async function fillDaily() {
  const c = load();
  await button("按日语义问数", drawer).click();
  for (const [key, value] of Object.entries({
    "连接 ID": c.connection_id, "只读操作": c.source, "固定路径": c.path, "接口版本": c.version,
    "负责人": c.owner, "复核人": c.reviewer, "只读依据": c.read_only_evidence, "测试分区": c.trial.scope,
    "证明期望值": c.trial.proof_value, "合成样本 · from_date": c.trial.parameters.from_date,
    "合成样本 · to_date": c.trial.parameters.to_date,
  })) await label(key, drawer).fill(value);
  await drawer.getByRole("combobox", { name: "批准目标" }).selectOption(c.target_id);
  // An earlier UI template began with the scope. Re-enter it last so that
  // approval compares exactly the same ordered arrays as the pinned declaration.
  if (await drawer.getByLabel("参数名", { exact: true }).first().inputValue() === "region") {
    await button("移除参数", drawer).first().click();
    await button("添加参数", drawer).click();
    await label("参数名", drawer).last().fill("region");
    await drawer.getByRole("combobox", { name: "来源" }).last().selectOption("policy");
    await button("移除字段", drawer).first().click();
    await button("添加字段", drawer).click();
    await label("字段名", drawer).last().fill("region");
    await label("业务名称", drawer).last().fill("业务区域");
    await label("仅内部校验", drawer).last().check();
  }
}

async function invalidDraft(name) {
  await label("固定路径", drawer).fill("/invalid/../daily");
  await step(["E4"], name, "拒绝不合规路径，保留输入并可定位修正", async () => {
    await button("保存草稿", drawer).click();
    await visible(drawer.getByRole("alert").filter({ hasText: "/path" }));
    check(await drawer.getByRole("alert").first().evaluate((el) => el === document.activeElement), "error-focus");
    check(await label("只读操作", drawer).inputValue() === load().source, "lost-input");
  });
  await label("固定路径", drawer).fill(load().path);
}

async function openAsset() {
  await button("查看操作", row()).click();
  await visible(tid("api-operation-summary"));
}

async function publish() {
  await navigate([], "connections-ready", connection, panel);
  const existing = (await replay("GET", root)).assets.find((asset) => asset.draft.connection_id === load().connection_id);
  check(!existing?.active && !existing?.pending_operation_id, "asset-already-published");
  if (!existing) {
    await step(["E1"], "E01-entry", "从数据库默认入口切换至 API 数据源，核对手工和导入操作", openNew);
    await fileImport();
    await fillDaily();
    await invalidDraft("E04-invalid-path");
    await step(["E8"], "E08-draft", "更正路径并仅保存草稿", async () => {
      await button("保存草稿", drawer).click();
      await visible(tid("api-operation-summary"));
      check(!(await button("确认发布", drawer).count()), "publish-without-preview");
    });
  } else await openAsset();
  const draft = (await replay("GET", root)).assets.find((asset) => asset.draft.connection_id === load().connection_id);
  check(!draft.active, "draft-not-isolated");
  report.asset_id = draft.asset_id;
  await step(["E8"], "E08-offline", "离线校验不生成试查证明", async () => {
    await button("离线校验", drawer).click();
    await visible(drawer.getByText(/离线校验通过/));
    check(await button("隔离试查", drawer).isVisible(), "trial-skipped");
  });
  await replay("POST", root + "/" + draft.asset_id + "/validate", { mode: "offline", version: draft.version });
  await step(["E8"], "E08-trial", "取得本次发布的隔离试查证明", async () => {
    await button("隔离试查", drawer).click();
    await visible(button("预览发布影响", drawer));
  });
  await step(["E9"], "E09-impact", "核对只读依据、版本、字段、参数来源和受影响主体", async () => {
    await button("预览发布影响", drawer).click();
    await visible(button("确认发布", drawer));
    const summary = await drawer.innerText();
    for (const key of ["受影响角色", "受影响主体", "数据截止时间", "只读依据", "业务粒度", "策略范围", load().target_id]) {
      check(summary.includes(key), "missing-" + key);
    }
    check(await tid("api-operation-summary").evaluate((el) => !!el.closest('.notranslate[translate="no"]')), "translation-defense");
  });
  const captured = page.waitForRequest((req) => req.url().endsWith("/commit") && req.method() === "POST");
  await step(["E8"], "E08-commit", "明确确认并显示真实操作号", async () => {
    await button("确认发布", drawer).click();
    await visible(text("操作回执", drawer));
    await visible(drawer.locator("code").first());
  });
  const request = await captured;
  const op = await replay("POST", root + "/" + draft.asset_id + "/commit", request.postDataJSON());
  check(await drawer.locator("code").first().innerText() === op.operation_id, "commit-idempotency");
  await step(["E6", "E7"], "E06-receipt", "按操作号核对运行生效与待授权，确认角色入口", async () => {
    for (let index = 0; index < 20 && await button("查询进度", drawer).isVisible(); index++) {
      await button("查询进度", drawer).click();
      await page.waitForTimeout(200);
    }
    await visible(drawer.getByText(/运行已生效，待授权/));
    await visible(text("前往授权角色", drawer));
    const active = (await replay("GET", root + "/" + draft.asset_id)).active;
    check(active?.revision && (await drawer.innerText()).includes(active.revision), "active-version-mismatch");
    report.revision = active.revision;
  });
}

async function grant() {
  await navigate(["E10"], "E10-available", grants, daily());
  check(!(await replay("GET", roleApi)).role.allow.api_sources?.length, "already-granted");
  check(await daily().getByRole("checkbox").count() === 0, "implicit-grant");
  await button("添加固定操作授权", daily()).click();
  const group = daily().getByRole("group", { name: "固定操作授权" });
  check(!(await label("华东", group).isChecked()) && !(await label("华西", group).isChecked()), "implicit-scope");
  await label("华东", group).check();
  for (const name of ["业务日 · day", "净销售额 · net_amount"]) await label(name, group).check();
  await step(["E13"], "E13-domain", "拒绝超过合同的日期范围，显示可收窄范围", async () => {
    await group.getByRole("spinbutton").fill("32");
    await visible(group.getByText(/日期区间应为/));
  });
  await group.getByRole("spinbutton").fill("3");
  await step(["E14"], "E14-filter", "筛选未命中保留选择", async () => {
    await editor.getByRole("searchbox").fill("not-a-declared-operation");
    await visible(button("清空筛选", editor));
  });
  await step(["E14"], "E14-clear", "清空条件后已选择的范围和参数仍在", async () => {
    await button("清空筛选", editor).click();
    check(await label("华东", group).isChecked() && await group.getByRole("spinbutton").inputValue() === "3", "selection-lost");
  });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route("**" + roleApi, async (route) => {
    await gate;
    await route.continue();
  }, { times: 1 });
  const pending = page.waitForRequest((req) => req.url().endsWith(roleApi) && req.method() === "PATCH");
  try {
    await step(["E12"], "E12-checking", "仅延迟预览请求，保留选择，阻止重复提交", async () => {
      await button("保存权限配置").click();
      await visible(button("检查中…"));
      check(await button("检查中…").isDisabled() && !await review.isVisible(), "dry-run-guard");
    });
  } finally { release(); }
  await step(["E17", "E18"], "E18-preview", "放行预览，核对模式、版本、有效范围、受影响主体和约束", async () => {
    await visible(review);
    await review.getByText(/请求约束（/).first().click();
    const content = await review.innerText();
    for (const match of ["新增 1 项", "固定操作", "华东", "net_amount", "max_days", "apiuiagent", "data_api_run"]) {
      check(content.includes(match), "missing-" + match);
    }
    check(await tid("role-review-confirm").isEnabled(), "review-blocked");
  });
  const dry = (await pending).postDataJSON();
  check(dry.dryRun && dry.patch.allow.api_sources[0].scopes.join("") === "华东", "preview-payload");
  await replay("PATCH", roleApi, dry);
  let unlock;
  const refresh = new Promise((resolve) => { unlock = resolve; });
  const pauseRefresh = async (route) => {
    if (route.request().method() === "GET") await refresh;
    await route.continue();
  };
  await page.route("**" + roleApi, pauseRefresh);
  await page.route("**/api/admin/access-write-status/*", pauseRefresh);
  const saved = tid("api-grant-receipt");
  const waiting = tid("access-write-recovery-panel");
  const write = page.waitForResponse((res) => res.url().endsWith(roleApi) && res.request().method() === "PATCH");
  try {
    await step(["E16"], "E16-confirmation", "提交后延迟状态读取，按真实回执区分运行待确认和展示待刷新", async () => {
      await tid("role-review-confirm").click();
      const outcome = await (await write).json();
      check(outcome.ok, "role-save-refused");
      report.roleWrite = { status: outcome.data.status, runtimeAck: outcome.data.runtimeAck, operationId: outcome.data.operationId };
      await visible(waiting.or(saved).first());
      if (await waiting.isVisible()) {
        check(await waiting.locator("code").count() > 0 && !(await saved.isVisible()), "pending-missing-operation");
      } else {
        await visible(saved.getByText(/展示待刷新/));
        check(outcome.data.runtimeAck === true, "ack-before-activation");
      }
    });
  } finally { unlock(); }
  await step(["E15"], "E15-active", "状态同步完成后核对授权和运行回执", async () => {
    await visible(saved);
    await saved.getByText(/展示待刷新/).waitFor({ state: "hidden" });
    check((await saved.innerText()).includes("华东") && (await saved.innerText()).includes("data_api_run"), "wrong-receipt");
    await saved.scrollIntoViewIfNeeded();
  });
  const current = (await replay("GET", roleApi)).role.allow.api_sources;
  check(current.length === 1 && current[0].scopes.join("") === "华东" && current[0].mode === "A", "role-not-saved");
}

async function inspect() {
  await navigate(["E10", "E15"], "E15-refreshed", grants, daily());
  const east = label("华东", daily());
  check(await east.isChecked() && !(await label("华西", daily()).isChecked()), "wrong-active-scope");
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setFocusEmulationEnabled", { enabled: false });
  const secondary = await context.newPage();
  await secondary.bringToFront();
  report.background = await focusState();
  check(!report.background.focused || report.background.visibility === "hidden", "did-not-leave-tab");
  await secondary.close();
  await foreground();
  await step(["E15"], "E15-refocused", "切换至另一标签页再返回，授权范围一致", async () => {
    check(await east.isChecked(), "lost-selection-after-blur");
    await east.scrollIntoViewIfNeeded();
  });
  await step(["E17"], "E17-removal", "预览撤权，核对移除项后取消", async () => {
    await button("移除这项授权", daily()).click();
    await button("保存权限配置").click();
    await visible(review.getByText(/新增 0 项，移除 1 项/));
  });
  await button("取消", review).click();
  await navigate(["E17"], "E17-copy", role + "?mode=copy&tab=overview", page.getByText(/复制不包含 API 数据源授权/));
  check(!await editor.count(), "copy-grants-exposed");
  await navigate([], "connections-revisit", connection, panel);
  await step(["E5"], "E05-empty-filter", "操作筛选未命中，提供清空操作", async () => {
    await label("搜索只读操作", panel).fill("unconfigured-filter");
    await visible(button("清空筛选", panel));
  });
  await button("清空筛选", panel).click();
  await openAsset();
  await step(["E9"], "E09-disable-preview", "预览停用后核对受影响角色和主体", async () => {
    await drawer.getByRole("combobox", { name: "变更方式" }).selectOption("disable");
    await button("预览停用影响", drawer).click();
    await visible(text("apiuitest", drawer));
    await visible(text("apiuiagent", drawer));
  });
  await step(["E8"], "E08-danger", "停用必须二次确认，取消后继续可用", async () => {
    await button("停用", drawer).click();
    await visible(button("确认停用"));
  });
  await button("取消", tid("confirm-dialog")).click();
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  check((await replay("GET", root)).assets.find((a) => a.draft.connection_id === load().connection_id)?.active, "active-lost");
}

async function desktop() {
  for (const [width, height] of [[1440, 900], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await navigate([], "connections-" + width, connection, panel);
    await step(["E1"], "E01-focus-" + width, "桌面抽屉焦点和键盘入口", openNew);
    await fillDaily();
    await invalidDraft("E04-error-" + width);
    check(await label("固定路径", drawer).inputValue() === load().path, "field-recovery");
    await step(["E4"], "E04-recovered-" + width, "更正字段可见且无横向裁切", async () => {
      await label("固定路径", drawer).scrollIntoViewIfNeeded();
      check(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "drawer-clipped");
    });
    await page.keyboard.press("Escape");
    await button("放弃更改").click();
    await drawer.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "create-connection-btn");
    await navigate(["E10"], "E10-tools-" + width, grants, daily());
    await step(["E13"], "E13-domain-" + width, "桌面权限区域宽度与无效范围提示", async () => {
      await daily().getByRole("spinbutton").fill("40");
      await visible(daily().getByText(/日期区间应为/));
      check(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "role-clipped");
    });
    await daily().getByRole("spinbutton").fill("3");
  }
}

async function db() {
  await navigate([], "connections-sqlite", connection, tid("create-connection-btn"));
  await tid("create-connection-btn").click();
  await tid("create-connection-driver").selectOption("sqlite");
  await tid("create-connection-id").fill(dbName);
  await tid("create-connection-database").fill("data/sqlite-demo-fixture.sqlite");
  await tid("create-connection-schemas").fill("main");
  await step(["E1"], "E01-db-preview", "旧库创建路径的数据库连接预览", async () => {
    await tid("create-connection-preview-btn").click();
    await visible(tid("create-connection-confirm-btn"));
  });
  await step(["E1"], "E01-db-created", "隔离环境新建数据库连接并核对回执", async () => {
    await tid("create-connection-confirm-btn").click();
    await visible(tid("create-connection-success").or(tid("create-connection-error")).first(), { timeout: 60000 });
    check(await tid("create-connection-success").isVisible(), "legacy-connection-error");
  });
}

async function dbcheck() {
  const health = tid("connection-health-" + dbName);
  await navigate(["E1"], "E01-db-refreshed", connection, tid("connection-card-" + dbName));
  await step(["E1"], "E01-db-health", "复查已有连接的实际探测结果，无需重复创建", async () => {
    await visible(health.filter({ hasText: /通|偏慢|需关注/ }));
    await health.scrollIntoViewIfNeeded();
    check(!(await health.innerText()).includes("不通"), "unreachable");
  });
  const runtime = await replay("GET", "/api/admin/mcp-runtime/status");
  report.execution = runtime.execution?.status;
  check(report.execution === "ok" && !await tid("execution-runtime-notice").isVisible(), "execution-not-ready");
}

async function recover() {
  action = "dedicated-role";
  const current = await context.request.get(base + roleApi);
  if (current.status() === 404) {
    await replay("POST", "/api/admin/roles", { roleId: "apiuitest", dryRun: false,
      role: { description: "UAT apiuitest", permission_model_version: 2, allow: { tools: ["wiki_search"] } } });
  } else check(current.ok(), "role-read");
  await navigate(["E10"], "E10-split-role", grants, daily());
  if (await daily().getByRole("group", { name: "固定操作授权" }).count() === 0) {
    await button("添加固定操作授权", daily()).click();
    await label("华东", daily()).check();
    await label("业务日 · day", daily()).check();
    await label("净销售额 · net_amount", daily()).check();
  }
  const limit = daily().getByRole("spinbutton");
  const days = (await limit.inputValue()) === "3" ? 2 : 3;
  await limit.fill(String(days));
  await step(["E18"], "E18-split-preview", "拆分实例预览授权", async () => {
    await button("保存权限配置").click();
    await visible(tid("role-review-confirm"));
  });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let operationId;
  const receipt = tid("api-grant-receipt");
  const pending = tid("access-write-recovery-panel");
  await page.route("**/api/admin/access-write-status/*", async (route) => {
    await gate;
    await route.continue();
  }, { times: 1 });
  await page.route("**" + roleApi, async (route) => {
    const req = route.request();
    if (req.method() !== "PATCH") return route.continue();
    operationId = req.postDataJSON().operationId;
    if (!operationId) return route.continue();
    const start = performance.now();
    const result = await route.fetch({ maxRetries: 0, maxRedirects: 0 });
    const payload = await result.json();
    report.write = { operationId, api_ms: ms(start), status: result.status(), outcome: payload.data?.status,
      runtimeAck: payload.data?.runtimeAck, policyRev: payload.data?.policyRev, responseDropped: true };
    await route.abort("connectionclosed");
  });
  try {
    await step(["E16"], "E16-write-unknown", "真实写入后断开响应，保留操作号，禁止提前显示成功", async () => {
      await tid("role-review-confirm").click();
      await visible(pending, { timeout: 25000 });
      check(operationId && report.write?.outcome === "committed", "no-committed-write");
      check((await pending.innerText()).includes(operationId) && !await receipt.isVisible(), "premature-success");
      await pending.scrollIntoViewIfNeeded();
    });
  } finally { release(); }
  await step(["E16", "E15"], "E16-write-recovered", "按同一操作号核对后恢复，核对生效范围", async () => {
    await visible(receipt, { timeout: 18000 });
    check((await receipt.innerText()).includes("华东"), "recovery-scope");
    await receipt.scrollIntoViewIfNeeded();
  });
  const status = await replay("GET", "/api/admin/access-write-status/" + operationId);
  check(status.operationId === operationId && status.outcome === "committed" && status.runtimeAck !== false, "recovery-readback");
  const read = await replay("GET", roleApi);
  const readback = read.role.allow.api_sources;
  check(readback.length === 1 && readback[0].parameter_domains.from_date.max_days === days, "recovery-grant");
  check(report.api.filter((entry) => entry.path === roleApi && entry.method === "PATCH" && entry.action === "E16-write-unknown").length === 1,
    "duplicate-patch");
}

async function pending() {
  await navigate(["E10"], "E10-before-narrowing", grants, daily());
  const limit = daily().getByRole("spinbutton");
  check(await limit.inputValue() === "3", "expected-three-days");
  await limit.fill("2");
  await step(["E18"], "E18-narrowing", "单独预览参数收窄", async () => {
    await button("保存权限配置").click();
    await visible(tid("role-review-confirm"));
  });
  const saved = tid("api-grant-receipt");
  const waiting = tid("access-write-recovery-panel");
  await step(["E16"], "E16-saved-not-active", "运行确认尚未到达，显示已保存和原操作号", async () => {
    const [result] = await Promise.all([
      page.waitForResponse((res) => res.url().endsWith(roleApi) && res.request().method() === "PATCH", { timeout: 25000 }),
      tid("role-review-confirm").click(),
    ]);
    const payload = await result.json();
    const { operationId, status, persisted, runtimeAck, policyRev } = payload.data ?? {};
    report.write = { operationId, status, persisted, runtimeAck, policyRev, httpStatus: result.status() };
    check(payload.ok && operationId && status === "committed" && persisted && runtimeAck === false, "not-pending");
    await visible(waiting);
    const content = await waiting.innerText();
    check(content.includes("配置已保存") && content.includes(operationId) && !await saved.isVisible(), "false-success");
    await waiting.scrollIntoViewIfNeeded();
  });
  await step(["E16", "E15"], "E16-runtime-confirmed", "真实运行恢复，同版本确认后显示授权范围", async () => {
    await visible(saved, { timeout: 18000 });
    await saved.scrollIntoViewIfNeeded();
    check((await saved.innerText()).includes("华东"), "receipt-scope");
  });
  const { operationId, policyRev } = report.write;
  const status = await replay("GET", "/api/admin/access-write-status/" + operationId);
  check(status.operationId === operationId && status.outcome === "committed" && status.runtimeAck === true &&
    status.policyRev === policyRev && status.persisted, "wrong-runtime-revision");
  const read = await replay("GET", roleApi);
  check(read.role.allow.api_sources?.[0]?.parameter_domains?.from_date?.max_days === 2, "scope-not-narrowed");
  check(report.api.filter((entry) => entry.path === roleApi && entry.method === "PATCH" &&
    entry.action === "E16-saved-not-active").length === 1, "duplicate-save");
  report.runtime = { operationId, outcome: status.outcome, policyRev, runtimeAck: true, max_days: 2 };
}

async function trade() {
  // The pinned client reads the token from its own private fixture. A sibling
  // checkout can be used by setting API_UI_CLIENT to the integrated client path.
  const { call } = await import(process.env.API_UI_CLIENT ?? "./client.mjs");
  const c = load();
  const started = performance.now();
  const result = await call("apiuiagent", "data_api_run", {
    connection_id: c.connection_id, source: c.source, parameters: { from_date: "2026-12-01", to_date: "2026-12-02" },
  });
  const data = result.structuredContent;
  const proof = data?.answer_verifiability;
  report.trade = { mcp_ms: ms(started), role: "apiuitest", agent: "apiuiagent", tool: "data_api_run",
    count: data?.rows?.length, schema: proof?.schema_version,
    verified: !result.isError && proof?.schema_version === "api-1" && proof?.caliber?.scope === "华东" &&
      data?.rows?.length === 2 && data.rows[0].net_amount === "100.10" && data.rows[1].net_amount === "0.00" &&
      data.rows.every((r) => Object.keys(r).sort().join() === "day,net_amount") };
  check(report.trade.verified, "mcp-readback");
}

async function ops() {
  await navigate([], "operator-connections", connection, tid("create-connection-btn"));
  check(!await panel.count(), "operator-list-leak");
  await replay("GET", root, undefined, 403);
  await step(["E1"], "operator-new", "低权身份仅可查看数据库创建路径", async () => {
    await tid("create-connection-btn").click();
    await visible(tid("create-connection-id"));
    check(!await tid("create-connection-type").count(), "operator-api-option");
  });
  await navigate(["E10"], "operator-tools", grants, tid("role-tools-field"));
  check(!await editor.count(), "operator-grant-editor");
}

try {
  await login();
  const phases = { empty, publish, grant, trade, inspect, desktop, db, dbcheck, ops, recover, pending };
  check(Object.hasOwn(phases, phase), "unknown-phase");
  await phases[phase]();
  check(!report.faults.length, "page-error");
  report.result = "PASS";
} catch (error) {
  report.result = "FAIL";
  report.failure = { action, reason: error.publicReason ?? error.name,
    line: String(error.stack).match(/browser\.mjs:(\d+):/)?.[1] };
  if (action !== "login") {
    report.failure.screenshot = await snapshot("failure").catch(() => undefined);
  }
  console.log(report.failure);
  process.exitCode = 1;
} finally {
  report.completedAt = new Date().toISOString();
  await browser.close();
  flush();
  console.log(report.result, dir);
}
