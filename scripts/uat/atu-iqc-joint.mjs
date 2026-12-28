// IQC-10 × ATU-01/02/03. Sub-assertions only. The caller owns isolated data,
// authentication and cleanup. Never persist cookies, read tokens or payloads.
import { isDeepStrictEqual as equal } from "node:util";

export function checkProbeWatermark(before, pinned, fresh, turn, appendId) {
  const counts = { ...before.counts, interactive: before.counts.interactive - 1, probe: before.counts.probe + 1 };
  return before.classes[turn] === "interactive"
    && equal(before, pinned) && equal(before.counts, before.facets)
    && before.maxCallId < appendId && fresh.maxCallId >= appendId
    && fresh.total === before.total && equal(fresh.classes, { ...before.classes, [turn]: "probe" })
    && equal(fresh.counts, counts) && equal(fresh.facets, counts);
}

export async function runJointTraceChecks({ bindings, since, get, begin, appendProbe, readBase }) {
  const checks = [];
  const check = (name, ok, observed) => checks.push({ name, ok: Boolean(ok), observed });
  const base = { user: "atu_agent_001", since, source: "reported", traceSchema: 1, accessClass: "all" };
  const turnId = id => bindings[id].turnIds[0];

  const legacy = turnId("SRC-LEGACY-01");
  const expectedIds = Object.values(bindings).flatMap(b => b.turnIds ?? []).sort();
  const byValue = rows => Object.fromEntries(rows.map(({value,count}) => [value,count]));

  async function turns(query, ids, pinned, barrier) {
    const entries = [];
    let params = pinned;
    let first;
    do {
      const page = await get("/turns", { ...(params ?? query), offset: entries.length, limit: 11 });
      const trace = page.traceRead;
      if (trace?.schema_version !== 1 || !trace.readToken) throw new Error("trace_read_missing");
      first ??= page;
      params ??= { ...trace.filters, traceSchema: 1, readToken: trace.readToken };
      if (page.total !== first.total || trace.readToken !== params.readToken
        || !equal(trace.hiddenCounts, first.traceRead.hiddenCounts)
        || !equal(trace.watermark, first.traceRead.watermark)) throw new Error("page_watermark_mismatch");
      if (!page.entries.length && entries.length < page.total) throw new Error("missing_page");
      entries.push(...page.entries);
      if (entries.length > ids.length) throw new Error("unexpected_fixture_population");
    } while (entries.length < first.total);
    const classes = Object.fromEntries(entries.map(e => [e.id, e.trace.accessClass]));
    if (!equal(Object.keys(classes).sort(), ids) || entries.length !== ids.length) {
      throw new Error("duplicate_or_missing_turn");
    }
    // Wm-A requires the new operation strictly between list and facet.
    if (barrier) await barrier();
    const facet = await get("/facets", { ...params, view: "turns", facet: "accessClass" });
    if (facet.status !== "ready" || facet.readToken !== params.readToken) throw new Error("facets_unavailable");
    return { params, snapshot: { classes, total: first.total, counts: first.traceRead.hiddenCounts,
      facets: byValue(facet.values), maxCallId: first.traceRead.watermark.maxCallId } };
  }

  const { snapshot: population } = await turns(base, expectedIds);
  const legacyBase = await readBase(legacy);
  check("legacy_null_and_paged_counts", legacyBase === null && population.classes[legacy] === "unclassified"
    && equal(population.counts, population.facets), { legacyBase, total: population.total });
  const calls = await get("", { traceSchema: 1, user: base.user, since, includeAuthFailures: 0, limit: 200 });
  const classes = new Map(calls.entries.map(e => [e.id, e.trace.accessClass]));
  const src = Object.entries(bindings).filter(([id]) => id.startsWith("SRC-"));
  check("src_call_and_turn_classes", src.length === 15 && src.every(([id, b]) => {
    const cls = id.includes("LEGACY") ? "unclassified" : id.startsWith("SRC-G") ? "integration"
      : /^SRC-(P|MIX)/.test(id) ? "probe" : "interactive";
    return b.calls.length === (id.includes("LEGACY") ? 0 : cls === "integration" ? 30 : 1)
      && b.calls.every(c => classes.get(c.id) === cls)
      && b.turnIds.every(t => population.classes[t] === cls);
  }), { count: calls.total, hiddenCounts: population.counts, facets: population.facets });
  const shapes = { fail_then_ok: ["01"], all_failed: ["02", "05", "06"], budget_stop: ["03"] };
  for (const [shape, keys] of Object.entries(shapes)) {
    const expected = keys.flatMap(key => ["A","B"].map(side => turnId(`SH-${key}-${side}`))).sort();
    // STEP also shares this population. Its two denied and one error-only
    // sequences have the same contract as SH-05/06.
    if (shape === "all_failed") {
      expected.push(...["STEP-DIRECT", "STEP-DENIED", "STEP-DBFAIL"].map(turnId));
      expected.sort();
    }
    const result = await get("/turns", { ...base, shape, limit: 100 });
    const ids = result.entries.map(e => e.id).sort();
    check(shape, result.total === expected.length && equal(ids, expected), { total: result.total, expected: expected.length });
  }
  const { turn, query } = await begin();
  const original = await readBase(turn);
  let appendId;
  const { snapshot: before, params } = await turns(query, [turn], null, async () => {
    appendId = await appendProbe(turn);
  });
  const { snapshot: pinned } = await turns(query, [turn], params);
  const { snapshot: fresh } = await turns(query, [turn]);
  const current = await readBase(turn);
  check("immutable_base", original === "interactive" && current === original, { original, current });
  check("probe_append_pinned_and_refresh", checkProbeWatermark(before, pinned, fresh, turn, appendId),
    { before: before.counts, pinned: pinned.counts, fresh: fresh.counts, freshFacets: fresh.facets,
      total: fresh.total, maxCallIds: [before.maxCallId, pinned.maxCallId, fresh.maxCallId], appendId });
  return checks;
}

// The load generator and the IQC driver can have different run IDs. Bind to
// the ATU seed receipt and the actual isolated Compose target before login.
export async function createJointTrace(ctx, seedDir, adminFile) {
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { dockerInspect } = await import("./iqc-driver-lib.mjs");
  const { sha256Hex } = await import("./atu-fixtures.mjs");
  const read = name => readFile(join(seedDir, name), "utf8");
  const receipt = JSON.parse(await read("seed-receipt.json"));
  const raw = await read("object-bindings.json");
  const data = JSON.parse(raw);
  const project = ctx.manifest.environment.projectName;
  if (receipt.slot !== "ATU-v043" || !receipt.runId || receipt.runId !== data.runId
    || receipt.objectBindingsSha256 !== sha256Hex(raw) || data.composeProject !== project
    || !data.bindings?.["SRC-I-01"]?.turnIds?.length || !Number.isFinite(Date.parse(data.since))) {
    throw new Error("joint_seed_binding_mismatch");
  }
  const target = dockerInspect(ctx.lucyContainer);
  const ports = target.NetworkSettings.Ports["5174/tcp"] ?? [];
  if (target.Config.Labels["com.docker.compose.project"] !== project
    || target.Config.Labels["com.docker.compose.service"] !== "lucy"
    || !ports.some(p => p.HostIp === "127.0.0.1" && ctx.webuiUrl === "http://127.0.0.1:" + p.HostPort)) {
    throw new Error("joint_target_mismatch");
  }
  const login = await fetch(ctx.webuiUrl + "/api/auth/login", {
    method: "POST", redirect: "error", headers: { "content-type": "application/json" },
    body: await readFile(adminFile, "utf8")
  });
  const cookie = login.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
  if (!login.ok || !cookie) throw new Error("joint_reader_login_failed");
  return {
    runId: data.runId, objectBindingsSha256: receipt.objectBindingsSha256, bindings: data.bindings, since: data.since,
    async get(path, query) {
      const url = ctx.webuiUrl + "/api/admin/audit" + path + "?" + new URLSearchParams(query);
      const r = await fetch(url, { headers: { cookie }, redirect: "error" });
      if (!r.ok) throw new Error("joint_audit_http_" + r.status);
      return (await r.json()).data;
    }
  };
}

/** Distinguish a stale read from a missing anchor. Never turn a conflict into a pass. */
export function checkPagingWindow({ first, second, expected, total, firstGeneration, currentGeneration, code, sent, pinned }) {
  if (code === 400 && !sent) return "missing_anchor";
  if (code === 409) {
    return sent && pinned && Number.isSafeInteger(firstGeneration) && Number.isSafeInteger(currentGeneration)
      && currentGeneration > firstGeneration ? "membership_changed" : "unexpected_conflict";
  }
  if (code !== 200 || !first?.length || !second?.length) return "mismatch";
  const ids = [...first, ...second];
  return sent && pinned && firstGeneration === currentGeneration
    && Number.isSafeInteger(firstGeneration)
    && ids.length === total && new Set(ids).size === total && equal(ids.sort(), [...expected].sort())
    ? "complete" : "mismatch";
}
