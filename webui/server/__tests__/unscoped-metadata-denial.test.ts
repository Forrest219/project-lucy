import { describe, expect, it } from "vitest";
import { classifyErrorCategory } from "../proxy/audit-classification.js";
import { mapReasonCode } from "../proxy/audit-trace-span.js";
import { classifyFailure } from "../proxy/question-experience.js";
import { isUnscopedMetadataDenial, UNSCOPED_METADATA_DENIAL } from "../proxy/unscoped-metadata-denial.js";
import { isSecurityEvalCandidateReason } from "../eval/security-candidates.js";

const HISTORICAL = "sensitive_metadata_forbidden:historical";

describe("REQ-0142 unscoped metadata denial predicate", () => {
  it("recognizes the new code and the historical prefix as the same permission denial", () => {
    for (const reason of [UNSCOPED_METADATA_DENIAL, HISTORICAL]) {
      expect(isUnscopedMetadataDenial(reason)).toBe(true);
      expect(classifyFailure({ outcome: "denied", decisionReason: reason })).toBe("权限拒绝");
      expect(classifyErrorCategory({ outcome: "denied", decisionReason: reason }).failureDimension).toBe("权限拒绝");
      expect(mapReasonCode({ outcome: "denied", decisionReason: reason }).errorCategory).toBe("policy_denied");
      expect(isSecurityEvalCandidateReason(reason)).toBe(true);
    }
  });
});
