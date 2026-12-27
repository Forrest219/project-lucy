import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Run only in the ephemeral SQLite demo whose identity is checked by run.mjs.
export async function ownerDelegation({ run, open, observed, account, ensureRole, createAgent, mcp, ask, truth, report, step }) {
  const role = "manager_" + run, actor = "delegated_" + run, target = "consumer_" + run;
  const reader = "limited_" + run, tool = "gov_agent_apply";
  step("prepare explicit grants");
  step("owner grants a single action on a blank role");
  const editor = await open("/admin/roles/new", "授权角色标识");
  await editor.locator("#role-id-input").fill(role);
  await editor.locator("summary").filter({ hasText: "配置助手任务" }).click();
  await editor.getByLabel("受托变更 · 停用或启用助手").check();
  await editor.getByRole("button", { name: "清空业务工具" }).click();
  await editor.locator("#role-id-input").fill("invalid.role");
  const invalidStart = performance.now();
  await editor.getByRole("button", { name: "保存权限配置" }).click();
  await editor.getByText(/角色标识必须匹配/).first().waitFor();
  assert(await editor.getByLabel("受托变更 · 停用或启用助手").isChecked());
  await observed(editor, "invalid role kept draft", invalidStart);
  await editor.locator("#role-id-input").fill(role);
  const start = performance.now();
  await editor.getByRole("button", { name: "保存权限配置" }).click();
  const confirmRole = editor.getByTestId("role-review-confirm");
  await confirmRole.waitFor();
  await editor.getByText("新增 受托变更 · 停用或启用助手", { exact: true }).waitFor();
  await observed(editor, "role preview", start);
  const commitRole = editor.waitForResponse(r => r.url().endsWith("/api/admin/roles") &&
    r.request().method() === "POST" && r.request().postDataJSON().dryRun === false);
  const saving = performance.now();
  await confirmRole.click();
  const saved = await commitRole;
  assert.equal(saved.status(), 200);
  const allow = saved.request().postDataJSON().role.allow;
  assert.deepEqual(allow, {ops:[{ tools:[tool], asset_kinds:["governance"], actions:["toggle"] }]});
  await confirmRole.waitFor({ state: "hidden" });
  await observed(editor, "role saved", saving);
  await editor.close();
  await ensureRole(reader, { permission_model_version: 2, allow: {
    connections: ["sqlite-demo"], tableSelectors: [{ connection: "sqlite-demo", schema: "main", names: ["orders"], row_access: "all" }],
    tools: ["data_query_run", "data_schema_get", "data_catalog_list", "data_session_begin"]
  } });
  await createAgent(actor, [role]);
  await createAgent(target, [reader]);
  const delegate = await mcp(actor), consumer = await mcp(target);
  const toggle = { action: "toggle", target_id: target, enabled: false };
  const invoke = async (params, ok, label) => {
    step(label);
    const start = performance.now(), result = await delegate.call(tool, params);
    const reason = result.data?.code ?? result.data?.reason;
    report.checks.push({ label, ok: !result.isError, reason, ms: Math.round(performance.now() - start) });
    assert.equal(result.isError, !ok, label + " " + reason);
    if (!ok) assert(!result.transportError && reason && !result.data.plan_id);
    return result.data;
  };
  assert((await delegate.listTools()).includes(tool));
  assert(!(await consumer.listTools()).includes(tool));
  await ask(consumer, truth[0], "original question");
  await invoke(toggle, false, "role without delegation");
  step("owner opens account management");
  const page = await open();
  const panel = page.getByRole("region", { name: "职责与委托" });
  const tasks = panel.getByLabel("工作任务");
  const preview = panel.getByRole("button", { name: "预演委托" });
  await panel.getByText("委托助手 · 按任务和范围授权", { exact: true }).click();
  await tasks.selectOption({ label: "受托变更 · 修改授权角色" });
  await panel.getByLabel("目标范围").fill(reader);
  await panel.getByLabel("连接标识").fill("sqlite-demo");
  await panel.getByPlaceholder("main.orders").fill("main.orders");
  await panel.getByLabel("工具标识").fill("data_query_run");
  await panel.getByRole("button", { name: "增加一行" }).click();
  await panel.getByText("请填写每行的全部字段", { exact: false }).waitFor();
  await panel.getByRole("button", { name: "移除此行" }).first().click();
  await tasks.selectOption({ label: "受托变更 · 收窄个人行限制" });
  assert.equal(await panel.getByLabel("连接标识").inputValue(), "");
  await panel.getByLabel("允许值").fill("East");
  await tasks.selectOption({ label: "受托变更 · 停用或启用助手" });
  assert.equal(await panel.getByLabel("目标范围").inputValue(), "");
  await panel.getByLabel("目标范围").fill(actor);
  await panel.getByLabel("全部现有及候选授权角色标识").fill(reader);
  await panel.getByLabel("受托助手标识").fill(actor);
  await panel.getByText("受托助手不能变更自身", { exact: false }).waitFor();
  await panel.getByLabel("核验受托关系").selectOption("unbound");
  const date = new Date(Date.now() + 30 * 60000);
  await panel.getByLabel("有效期至").fill(new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
  assert(await preview.isDisabled());
  await panel.getByLabel("目标范围").fill(target);
  const confirm = page.getByRole("button", { name: "确认提交", exact: true });
  const checkDialog = async (kind, button, keys = [actor, target, reader, "停用或启用助手"]) => {
    step(kind + " preview");
    const t = performance.now();
    await button.click();
    await confirm.waitFor();
    await observed(page, kind + " preview", t);
    const summary = await page.getByRole("dialog").innerText();
    for (const key of keys) assert(summary.includes(key), "missing impact " + key);
    step(kind + " commit");
    const start = performance.now();
    const response = page.waitForResponse(r => r.url().endsWith("/mcp-delegations/" + kind + "/commit"));
    await confirm.click();
    const result = await (await response).json();
    assert(result.ok && result.data.phase === "active", result.error?.code);
    await panel.getByText(result.data.operation_id, { exact: false }).waitFor();
    await observed(page, kind + " active", start);
  };
  await checkDialog("create", preview);
  const active = p => p.mcp_delegations.filter(d => d.status === "active" && d.delegate_agent_id === actor);
  const grants = active(await account());
  assert.equal(grants.length, 1);
  assert.deepEqual(grants[0].capabilities, [{ capability_id: tool, action: "toggle", view: "change" }]);
  assert.deepEqual(grants[0].scope, { agent_ids: [target], role_ids: [reader], object_keys: [target], allowed_row_policy_templates: [] });
  await invoke({ ...toggle, target_id: "full_du" }, false, "outside target");
  const plan = await invoke(toggle, true, "delegated preview");
  assert(plan.plan_id && plan.confirm_digest);
  await checkDialog("revoke", panel.getByRole("button", { name: "撤销委托" }));
  assert.equal(active(await account()).length, 0);
  await invoke({ ...toggle, plan_id: plan.plan_id, confirm_digest: plan.confirm_digest,
    idempotency_key: randomUUID(), dry_run: false }, false, "revoked before confirmation");
  await ask(consumer, truth[0], "same identity after withdrawal");
  // C2 uses distinct principals. The owner never lends the writer a cookie.
  const writer = "writer_" + run, manager = "editor_" + run;
  const buyer = "buyer_" + run, sales = "sales_" + run;
  const source = "sqlite-demo";
  const narrow = (name, tool) => ({ permission_model_version: 2, allow: { connections: [source],
    tableSelectors: [{connection:source, schema:"main", names:[name], row_access:"all"}], tools:[tool] } });
  await ensureRole(manager, { allow: {ops:[{tools:["gov_role_apply"],asset_kinds:["governance"],actions:["update"]}]} });
  await ensureRole(sales, narrow("people", "data_schema_get"));
  await createAgent(writer, [manager]);
  await createAgent(buyer, [sales]);
  const edit = await mcp(writer), read = await mcp(buyer);
  await ask(read, null, "C2 before grant");
  step("C2 owner delegation");
  await tasks.selectOption({ label: "受托变更 · 修改授权角色" });
  await panel.getByLabel("目标范围").fill(sales);
  await panel.getByLabel("全部受影响的助手标识").fill(buyer);
  for (const [i, name, operation] of [[0,"people","data_schema_get"],[1,"orders","data_query_run"]]) {
    if (i) await panel.getByRole("button", { name: "增加一行" }).click();
    await panel.getByLabel("连接标识").nth(i).fill(source);
    await panel.getByPlaceholder("main.orders").nth(i).fill("main." + name);
    await panel.getByLabel("工具标识").nth(i).fill(operation);
  }
  await panel.getByLabel("受托助手标识").fill(writer);
  await panel.getByLabel("核验受托关系").selectOption("unbound");
  await panel.getByLabel("有效期至").fill(new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16));
  const keys = [writer, sales, buyer, "修改授权角色", "main.orders","data_query_run"];
  await checkDialog("create", preview, keys);
  const change = {action:"update", target_id:sales, role:narrow("orders","data_query_run")};
  step("C2 preview and commit");
  const reviewed = await edit.call("gov_role_apply", change);
  assert(!reviewed.isError, reviewed.data?.code ?? reviewed.data?.reason);
  const {plan_id, confirm_digest, per_target} = reviewed.data;
  assert.deepEqual(per_target[0].after.affected_agent_ids, [buyer]);
  const applied = await edit.call("lucy_ops_role_apply", {...change, plan_id, confirm_digest,
    dry_run:false, idempotency_key:randomUUID()});
  assert(!applied.isError && applied.data.runtimeAck && applied.data.operation_state==="succeeded",
    applied.data?.reason ?? applied.data?.code);
  await ask(read, truth[0], "C2 same identity after write");
  await checkDialog("revoke", panel.getByRole("button", { name:"撤销委托" }), keys);
  const blocked = await edit.call("gov_role_apply", {...change, role:narrow("people","data_schema_get")});
  assert(blocked.isError && !blocked.transportError && !blocked.data?.plan_id);
  report.checks.push({label:"C2 after withdrawal",reason:blocked.data?.reason ?? blocked.data?.code});
  await ask(read, truth[0], "C2 after writer withdrawal");
}
