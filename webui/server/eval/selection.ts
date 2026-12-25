/**
 * REQ-030-025 D13 / SC-15 — unified runnable-case selection.
 *
 * The runnable switch is `review_status` (`"active" | "needs_review"`, absent
 * means active). The nested `executable` object is an offline-suite
 * measure/grain contract and MUST NOT be used as a runnability gate.
 *
 * `needs_review` cases are parseable and editable but never enter publish smoke
 * or any automatic enqueue introduced by REQ-030-025.
 */

export type ReviewableCase = {
  review_status?: "active" | "needs_review" | string | null;
};

export function isRunnableCase(item: ReviewableCase | null | undefined): boolean {
  if (!item || typeof item !== "object") return false;
  return typeof item.review_status === "undefined" || item.review_status === "active";
}

export function selectRunnable<T extends ReviewableCase>(cases: T[] | null | undefined): T[] {
  if (!Array.isArray(cases)) return [];
  return cases.filter((item) => isRunnableCase(item));
}
