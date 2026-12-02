import { describe, expect, it } from "vitest";
import { semanticExecutionPollIntervalMs } from "../lib/publishHistoryLabels";

describe("REQ-0148 SPX-04 semanticExecutionPollIntervalMs", () => {
  it("polls while any record is unconfirmed", () => {
    expect(
      semanticExecutionPollIntervalMs([
        { semanticExecutionStatus: "confirmed" },
        { semanticExecutionStatus: "unconfirmed" }
      ])
    ).toBe(500);
  });

  it("stops when no unconfirmed and force is off", () => {
    expect(
      semanticExecutionPollIntervalMs([{ semanticExecutionStatus: "confirmed" }])
    ).toBe(false);
    expect(semanticExecutionPollIntervalMs([])).toBe(false);
    expect(semanticExecutionPollIntervalMs(undefined)).toBe(false);
  });

  it("force keeps polling even without unconfirmed", () => {
    expect(
      semanticExecutionPollIntervalMs([{ semanticExecutionStatus: "confirmed" }], {
        force: true
      })
    ).toBe(500);
  });
});
