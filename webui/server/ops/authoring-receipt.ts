import type { AuthorVerification } from "./authoring-engine.js";

/** Project only a completed semantic check and the four public enum fields. */
export function verificationFields(
  raw: unknown,
  steps: readonly { step_id: string; result: string; checks_applied: number }[],
  status: string
): { verification?: AuthorVerification } {
  if (status === "denied" || status === "unavailable" ||
      !steps.some(s => s.step_id === "semantic_review" && s.checks_applied > 0 &&
        (s.result === "passed" || s.result === "failed")) ||
      !raw || typeof raw !== "object") return {};
  const { structure, completeness, business_logic, evidence } = raw as AuthorVerification;
  const states = ["passed", "failed", "unverified"];
  const optional = [...states, "not_applicable"];
  if (!states.includes(structure) || !optional.includes(completeness) ||
      !optional.includes(business_logic) ||
      !["passed", "missing", "unconfirmed", "not_applicable"].includes(evidence)) return {};
  return { verification: { structure, completeness, business_logic, evidence } };
}
