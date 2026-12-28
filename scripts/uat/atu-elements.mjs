// Targeted ATU-E observations. Do not infer a full case verdict from a
// single element, a scheduled fault, or an HTTP 200 without its trace.
export async function observeAuditElements({ context, webui, bindings, live, parallelProbe, record }) {
  const root = webui + "/admin/audit";
  const seeded = "?view=turns&user=atu_agent_001&turnSource=reported";
  const real = "?turnId=" + encodeURIComponent(live.turnId);
  const results = [];
  const timed = async (name, elements, action) => {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.bringToFront();
    const sample = { name, elements, api: [], facts: {}, errors: 0 };
    results.push(sample);
    const track = p => {
      p.on("pageerror", () => sample.errors++);
      p.on("requestfinished", req => {
        const u = new URL(req.url());
        if (u.origin !== webui || !u.pathname.startsWith("/api/admin/audit")) return;
        const kind = u.pathname.includes("/turns/") ? "drawer" : u.searchParams.get("traceDetail") === "step"
          ? "step" : u.pathname.split("/").pop();
        sample.api.push({ kind, ms: Math.round(req.timing().responseEnd), trace: u.searchParams.get("traceSchema") === "1" });
      });
    };
    track(page);
    const t = key => page.getByTestId(key);
    const visible = key => t(key).first().isVisible();
    const text = async key => (await t(key).allInnerTexts()).join(" ");
    const open = async query => page.goto(root + query, { waitUntil: "domcontentloaded", timeout: 20000 });
    const started = performance.now();
    const parallel = parallelProbe(name).catch(() => false);
    try {
      await action({ page, t, visible, text, open, f: sample.facts, track });
      sample.focus = await page.evaluate(() => document.hasFocus());
    } catch (e) {
      sample.error = e.name;
    } finally {
      sample.browserMs = Math.round(performance.now() - started);
      sample.mcp = await parallel;
      await page.close();
      record(results);
    }
  };
  const waitList = p => p.getByTestId("audit-turns-table").waitFor();
  const rows = p => p.locator('[data-testid^="audit-turn-row-"]').evaluateAll(els => els.map(e => e.dataset.testid));
  const stable = async p => {
    await p.getByTestId("audit-trace-facets").waitFor();
    await p.getByText("正在加载计数…").first().waitFor({ state: "hidden" });
  };
  await timed("access", [1,6,10,11,17], async ({ page, open, t, visible, text, f, track }) => {
    await open(seeded);
    await waitList(page);
    await stable(page);
    f.initial = await t("audit-access-class-interactive").getAttribute("aria-pressed") === "true";
    f.hidden = /集成 5 条、探针 2 条、未分类 1 条未显示/.test(await text("audit-trace-hidden-access"));
    f.evictions = await visible("audit-trace-evictions-notice");
    f.counts = {};
    for (const [key, count] of Object.entries({ interactive:52, integration:5, probe:2, unclassified:1 })) {
      f.counts[key] = (await text("audit-trace-facet-option-accessClass-" + key)).trim().endsWith(String(count));
    }
    f.classes = [];
    for (const [key, count] of Object.entries({ integration:5, unclassified:1, all:50, interactive:50, probe:2 })) {
      const response = page.waitForResponse(r => {
        const u = new URL(r.url());
        return u.pathname === "/api/admin/audit/turns" && u.searchParams.get("accessClass") === key;
      }).catch(() => null);
      await t("audit-access-class-" + key).click();
      const r = await response;
      const data = r?.ok() ? (await r.json()).data : null;
      await page.waitForFunction(n => document.querySelectorAll('[data-testid^="audit-turn-row-"]').length === n, count);
      await stable(page);
      f.classes.push({ key, count, total: data?.total, selected: await t("audit-access-class-"+key).getAttribute("aria-pressed"),
        aligned: JSON.stringify(await rows(page)) === JSON.stringify(data?.entries.map(e => "audit-turn-row-"+e.id)) });
    }
    const other = await context.newPage();
    try {
      track(other);
      await other.goto(page.url(), { waitUntil: "domcontentloaded" });
      await waitList(other);
      f.newTab = new URL(page.url()).searchParams.get("accessClass") === "probe" &&
        JSON.stringify(await rows(page)) === JSON.stringify(await rows(other));
    } finally { await other.close(); await page.bringToFront(); }
    await t("audit-tab-calls").click();
    await t("audit-calls-table").waitFor();
    f.callsAfterSwitch = await t("audit-access-class-all").getAttribute("aria-pressed") === "true";
  });
  await timed("empty", [2,17], async ({ page, open, t, text, visible, f }) => {
    await open("");
    await waitList(page);
    await t("audit-time-preset-custom").click();
    await t("audit-since").fill("2001-01-01T00:00");
    const pending = page.waitForResponse(r => r.url().includes("audit/turns?") && r.url().includes("until=2001"));
    await t("audit-until").fill("2001-01-02T00:00");
    const result = await pending;
    f.status = result.status();
    f.total = (await result.json()).data?.total;
    await page.getByText("共 0 条", { exact:true }).first().waitFor();
    f.empty = (await text("audit-turns-table")).split("\n").at(-1)?.slice(-40);
    f.adjustTime = /调整时间/.test(await page.locator("body").innerText());
    f.noNotice = !(await visible("audit-trace-completeness"));
  });
  for (const view of ["turns", "calls"]) await timed("zero-" + view, [5,10], async ({ open, t, visible, text, f }) => {
    await open("?view="+view+"&user=atu_v043_absent_9ec3");
    await t("audit-"+view+"-table").waitFor();
    f.noMatch = (await text("audit-"+view+"-table")).split("\n").at(-1)?.slice(-42);
    f.clear = await visible("audit-clear-filters");
    f.defaultClass = await t("audit-access-class-"+(view==="calls"?"all":"interactive")).getAttribute("aria-pressed");
  });
  await timed("shapes", [12], async ({ page, open, t, f }) => {
    await open(seeded);
    await waitList(page);
    f.shapes=[];
    for(const key of ["fail_then_ok","all_failed","budget_stop","truncated_delivery"]){
      const pending=page.waitForResponse(r=>r.url().includes("audit/turns?") && r.url().includes(key));
      await t("audit-shape-"+key).click();
      const r=await pending;
      const data=(await r.json()).data;
      await page.waitForFunction(n=>document.querySelectorAll('[data-testid^="audit-turn-row-"]').length===n,data.entries.length);
      const list=await rows(page);
      f.shapes.push({key,status:r.status(),count:list.length,total:data.total,
        selected:await t("audit-shape-filters").locator('[aria-pressed="true"]').count(),
        aligned:JSON.stringify(list)===JSON.stringify(data.entries.map(e=>"audit-turn-row-"+e.id)),
        tags:data.entries.every(e=>e.trace?.resultShapes?.includes(key)),multiple:data.entries.some(e=>e.trace?.resultShapes?.length>1)});
    }
  });
  let drawerStep;
  const comparable = async scope => Promise.all(["sql","attempts","output-summary"].map(k =>
    scope.getByTestId("trace-step-"+k).first().innerText()));
  await timed("drawer", [8,9,14,15,19,20], async ({ page, open, t, text, visible, f }) => {
    const response = page.waitForResponse(r => r.url().includes("/audit/turns/"));
    await open(real);
    const r = await response;
    f.traceParam = new URL(r.url()).searchParams.getAll("traceSchema").join(",") === "1";
    f.traceReturned = (await r.json()).data?.trace?.schema_version === 1;
    await t("audit-turn-call-row-"+live.id).click();
    const scope=t("trace-step-view-"+live.id).first();
    await scope.waitFor();
    f.direct = /临时显示全部接入类别/.test(await text("audit-direct-link-notice"));
    f.question = (await text("audit-turn-question-text")).includes(live.question);
    f.chain = await visible("audit-turn-chain-card");
    f.inquiryId = (await text("audit-turn-meta-card")).includes(String(live.inquiryNo)) && !!live.inquiryNo;
    drawerStep = await comparable(scope);
    f.sql = drawerStep[0].includes(live.sql.trim()) && !!live.sql.trim();
    f.sqlSent = await visible("trace-step-sql-sent");
    f.sqlExecuted = await visible("trace-step-sql-exec");
    f.copySecondary = (await t("trace-step-sql-copy").first().getAttribute("class"))?.includes("secondary");
    f.noExecute = (await scope.getByRole("button",{name:/执行|运行/}).count()) === 0;
    f.headerPrimary = await page.locator("header .pl-btn--primary").count();
    f.output = /列名与类型/.test(drawerStep[2]) && /返回行数 4/.test(drawerStep[2]) && /截断/.test(drawerStep[2]) && /字节数 \d+/.test(drawerStep[2]);
    f.delivery = /交付终态/.test(await text("trace-step-output"));
    f.attempt = /目标 KTX/.test(drawerStep[1]) && /发出时间 \d+/.test(drawerStep[1]) && /结果 sent/.test(drawerStep[1]);
  });
  await timed("event", [16,19], async ({ page, open, t, text, f }) => {
    await open("?eventId="+live.id+"&user=atu_agent_001");
    const card=t("audit-direct-event-card");
    const step=card.getByTestId("trace-step-view-"+live.id);
    await step.waitFor();
    f.same = !!drawerStep && JSON.stringify(await comparable(step))===JSON.stringify(drawerStep);
    f.message = /临时显示全部接入类别/.test(await text("audit-direct-link-notice"));
    f.excluded = await t("audit-direct-link-excluded").isVisible();
    await t("audit-direct-event-open-turn").click();
    await t("audit-turn-call-row-"+live.id).waitFor();
    f.belongs = (await text("audit-turn-correlation-key")).includes(live.turnId);
  });
  await timed("missing", [19], async ({open,t,f}) => {
    await open("?eventId=2000000000");
    await t("audit-direct-link-expired").waitFor();
    f.notice=true;
  });
  await timed("chain", [13], async ({ page, open, t, text, visible, f }) => {
    const link = id => "?turnId="+bindings[id].turnIds[0];
    await open(link("FU-CHAIN-02"));
    await t("audit-turn-meta-card").waitFor();
    f.previous=await visible("audit-turn-previous-jump");
    f.next=await page.locator('[data-testid^="audit-turn-next-jump-"]').count();
    if(f.previous){
      await t("audit-turn-previous-jump").click();
      await t("audit-turn-correlation-key").filter({hasText:bindings["FU-CHAIN-01"].turnIds[0]}).waitFor();
      f.jump=true;
    }
    await open(link("FU-EXPIRED"));
    await t("audit-turn-meta-card").waitFor();
    f.expired=/过期/.test(await text("audit-turn-chain-previous")) && !(await visible("audit-turn-previous-jump"));
  });
  // Browser-only transport faults. Success data always comes from Lucy.
  const fault = route => route.fulfill({ status:503, json:{ ok:false, error:{ code:"ATU_TEST_FAILURE", message:"隔离测试读取失败" } } });
  await timed("delay", [3], async ({ page, open, t, f }) => {
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    let first, late = 0;
    await page.route("**/api/admin/audit/**", async route => {
      const u = new URL(route.request().url());
      if (u.pathname.endsWith("/turns")) await sleep(1250);
      else if (u.pathname.includes("/turns/")) await sleep(1450);
      else if (u.pathname.endsWith("/facets")) {
        first ??= u.searchParams.get("readToken");
        if (first && first === u.searchParams.get("readToken")) {
          await sleep(2300);
          late++;
        }
      }
      await route.continue().catch(() => {});
    });
    await open(seeded);
    f.list = await page.getByText(/正在加载问询记录/).first().isVisible();
    await waitList(page);
    await page.getByText("正在加载计数…").first().waitFor();
    f.interactive = await t("audit-access-class-probe").isEnabled();
    await t("audit-access-class-probe").click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="audit-turn-row-"]').length === 2);
    await stable(page);
    await page.waitForTimeout(2500);
    f.oldPending = late;
    f.after = (await rows(page)).length;
    f.active = await t("audit-access-class-probe").getAttribute("aria-pressed");
    await t("audit-turns-table").locator("tbody tr").first().click();
    await page.getByText(/正在加载问询详情/).first().waitFor();
    await t("audit-turn-meta-card").waitFor();
    f.drawer = true;
  });
  await timed("listFailure", [4], async ({page,open,t,visible,f})=>{
    let calls=0;
    await page.route("**/api/admin/audit/turns?*", route=>{ calls++;return fault(route); });
    await open(seeded+"&accessClass=probe");
    await t("audit-access-class-probe").waitFor();
    await page.waitForTimeout(3600);
    f.intercepted=calls;
    f.filter=await t("audit-access-class-probe").getAttribute("aria-pressed");
    f.error=/隔离测试读取失败|读取失败|请求失败|加载失败/.test(await page.locator("body").innerText());
    f.retry=await page.getByRole("button",{name:/重试/}).first().isVisible();
    f.grid=await visible("audit-turns-table");
  });
  await timed("facetAndStepFailure", [4,7], async ({page,open,t,visible,f})=>{
    let facets=0,steps=0;
    await page.route("**/api/admin/audit**", route=>{
      const u=new URL(route.request().url());
      if(u.pathname.endsWith("/facets") && u.searchParams.get("facet")==="accessClass"){ facets++;return fault(route); }
      if(u.searchParams.get("traceDetail")==="step"){ steps++;return fault(route); }
      return route.continue();
    });
    await open(seeded);
    await waitList(page);
    await stable(page);
    f.unavailable=await visible("audit-trace-facet-unavailable-accessClass");
    f.siblings=await page.locator('[data-testid^="audit-trace-facet-option-"]').count();
    f.rows=(await rows(page)).length;
    f.faults=facets;
    await open(real);
    await t("audit-turn-call-row-"+live.id).click();
    await page.waitForTimeout(900);
    f.stepErrors=steps;
    f.local=await visible("trace-step-error-"+live.id);
    f.drawer=await visible("audit-turn-meta-card");
  });
  await timed("legacy", [7,15], async ({open,t,visible,f})=>{
    const b=bindings["STEP-LEGACY"];
    await open("?turnId="+b.turnIds[0]);
    await t("audit-turn-call-row-"+b.calls[0].id).click();
    await t("trace-step-view-"+b.calls[0].id).first().waitFor();
    f.legacy=await visible("trace-step-legacy-badge");
  });
  await timed("export", [8,18], async ({page,open,t,visible,f})=>{
    await open("?view=calls&user=atu_agent_001");
    await t("audit-calls-table").waitFor();
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/admin/audit/export");
    const download=page.waitForEvent("download");
    await t("audit-export-current").click();
    const [r,file]=await Promise.all([response,download]);
    f.status=r.status();
    f.download=!(await file.failure());
    await file.delete();
    f.more=await visible("audit-export-next-page");
    f.large=await visible("audit-export-large-file-note");
    f.secondary=(await t("audit-export-current").getAttribute("class"))?.includes("secondary");
  });
  return results;
}
