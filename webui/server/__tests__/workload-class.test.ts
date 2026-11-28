import { describe, expect, it } from "vitest";
import {
  integrationQuestionBudgetExemptEnabled,
  parseWorkloadClassInput,
  resolveWorkloadClass,
  workloadClassForYaml
} from "../runtime/workload-class";

describe("workload-class (REQ-0119)", () => {
  it("defaults missing / unknown to interactive", () => {
    expect(resolveWorkloadClass(undefined)).toBe("interactive");
    expect(resolveWorkloadClass("nope")).toBe("interactive");
    expect(resolveWorkloadClass("integration")).toBe("integration");
  });

  it("parses OpenAPI input and rejects invalid enum", () => {
    expect(parseWorkloadClassInput(undefined)).toEqual({ ok: true, touched: false });
    expect(parseWorkloadClassInput("integration")).toEqual({
      ok: true,
      value: "integration",
      touched: true
    });
    expect(parseWorkloadClassInput("batch")).toMatchObject({ ok: false, code: "INVALID_WORKLOAD_CLASS" });
  });

  it("omits interactive from YAML persistence", () => {
    expect(workloadClassForYaml("interactive")).toBeUndefined();
    expect(workloadClassForYaml("integration")).toBe("integration");
  });

  it("integration budget exempt defaults on and can be disabled", () => {
    expect(integrationQuestionBudgetExemptEnabled({} as NodeJS.ProcessEnv)).toBe(true);
    expect(
      integrationQuestionBudgetExemptEnabled({ LUCY_INTEGRATION_QUESTION_BUDGET_EXEMPT: "0" } as NodeJS.ProcessEnv)
    ).toBe(false);
  });
});
