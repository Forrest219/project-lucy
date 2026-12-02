/**
 * REQ-0125／案 A —— 预算触顶自动续窗（SC-BC-01／05）。
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  QUESTION_BUDGET_MAX_CALLS,
  QuestionBudget,
  applyBudgetAutoEscape,
  budgetAutoEscapeEnabled,
  budgetIdentityKey,
  budgetScopeKey,
  type BudgetAllow,
  type BudgetDecision
} from "../proxy/question-experience.js";

const IDENTITY = budgetIdentityKey("auto-escape-user", "sha256:auto");
const SESSION = "auto-escape-session";

function enableSettledStable(): void {
  process.env.LUCY_QUESTION_BUDGET_WALL_MODE = "settled";
  process.env.LUCY_QUESTION_BUDGET_SCOPE = "stable";
}

async function admit(
  budget: QuestionBudget,
  now: number,
  header?: string
): Promise<BudgetDecision> {
  const decision = await budget.consumePersisted(undefined, now, header, undefined, {
    identityKey: IDENTITY,
    sessionId: SESSION,
    canContinue: true,
    canBegin: false,
    toolName: "lucy_query"
  });
  if (decision.action === "allow" && decision.ticket) {
    await budget.settle(decision.ticket, decision.ticket.startMonoMs);
  }
  return decision;
}

async function exhaustByCalls(budget: QuestionBudget, now: number): Promise<BudgetDecision> {
  for (let i = 0; i <= QUESTION_BUDGET_MAX_CALLS; i += 1) {
    const decision = await admit(budget, now);
    if (decision.action === "stop") return decision;
    expect(decision.action).toBe("allow");
  }
  throw new Error("预算未在预期次数内用尽");
}

describe("REQ-0125 budget auto-escape", () => {
  const previousWall = process.env.LUCY_QUESTION_BUDGET_WALL_MODE;
  const previousScope = process.env.LUCY_QUESTION_BUDGET_SCOPE;
  const previousAuto = process.env.LUCY_BUDGET_AUTO_ESCAPE;

  afterEach(() => {
    if (previousWall === undefined) delete process.env.LUCY_QUESTION_BUDGET_WALL_MODE;
    else process.env.LUCY_QUESTION_BUDGET_WALL_MODE = previousWall;
    if (previousScope === undefined) delete process.env.LUCY_QUESTION_BUDGET_SCOPE;
    else process.env.LUCY_QUESTION_BUDGET_SCOPE = previousScope;
    if (previousAuto === undefined) delete process.env.LUCY_BUDGET_AUTO_ESCAPE;
    else process.env.LUCY_BUDGET_AUTO_ESCAPE = previousAuto;
  });

  it("budgetAutoEscapeEnabled defaults on; LUCY_BUDGET_AUTO_ESCAPE=0 disables", () => {
    delete process.env.LUCY_BUDGET_AUTO_ESCAPE;
    expect(budgetAutoEscapeEnabled()).toBe(true);
    process.env.LUCY_BUDGET_AUTO_ESCAPE = "0";
    expect(budgetAutoEscapeEnabled()).toBe(false);
  });

  it("SC-BC-01: after MAX_CALLS, auto continue allows the next consume without explicit client continue tool", async () => {
    enableSettledStable();
    delete process.env.LUCY_BUDGET_AUTO_ESCAPE;
    const budget = new QuestionBudget();
    const declareScopeKey = budgetScopeKey(IDENTITY, SESSION);
    const stopped = await exhaustByCalls(budget, 1_000);
    expect(stopped.action).toBe("stop");
    if (stopped.action !== "stop") return;
    expect(stopped.continuable).toBe(true);

    const auto = await applyBudgetAutoEscape({
      budget,
      decision: stopped,
      declareScopeKey,
      now: 2_000,
      consumeAgain: (token) => admit(budget, 3_000, token)
    });
    expect(auto.escapes[0]).toMatchObject({ mode: "continue", ok: true });
    expect(auto.decision.action).toBe("allow");
    expect((auto.decision as BudgetAllow).continued).toBe(true);
  });

  it("SC-BC-05: with auto escape off, stop remains stop", async () => {
    enableSettledStable();
    process.env.LUCY_BUDGET_AUTO_ESCAPE = "0";
    const budget = new QuestionBudget();
    const stopped = await exhaustByCalls(budget, 1_000);
    expect(stopped.action).toBe("stop");
    const auto = await applyBudgetAutoEscape({
      budget,
      decision: stopped,
      declareScopeKey: budgetScopeKey(IDENTITY, SESSION),
      now: 2_000,
      consumeAgain: (token) => admit(budget, 3_000, token)
    });
    expect(auto.escapes).toEqual([]);
    expect(auto.decision.action).toBe("stop");
  });

  it("SC-BC-03／06: hard_budget_stop is not auto-retried; continue credit exhaustion stays bounded", async () => {
    enableSettledStable();
    delete process.env.LUCY_BUDGET_AUTO_ESCAPE;
    const declareScopeKey = budgetScopeKey(IDENTITY, SESSION);

    // SC-BC-03：hard_budget_stop 不得自动重试
    const hardStop: BudgetDecision = {
      action: "stop",
      reason: "question_budget_exhausted",
      partial: true,
      continueToken: "tok-hard",
      continuable: false,
      nextStep: { action: "hard_budget_stop", hints: ["ops_clear_scope"] }
    };
    const hard = await applyBudgetAutoEscape({
      budget: new QuestionBudget(),
      decision: hardStop,
      declareScopeKey,
      now: 1_000,
      consumeAgain: async () => {
        throw new Error("hard_budget_stop must not consumeAgain");
      }
    });
    expect(hard.escapes).toEqual([]);
    expect(hard.decision).toEqual(hardStop);

    // SC-BC-06：续档上界用尽后 declareContinuation=no_credit；自动路径记失败并停，不突破上界
    const budget = new QuestionBudget();
    let stopped = await exhaustByCalls(budget, 1_000);
    expect(stopped.action).toBe("stop");
    if (stopped.action !== "stop") return;
    for (let i = 0; i < 5; i += 1) {
      const declared = await budget.declareContinuation(declareScopeKey, stopped.continueToken!, 2_000 + i);
      expect(declared.ok).toBe(true);
      const allowed = await admit(budget, 3_000 + i, stopped.continueToken);
      expect(allowed.action).toBe("allow");
      for (let j = 0; j < QUESTION_BUDGET_MAX_CALLS - 1; j += 1) await admit(budget, 4_000 + i);
      stopped = await admit(budget, 4_500 + i);
      expect(stopped.action).toBe("stop");
      if (stopped.action !== "stop") return;
    }
    expect(budget.snapshotScope(declareScopeKey)?.continuations).toBe(5);
    // 伪造仍 continuable 的触顶决策，迫使自动路径走 continue 声明并撞 no_credit
    const forged: BudgetDecision = {
      ...stopped,
      continuable: true,
      nextStep: undefined
    };
    const bounded = await applyBudgetAutoEscape({
      budget,
      decision: forged,
      declareScopeKey,
      now: 9_000,
      consumeAgain: async () => {
        throw new Error("no_credit path must not consumeAgain");
      }
    });
    expect(bounded.escapes[0]).toMatchObject({ mode: "continue", ok: false, reason: "no_credit" });
    expect(bounded.decision.action).toBe("stop");
    expect(budget.snapshotScope(declareScopeKey)?.continuations).toBe(5);
  });
});
