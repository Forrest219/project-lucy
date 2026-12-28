// ATU-02/03 Wm-F. Delay dispatch at the real list → facets boundary. Never
// fabricate a response, change the request or persist the read token.
export async function observeRebuildConflicts({ page, webui, user, rebuild, parallelProbe }) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const report = { lists: [], facets: [], changes: [], probes: [] };
  const rows = '[data-testid^="audit-turn-row-"]';
  const focused = () => page.evaluate(() => document.visibilityState === "visible" && document.hasFocus());
  const tokens = new Map();
  const rounds = new Map();
  const pattern = webui + "/api/admin/audit/facets?*";
  const dispatch = async route => {
    const token = new URL(route.request().url()).searchParams.get("readToken");
    if (token && !rounds.has(token) && rounds.size < 2) {
      const index = rounds.size;
      const change = rebuild(index).then(value => { report.changes[index] = value; });
      rounds.set(token, change);
    }
    try {
      await rounds.get(token);
    } catch {
      report.barrierFailed = true;
    } finally {
      await route.continue();
    }
  };
  const pending = [];
  async function record(response) {
    const url = new URL(response.url());
    const list = url.pathname === "/api/admin/audit/turns";
    if (url.origin !== webui || (!list && url.pathname !== "/api/admin/audit/facets")) return;
    const q = url.searchParams;
    const item = { atMs: elapsed(), status: response.status() };
    (list ? report.lists : report.facets).push(item);
    await response.finished();
    item.apiMs = Math.round(response.request().timing().responseEnd);
    const body = await response.json();
    const trace = body.data?.traceRead;
    const token = list ? trace?.readToken : q.get("readToken");
    if (!tokens.has(token)) tokens.set(token, tokens.size + 1);
    item.round = token ? tokens.get(token) : null;
    if (list) {
      item.sameFilter = q.get("user") === user && q.get("source") === "inferred" && q.get("accessClass") === "all";
      item.generation = trace?.watermark?.membershipGeneration;
      item.total = body.data?.total;
    } else {
      item.facet = q.get("facet");
      item.error = body.error?.code;
    }
  }
  const handle = r => pending.push(record(r).catch(() => { report.incomplete = true; }));
  await page.bringToFront();
  await page.route(pattern, dispatch);
  page.on("response", handle);
  try {
    report.focus = await focused();
    const probe = parallelProbe("conflict");
    await page.goto(webui + "/admin/audit?view=turns&range=7d&turnSource=inferred&accessClass=all&user=" + encodeURIComponent(user),
      { waitUntil: "domcontentloaded" });
    await page.getByTestId("audit-trace-facets-stale").waitFor({ timeout: 30000 });
    report.staleMs = elapsed();
    report.probes.push(await probe);
    const manual = page.getByTestId("audit-trace-facets-manual-refresh");
    report.offered = await manual.isVisible();
    const visible = () => page.locator(rows).evaluateAll(nodes => nodes.map(n => n.dataset.testid));
    const before = await visible();
    // Cover at least one complete 30s list polling interval. A later
    // successful refresh must not hide an extra automatic request.
    await page.waitForTimeout(32000);
    const after = await visible();
    report.heldMs = elapsed() - report.staleMs;
    report.held = before.length > 0 && JSON.stringify(before) === JSON.stringify(after);
    report.beforeManual = report.lists.length;
    report.stillOffered = await manual.isVisible();
    report.focusHeld = await focused();
    if (report.stillOffered) {
      const begin = performance.now();
      const response = page.waitForResponse(r => new URL(r.url()).pathname === "/api/admin/audit/turns");
      const control = parallelProbe("manual");
      await manual.click({ timeout: 3000 });
      const { data } = await (await response).json();
      await page.waitForFunction(({ rows, ids }) => {
        const actual = Array.from(document.querySelectorAll(rows), n => n.dataset.testid);
        return ids.length && ids.length === actual.length && ids.every((id, i) => actual[i] === "audit-turn-row-" + id);
      }, { rows, ids: data.entries.map(e => e.id) }, { timeout: 5000 });
      report.manualMs = Math.round(performance.now() - begin);
      report.probes.push(await control);
      await page.waitForLoadState("networkidle", { timeout: 5000 });
    }
    report.focusEnd = await focused();
  } catch (error) {
    report.error = error.name;
  } finally {
    page.off("response", handle);
    await page.unroute(pattern, dispatch);
    await Promise.allSettled([...rounds.values(), ...pending]);
  }
  return report;
}

// This checks the two-conflict sequence only. A separate legacy-list
// control is necessary for the full ATU-02 fallback contract.
export function judgeRebuildConflicts(r) {
  if (r.barrierFailed || r.incomplete || r.changes.length !== 2 || ![0, 1].every(index => {
    const change = r.changes[index];
    const list = r.lists[index];
    return change?.before && change.after && list?.status === 200 && list.sameFilter && list.total > 0
      && Number.isInteger(list.round) && list.round > 0 && (index === 0 || list.round !== r.lists[0].round)
      && list.generation === change.before.generation && list.total === change.before.total
      && change.after.generation > change.before.generation && change.after.total !== change.before.total
      && r.facets.some(f => f.round === list.round && f.status === 409 && f.error === "AUDIT_READ_VIEW_INVALIDATED");
  })) return "unproven_conflict";
  if (!r.focus || !r.focusHeld || !r.focusEnd || !(r.heldMs >= 30000)) return "insufficient_observation";
  if (r.beforeManual > 2) return "extra_automatic_refresh";
  if (r.beforeManual !== 2 || !r.offered || !r.stillOffered || !r.held) return "list_not_preserved";
  if (r.mcpCalls !== 2 || r.probes.length !== 2 || !r.probes.every(Boolean)) return "control_failed";
  const fresh = r.lists[2];
  if (r.error || r.lists.length !== 3 || !(r.manualMs > 0) || fresh.status !== 200 || !fresh.sameFilter
    || !Number.isInteger(fresh.round) || fresh.round <= 0 || !Number.isInteger(fresh.generation)
    || fresh.total !== r.changes[1].after.total || fresh.generation < r.changes[1].after.generation
    || new Set(r.lists.map(l => l.round)).size !== 3
    || !r.facets.some(f => f.round === fresh.round && f.status === 200)) return "manual_recovery_failed";
  return "complete";
}
