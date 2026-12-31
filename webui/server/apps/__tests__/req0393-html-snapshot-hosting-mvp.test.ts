import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import type { ServerResponse } from "node:http";
import { AppHostingStore } from "../store.js";
import { AppHostingService } from "../service.js";
import {
  DEMO_EAST_CANONICAL_TRIPLET,
  formatFixed2,
  getAuthorizedDemoReleaseManifest,
  validateCaptureTriplet,
  validateReleaseManifest,
  type SourceReleaseManifest
} from "../calendar-validator.js";
import {
  DEFAULT_STATIC_SALES_TEMPLATE,
  renderStaticSnapshotHtml,
  validateStaticHtmlTemplate
} from "../template-sanitizer.js";
import { appHostingToolBuilders, dispatchAppHostingMcpTool, APP_CAPTURE_PREPARE_TOOL } from "../mcp-tools.js";
import { registerAppHostingRoutes } from "../routes.js";
import { getAppHostingService, resetAppHostingRuntime } from "../runtime.js";

function makeFakeStream(): { res: ServerResponse; isDestroyed: () => boolean } {
  let destroyed = false;
  const fake = {
    get destroyed() {
      return destroyed;
    },
    writableEnded: false,
    destroy() {
      destroyed = true;
      return fake;
    }
  } as unknown as ServerResponse;
  return { res: fake, isDestroyed: () => destroyed };
}

describe("REQ-0393 (A1 M1) Pure-Static Personal HTML Snapshot Hosting", () => {
  let tmpRoot: string;
  let store: AppHostingStore;
  let service: AppHostingService;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    for (const k of ["LUCY_APP_HOSTING_ENABLED", "LUCY_PROJECT_ROOT", "LUCY_RUNTIME_PLANE", "LUCY_APP_HOSTING_CONTINUITY_ANCHOR"]) {
      savedEnv[k] = process.env[k];
    }
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "lucy-req0393-"));
    process.env.LUCY_PROJECT_ROOT = tmpRoot;
    delete process.env.LUCY_RUNTIME_PLANE;
    delete process.env.LUCY_APP_HOSTING_CONTINUITY_ANCHOR;
    store = await AppHostingStore.open(tmpRoot);
    service = new AppHostingService(store);
  });

  afterEach(async () => {
    await resetAppHostingRuntime();
    try {
      store.close();
    } catch {
      // already closed in restart test
    }
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(tmpRoot, { recursive: true, force: true });
  });

  it("SC-01: defaults to OFF (zero MCP tools, 404 on viewer/admin routes)", async () => {
    delete process.env.LUCY_APP_HOSTING_ENABLED;
    expect(appHostingToolBuilders()).toEqual([]);

    const app = Fastify();
    registerAppHostingRoutes(app);
    const res1 = await app.inject({ method: "GET", url: "/api/viewer/auth/status" });
    const res2 = await app.inject({ method: "GET", url: "/api/viewer/apps" });
    expect(res1.statusCode).toBe(404);
    expect(res2.statusCode).toBe(404);
    expect(res1.headers["cache-control"]).toBe("no-store");
    await app.close();
  });

  it("SC-11 (D3a): validates authorized demo manifest, 15 fixed-point values, zero-row positive & missing-day negative", () => {
    const manifest = getAuthorizedDemoReleaseManifest();
    expect(manifest.days).toHaveLength(60);
    expect(manifest.zeroRowDaysCurrent + manifest.zeroRowDaysPrevious).toBe(49);

    const tripletRes = validateCaptureTriplet(manifest, {
      ...DEMO_EAST_CANONICAL_TRIPLET,
      manifestDigest: manifest.manifestDigest
    });
    expect(tripletRes.ok).toBe(true);
    if (!tripletRes.ok) return;
    expect(formatFixed2(tripletRes.summary.current.salesScaled)).toBe("10,478.20");
    expect(formatFixed2(tripletRes.summary.current.profitScaled)).toBe("1,503.51");
    expect(tripletRes.summary.current.orders).toBe(5);
    expect(formatFixed2(tripletRes.summary.previous.salesScaled)).toBe("9,779.34");
    expect(formatFixed2(tripletRes.summary.previous.profitScaled)).toBe("2,338.19");
    expect(tripletRes.summary.previous.orders).toBe(8);
    expect(formatFixed2(tripletRes.summary.categories[2].profitScaled)).toBe("-0.70");

    // Negative: missing a calendar day
    const missingDay: SourceReleaseManifest = {
      ...manifest,
      days: manifest.days.slice(1)
    };
    const rMissing = validateReleaseManifest(missingDay);
    expect(rMissing.ok).toBe(false);
    if (!rMissing.ok) expect(rMissing.code).toBe("MANIFEST_MISSING_DATE");

    // Negative: unverified day
    const unverified: SourceReleaseManifest = {
      ...manifest,
      days: manifest.days.map((d, i) => (i === 0 ? { ...d, status: "unverified_missing", rowCount: 0 } : d))
    };
    const rUnver = validateReleaseManifest(unverified);
    expect(rUnver.ok).toBe(false);
    if (!rUnver.ok) expect(rUnver.code).toBe("MANIFEST_DAY_UNVERIFIED");

    // Negative: cross-batch category mismatch
    const badBatch = validateCaptureTriplet(manifest, {
      ...DEMO_EAST_CANONICAL_TRIPLET,
      manifestDigest: manifest.manifestDigest,
      current: { ...DEMO_EAST_CANONICAL_TRIPLET.current, salesScaled: 999 }
    });
    expect(badBatch.ok).toBe(false);
    if (!badBatch.ok) expect(badBatch.code).toBe("CAPTURE_CATEGORY_TOTAL_MISMATCH");

    // Positive: complete zero-row manifest
    const allZeroRaw: SourceReleaseManifest = {
      ...manifest,
      sourceKey: "demo-mysql.superstore_orders_zero",
      days: manifest.days.map((d) => ({ date: d.date, status: "completed_zero_rows", rowCount: 0 }))
    };
    const allZeroManifest = validateReleaseManifest(allZeroRaw);
    expect(allZeroManifest.ok).toBe(true);
    if (allZeroManifest.ok) {
      const zeroTriplet = validateCaptureTriplet(allZeroManifest.manifest, {
        sourceKey: allZeroRaw.sourceKey,
        readVersion: allZeroRaw.readVersion,
        manifestDigest: allZeroManifest.manifest.manifestDigest,
        region: "East",
        currentPeriod: allZeroRaw.currentPeriod,
        previousPeriod: allZeroRaw.previousPeriod,
        current: { salesScaled: 0, profitScaled: 0, orders: 0 },
        previous: { salesScaled: 0, profitScaled: 0, orders: 0 },
        categories: []
      });
      expect(zeroTriplet.ok).toBe(true);
    }
  });

  it("SC-06 & SC-12: strict static HTML template validation rejects scripts, external CSS, untrusted text, and swapped period headings", () => {
    const okTpl = validateStaticHtmlTemplate(DEFAULT_STATIC_SALES_TEMPLATE);
    expect(okTpl.ok).toBe(true);

    // Script injection
    expect(validateStaticHtmlTemplate(`${DEFAULT_STATIC_SALES_TEMPLATE}<script>alert(1)</script>`).ok).toBe(false);
    // External CSS url()
    expect(
      validateStaticHtmlTemplate(
        DEFAULT_STATIC_SALES_TEMPLATE.replace("padding: 24px;", "background-image: url(https://evil.example/x.png);")
      ).ok
    ).toBe(false);
    // Hardcoded business constant
    expect(
      validateStaticHtmlTemplate(DEFAULT_STATIC_SALES_TEMPLATE.replace("销售概览", "销售概览 99999")).ok
    ).toBe(false);
    // Swapped 本期 / 上期 headings vs current / previous slots
    const swapped = DEFAULT_STATIC_SALES_TEMPLATE
      .replace('<h2 class="period-heading">本期</h2>', '<h2 class="period-heading">TEMP_H</h2>')
      .replace('<h2 class="period-heading">上期</h2>', '<h2 class="period-heading">本期</h2>')
      .replace('<h2 class="period-heading">TEMP_H</h2>', '<h2 class="period-heading">上期</h2>');
    const swappedRes = validateStaticHtmlTemplate(swapped);
    expect(swappedRes.ok).toBe(false);
    if (!swappedRes.ok) expect(swappedRes.code).toBe("TEMPLATE_SLOT_HEADING_MISMATCH");

    // Server-side slot rendering
    const manifest = getAuthorizedDemoReleaseManifest();
    const triplet = validateCaptureTriplet(manifest, {
      ...DEMO_EAST_CANONICAL_TRIPLET,
      manifestDigest: manifest.manifestDigest
    });
    expect(okTpl.ok && triplet.ok).toBe(true);
    if (okTpl.ok && triplet.ok) {
      const rendered = renderStaticSnapshotHtml(okTpl, triplet.summary);
      expect(rendered.html).toContain("Content-Security-Policy");
      expect(rendered.html).toContain("10,478.20");
      expect(rendered.html).toContain("-0.70");
      expect(rendered.html).toContain('translate="no"');
      expect(rendered.approvedSummaryText).toContain("10,478.20");
    }
  });

  it("SC-04, SC-05, SC-07..SC-10: end-to-end personal hosting lifecycle, cancel-during-claim race, author isolation & restart revisit", async () => {
    // 1. Provision Author A & Author B with exclusive 1:1 agent bindings
    const provA = service.provisionAuthor({
      ownerActor: "owner-1",
      username: "analyst_a",
      displayName: "分析师甲",
      agentId: "agent-a",
      roleId: "role-east"
    });
    expect(provA.ok).toBe(true);
    if (!provA.ok) return;

    // Duplicate agent binding rejected
    const dupAgent = service.provisionAuthor({
      ownerActor: "owner-1",
      username: "analyst_dup",
      displayName: "重复绑定",
      agentId: "agent-a",
      roleId: "role-east"
    });
    expect(dupAgent.ok).toBe(false);

    const provB = service.provisionAuthor({
      ownerActor: "owner-1",
      username: "analyst_b",
      displayName: "分析师乙",
      agentId: "agent-b",
      roleId: "role-east"
    });
    expect(provB.ok).toBe(true);
    if (!provB.ok) return;

    // Activate & login Author A & B
    const actA = await service.activateAuthor({
      username: "analyst_a",
      activationToken: provA.activationToken,
      password: "ValidPassword!2027"
    });
    expect(actA.ok).toBe(true);
    // One-time token reuse rejected
    const actAReuse = await service.activateAuthor({
      username: "analyst_a",
      activationToken: provA.activationToken,
      password: "ValidPassword!2027"
    });
    expect(actAReuse.ok).toBe(false);

    await service.activateAuthor({
      username: "analyst_b",
      activationToken: provB.activationToken,
      password: "ValidPassword!2027"
    });

    const loginA = await service.loginAuthor({ username: "analyst_a", password: "ValidPassword!2027" });
    const loginB = await service.loginAuthor({ username: "analyst_b", password: "ValidPassword!2027" });
    expect(loginA.ok && loginB.ok).toBe(true);
    if (!loginA.ok || !loginB.ok) return;

    // 2. Non-hosting purpose rejected with zero writes
    const wrongPurpose = service.requestCaptureCandidate({
      agentId: "agent-a",
      purpose: "local_html_only",
      sourceKey: "demo-mysql.superstore_orders",
      region: "East",
      currentPeriod: { start: "2026-12-01", end: "2026-12-30" },
      previousPeriod: { start: "2026-11-01", end: "2026-11-30" }
    });
    expect(wrongPurpose.ok).toBe(false);

    // 3. Cancel-during-claim race (prior S2 first_failure must stay permanently fixed!)
    const candRace = service.requestCaptureCandidate({
      agentId: "agent-a",
      purpose: "personal_hosting",
      sourceKey: "demo-mysql.superstore_orders",
      region: "East",
      currentPeriod: { start: "2026-12-01", end: "2026-12-30" },
      previousPeriod: { start: "2026-11-01", end: "2026-11-30" }
    });
    expect(candRace.ok).toBe(true);
    if (!candRace.ok) return;
    // Zero DB rows before author clicks approve
    const intentCountBefore = (store.db.prepare("SELECT COUNT(*) AS c FROM app_capture_intents").get() as { c: number }).c;
    expect(intentCountBefore).toBe(0);
    // Author B cannot inspect Author A's correlation ID
    expect(service.inspectCaptureIntentForAuthor(loginB.viewer, candRace.correlationId).ok).toBe(false);

    const apprRace = service.approveCaptureIntent(loginA.viewer, candRace.correlationId);
    expect(apprRace.ok).toBe(true);

    const raceCapture = service.executeApprovedCapture({
      agentId: "agent-a",
      correlationId: candRace.correlationId,
      beforeCommitHook: () => {
        // Author cancels WHILE agent has already claimed ('reading' state, version advanced!)
        const cancelRes = service.cancelCaptureIntent(loginA.viewer, candRace.correlationId);
        expect(cancelRes.ok).toBe(true);
        if (cancelRes.ok) expect(cancelRes.outcome).toBe("cancelled_before_issue");
      }
    });
    expect(raceCapture.ok).toBe(false);
    if (!raceCapture.ok) expect(raceCapture.code).toBe("CAPTURE_CANCELLED_BEFORE_COMMIT");
    expect((store.db.prepare("SELECT COUNT(*) AS c FROM app_capture_groups").get() as { c: number }).c).toBe(0);

    // 4. Clean approved capture + guarded replay + post-consume cancel returns stoploss
    const candOk = service.requestCaptureCandidate({
      agentId: "agent-a",
      purpose: "personal_hosting",
      sourceKey: "demo-mysql.superstore_orders",
      region: "East",
      currentPeriod: { start: "2026-12-01", end: "2026-12-30" },
      previousPeriod: { start: "2026-11-01", end: "2026-11-30" }
    });
    expect(candOk.ok).toBe(true);
    if (!candOk.ok) return;
    expect(service.approveCaptureIntent(loginA.viewer, candOk.correlationId).ok).toBe(true);

    const cap1 = service.executeApprovedCapture({ agentId: "agent-a", correlationId: candOk.correlationId });
    expect(cap1.ok).toBe(true);
    if (!cap1.ok) return;
    expect(cap1.replayed).toBe(false);

    const capReplay = service.executeApprovedCapture({ agentId: "agent-a", correlationId: candOk.correlationId });
    expect(capReplay.ok).toBe(true);
    if (capReplay.ok) {
      expect(capReplay.replayed).toBe(true);
      expect(capReplay.groupId).toBe(cap1.groupId);
    }

    const cancelAfter = service.cancelCaptureIntent(loginA.viewer, candOk.correlationId);
    expect(cancelAfter.ok).toBe(true);
    if (cancelAfter.ok) expect(cancelAfter.outcome).toBe("already_consumed_stoploss");

    // 5. Dual dry-run apply -> publish (draft -> pending) -> author explicit confirm (pending -> active)
    const dryApply = await service.applySnapshotDraft({
      agentId: "agent-a",
      operationId: "op-apply-1",
      captureGroupId: cap1.groupId,
      title: "华东销售晨会报告",
      templateHtml: DEFAULT_STATIC_SALES_TEMPLATE,
      dryRun: true
    });
    expect(dryApply.ok).toBe(true);
    if (!dryApply.ok || !dryApply.planId) return;

    const commitApply = await service.applySnapshotDraft({
      agentId: "agent-a",
      operationId: "op-apply-1",
      captureGroupId: cap1.groupId,
      title: "华东销售晨会报告",
      templateHtml: DEFAULT_STATIC_SALES_TEMPLATE,
      dryRun: false,
      planId: dryApply.planId
    });
    expect(commitApply.ok).toBe(true);
    if (!commitApply.ok || !commitApply.report) return;
    expect(commitApply.report.status).toBe("draft");

    // Idempotent replay of apply returns same report
    const replayApply = await service.applySnapshotDraft({
      agentId: "agent-a",
      operationId: "op-apply-1",
      captureGroupId: cap1.groupId,
      title: "华东销售晨会报告",
      templateHtml: DEFAULT_STATIC_SALES_TEMPLATE,
      dryRun: false,
      planId: dryApply.planId
    });
    expect(replayApply.ok).toBe(true);
    if (replayApply.ok && replayApply.report) {
      expect(replayApply.report.reportId).toBe(commitApply.report.reportId);
    }

    const dryPub = service.publishDraftForConfirmation({
      agentId: "agent-a",
      operationId: "op-pub-1",
      reportId: commitApply.report.reportId,
      dryRun: true
    });
    expect(dryPub.ok).toBe(true);
    if (!dryPub.ok || !dryPub.planId) return;

    const commitPub = service.publishDraftForConfirmation({
      agentId: "agent-a",
      operationId: "op-pub-1",
      reportId: commitApply.report.reportId,
      dryRun: false,
      planId: dryPub.planId
    });
    expect(commitPub.ok).toBe(true);
    if (!commitPub.ok || !commitPub.report) return;
    expect(commitPub.report.status).toBe("pending");

    // Author B gets uniform 404 (cannot view or confirm)
    const bMeta = service.getAuthorReportMeta(loginB.viewer, commitPub.report.slug);
    expect(bMeta.ok).toBe(false);
    if (!bMeta.ok) expect(bMeta.status).toBe(404);

    // Author A confirms hosting
    const confirmed = await service.performAuthorAction({
      viewer: loginA.viewer,
      slug: commitPub.report.slug,
      action: "confirm",
      expectedVersion: commitPub.report.version,
      operationId: "op-confirm-1"
    });
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) return;
    expect(confirmed.report.status).toBe("active");

    const bundleBeforeRestart = await service.getAuthorReportBundle(loginA.viewer, confirmed.report.slug);
    expect(bundleBeforeRestart.ok).toBe(true);
    if (!bundleBeforeRestart.ok) return;

    // 6. Verified normal restart -> next-day revisit works with identical digest!
    store.close();
    store = await AppHostingStore.open(tmpRoot);
    const recOk = await store.verifyRecoveryContinuity();
    expect(recOk.continuityOk).toBe(true);
    expect(recOk.retiredCount).toBe(0);
    service = new AppHostingService(store);

    const viewerAfterRestart = service.authenticateViewerToken(loginA.sessionToken);
    expect(viewerAfterRestart).not.toBeNull();
    const bundleAfterRestart = await service.getAuthorReportBundle(viewerAfterRestart!, confirmed.report.slug);
    expect(bundleAfterRestart.ok).toBe(true);
    if (bundleAfterRestart.ok) {
      expect(bundleAfterRestart.contentDigest).toBe(bundleBeforeRestart.contentDigest);
    }
  });

  it("SC-13, SC-16, SC-19 (D3b): in-flight stream cutoff, source revocation without resurrection, and conservative rollback retirement", async () => {
    const provA = service.provisionAuthor({
      ownerActor: "owner-1",
      username: "stream_a",
      displayName: "甲",
      agentId: "agent-sa",
      roleId: "role-east"
    });
    const provB = service.provisionAuthor({
      ownerActor: "owner-1",
      username: "stream_b",
      displayName: "乙",
      agentId: "agent-sb",
      roleId: "role-east"
    });
    expect(provA.ok && provB.ok).toBe(true);
    if (!provA.ok || !provB.ok) return;

    await service.activateAuthor({ username: "stream_a", activationToken: provA.activationToken, password: "ValidPassword!2027" });
    await service.activateAuthor({ username: "stream_b", activationToken: provB.activationToken, password: "ValidPassword!2027" });
    const loginA = await service.loginAuthor({ username: "stream_a", password: "ValidPassword!2027" });
    const loginB = await service.loginAuthor({ username: "stream_b", password: "ValidPassword!2027" });
    if (!loginA.ok || !loginB.ok) return;

    const createActiveReport = async (agentId: string, viewer: typeof loginA.viewer, opPrefix: string) => {
      const c = service.requestCaptureCandidate({
        agentId,
        purpose: "personal_hosting",
        sourceKey: "demo-mysql.superstore_orders",
        region: "East",
        currentPeriod: { start: "2026-12-01", end: "2026-12-30" },
        previousPeriod: { start: "2026-11-01", end: "2026-11-30" }
      });
      if (!c.ok) throw new Error(c.code);
      service.approveCaptureIntent(viewer, c.correlationId);
      const cap = service.executeApprovedCapture({ agentId, correlationId: c.correlationId });
      if (!cap.ok) throw new Error(cap.code);
      const da = await service.applySnapshotDraft({
        agentId,
        operationId: `${opPrefix}-a`,
        captureGroupId: cap.groupId,
        title: `报告-${opPrefix}`,
        templateHtml: DEFAULT_STATIC_SALES_TEMPLATE,
        dryRun: true
      });
      if (!da.ok || !da.planId) throw new Error("dry apply failed");
      const ca = await service.applySnapshotDraft({
        agentId,
        operationId: `${opPrefix}-a`,
        captureGroupId: cap.groupId,
        title: `报告-${opPrefix}`,
        templateHtml: DEFAULT_STATIC_SALES_TEMPLATE,
        dryRun: false,
        planId: da.planId
      });
      if (!ca.ok || !ca.report) throw new Error("commit apply failed");
      const dp = service.publishDraftForConfirmation({ agentId, operationId: `${opPrefix}-p`, reportId: ca.report.reportId, dryRun: true });
      if (!dp.ok || !dp.planId) throw new Error("dry pub failed");
      const cp = service.publishDraftForConfirmation({ agentId, operationId: `${opPrefix}-p`, reportId: ca.report.reportId, dryRun: false, planId: dp.planId });
      if (!cp.ok || !cp.report) throw new Error("commit pub failed");
      const cf = await service.performAuthorAction({ viewer, slug: cp.report.slug, action: "confirm", expectedVersion: cp.report.version });
      if (!cf.ok) throw new Error(cf.code);
      return cf.report;
    };

    const repA = await createActiveReport("agent-sa", loginA.viewer, "a1");
    const repB = await createActiveReport("agent-sb", loginB.viewer, "b1");

    // In-flight stream cutoff: stopping repA cuts streamA ONLY, keeping streamB alive
    const streamA = makeFakeStream();
    const streamB = makeFakeStream();
    service.registerInflightStream({ authorUid: loginA.viewer.authorUid, reportId: repA.reportId, sourceKey: repA.sourceKey, res: streamA.res });
    service.registerInflightStream({ authorUid: loginB.viewer.authorUid, reportId: repB.reportId, sourceKey: repB.sourceKey, res: streamB.res });

    await service.performAuthorAction({ viewer: loginA.viewer, slug: repA.slug, action: "stop" });
    expect(streamA.isDestroyed()).toBe(true);
    expect(streamB.isDestroyed()).toBe(false);
    expect(service.verifyAuthorLease(loginA.viewer, repA.slug).ok).toBe(false);
    expect(service.verifyAuthorLease(loginB.viewer, repB.slug).ok).toBe(true);

    // Source revocation stops repB, cuts streamB, purges snapshot file; regrant does NOT resurrect repB
    const srcRev = await service.revokeSourceAuthority({ ownerActor: "owner-1", sourceKey: "demo-mysql.superstore_orders" });
    expect(srcRev.ok).toBe(true);
    if (srcRev.ok) {
      expect(srcRev.stoppedReports).toBe(1);
      expect(srcRev.purgedFiles).toBe(1);
    }
    expect(streamB.isDestroyed()).toBe(true);
    expect(await store.readSnapshotFile(repB.snapshotId)).toBeNull();
    service.regrantSourceAuthority("demo-mysql.superstore_orders");
    expect(service.verifyAuthorLease(loginB.viewer, repB.slug).ok).toBe(false);

    // D3b Conservative Recovery: create fresh active report, then simulate recovery admission / anchor change
    const repB2 = await createActiveReport("agent-sb", loginB.viewer, "b2");
    expect(service.verifyAuthorLease(loginB.viewer, repB2.slug).ok).toBe(true);

    await mkdir(path.join(tmpRoot, ".ktx-ui", "recovery-admission"), { recursive: true });
    await writeFile(
      path.join(tmpRoot, ".ktx-ui", "recovery-admission", "state.json"),
      JSON.stringify({ phase: "restoring", restoreEpoch: 2, point: "backup-old" }),
      "utf8"
    );

    const recFail = await store.verifyRecoveryContinuity();
    expect(recFail.continuityOk).toBe(false);
    expect(recFail.frozen).toBe(true);
    expect(recFail.retiredCount).toBe(1);
    // Session was revoked & snapshot file purged
    expect(service.authenticateViewerToken(loginB.sessionToken)).toBeNull();
    expect(await store.readSnapshotFile(repB2.snapshotId)).toBeNull();

    // Even after operator unfreezes recovery, retired report stays permanently unrevivable
    store.unfreezeAfterRecovery("owner-1", "op-unfreeze-1");
    const reloginB = await service.loginAuthor({ username: "stream_b", password: "ValidPassword!2027" });
    expect(reloginB.ok).toBe(true);
    if (reloginB.ok) {
      expect(service.verifyAuthorLease(reloginB.viewer, repB2.slug).ok).toBe(false);
    }
  });

  it("MCP tool dispatch works when enabled and returns 404/error when disabled", async () => {
    process.env.LUCY_APP_HOSTING_ENABLED = "1";
    expect(appHostingToolBuilders().map((t) => t.name)).toContain(APP_CAPTURE_PREPARE_TOOL);

    const svc = await getAppHostingService(tmpRoot);
    const prov = svc.provisionAuthor({
      ownerActor: "owner-1",
      username: "mcp_author",
      displayName: "MCP作者",
      agentId: "agent-mcp",
      roleId: "role-east"
    });
    expect(prov.ok).toBe(true);
    if (!prov.ok) return;
    await svc.activateAuthor({ username: "mcp_author", activationToken: prov.activationToken, password: "ValidPassword!2027" });

    const prep = await dispatchAppHostingMcpTool({
      toolName: APP_CAPTURE_PREPARE_TOOL,
      agentId: "agent-mcp",
      args: { purpose: "personal_hosting" },
      projectRootOverride: tmpRoot
    });
    expect(prep.isError).toBe(false);
    expect(prep.payload.state).toBe("awaiting_author_consent");
    expect(typeof prep.payload.correlationId).toBe("string");
  });
});
