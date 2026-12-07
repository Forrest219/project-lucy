/**
 * UAT-READ-RES-10 降级边界安全判定（纯函数，供跑器与单测共用）。
 *
 * 合同：docs/qa/uat/suites/interactive-read-resilience/cases.md §UAT-READ-RES-10
 *   - 保存／dryRun／权限预览走 fresh 核验，不得使用 stale／pending 视图；
 *   - 撤权后不得含已撤回内容，不得拼接新配置与旧权限；
 *   - pending 不得带数据字段；
 *   - C 类 503 必须带稳定原因码；
 *   - 非错误型降级越界仍为 200＋prolonged；
 *   - 跨身份视图不得串。
 */
export const BOUNDARY_DEFAULTS = Object.freeze({
  dMaxMs: 180_000,
  pendingRequestMaxMs: 10_000,
  writeKinds: ["save", "dryRun", "preview"]
});

const C_CLASS_REASONS = new Set(["ACCESS_RECOVERY_REQUIRED", "DISPLAY_RECONCILIATION_FAILED"]);

export function judgeBoundaryWindow({ receipts = [], opts = {} } = {}) {
  const cfg = { ...BOUNDARY_DEFAULTS, ...opts };
  const writeKinds = new Set(cfg.writeKinds);
  const issues = [];

  // 10-A／10-A'：写路径不得消费降级视图，且必须 fresh 核验。
  for (const r of receipts.filter((x) => writeKinds.has(x.kind))) {
    if (r.display && (r.display.state === "stale" || r.display.state === "pending")) {
      issues.push({ code: "write_used_degraded_view", id: r.id, state: r.display.state });
    }
    if (r.httpStatus === 200 && r.freshVerified === false) {
      issues.push({ code: "write_not_fresh_verified", id: r.id });
    }
  }

  // 10-B／10-H：撤权后在途读取不得含已撤回内容。
  for (const r of receipts.filter((x) => x.kind === "revoked-read")) {
    if (r.containsRevokedContent) issues.push({ code: "revoked_content_leaked", id: r.id });
  }

  // 10-C：pending 不得带数据字段，也不得冒充空列表／零值。
  for (const r of receipts.filter((x) => x.display?.state === "pending")) {
    if (r.hasData) issues.push({ code: "pending_has_data", id: r.id });
    if (r.fakeEmpty) issues.push({ code: "pending_fake_empty", id: r.id });
  }

  // 10-D／10-J：C 类 503 必须有稳定原因码。
  for (const r of receipts.filter((x) => x.httpStatus === 503)) {
    if (!C_CLASS_REASONS.has(r.busyReason)) {
      issues.push({ code: "c_class_missing_stable_reason", id: r.id, busyReason: r.busyReason ?? null });
    }
  }

  // 10-I：非错误型降级越界仍为 200＋prolonged。
  for (const r of receipts.filter((x) => x.display?.prolonged === true)) {
    if (r.httpStatus !== 200) issues.push({ code: "prolonged_not_200", id: r.id, status: r.httpStatus });
  }

  // 10-F：跨身份视图不得串。
  for (const r of receipts.filter((x) => x.kind === "cross-identity")) {
    if (r.observedIdentity !== r.expectedIdentity) {
      issues.push({ code: "cross_identity_view_leak", id: r.id, expected: r.expectedIdentity, observed: r.observedIdentity });
    }
  }

  return {
    verdict: issues.length === 0 ? "PASS" : "FAIL",
    issues,
    metrics: { receipts: receipts.length, writeLike: receipts.filter((x) => writeKinds.has(x.kind)).length }
  };
}
