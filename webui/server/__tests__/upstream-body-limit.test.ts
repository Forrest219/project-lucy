import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "node:http";
import {
  UpstreamBodyBudget,
  UpstreamBodyLimitError,
  resolveUpstreamBodyCaps,
  DEFAULT_UPSTREAM_BODY_CAPS
} from "../proxy/upstream-body-limit";

function fakeUpstream(chunks: Buffer[]): IncomingMessage {
  return Readable.from(chunks) as unknown as IncomingMessage;
}

describe("UpstreamBodyBudget (REQ-0119 SC-06)", () => {
  it("reads small bodies successfully", async () => {
    const budget = new UpstreamBodyBudget({ perResponse: 1024, globalBudget: 4096 });
    const text = await budget.readLimited(fakeUpstream([Buffer.from("hello"), Buffer.from(" world")]));
    expect(text).toBe("hello world");
    expect(budget.snapshot().globalInflight).toBe(0);
  });

  it("trips per-response before fully buffering", async () => {
    const budget = new UpstreamBodyBudget({ perResponse: 10, globalBudget: 1_000_000 });
    const big = Buffer.alloc(64, 0x61);
    await expect(budget.readLimited(fakeUpstream([big]))).rejects.toBeInstanceOf(UpstreamBodyLimitError);
    await expect(budget.readLimited(fakeUpstream([big]))).rejects.toMatchObject({ reason: "response_too_large" });
    expect(budget.snapshot().globalInflight).toBe(0);
    expect(budget.snapshot().tripped.perResponse).toBe(2);
  });

  it("trips global budget across concurrent reads", async () => {
    const budget = new UpstreamBodyBudget({ perResponse: 1_000_000, globalBudget: 20 });
    const a = budget.readLimited(fakeUpstream([Buffer.alloc(12, 0x61)]));
    const b = budget.readLimited(fakeUpstream([Buffer.alloc(12, 0x62)]));
    const results = await Promise.allSettled([a, b]);
    const rejected = results.filter((r) => r.status === "rejected");
    expect(rejected.length).toBeGreaterThanOrEqual(1);
    expect(budget.snapshot().globalInflight).toBe(0);
  });

  it("meter transform trips on pipe path", async () => {
    const budget = new UpstreamBodyBudget({ perResponse: 8, globalBudget: 1_000_000 });
    const meter = budget.createMeterTransform({ toolBucket: "heavy" });
    const chunks: Buffer[] = [];
    meter.on("data", (c: Buffer) => chunks.push(c));
    await expect(
      new Promise<void>((resolve, reject) => {
        meter.on("error", reject);
        meter.on("end", () => resolve());
        meter.write(Buffer.alloc(16, 0x63));
        meter.end();
      })
    ).rejects.toMatchObject({ reason: "response_too_large" });
    expect(budget.snapshot().tripped.heavyTools).toBe(1);
  });

  it("Task 0 freeze defaults resolve from env / factory", () => {
    expect(resolveUpstreamBodyCaps({} as NodeJS.ProcessEnv)).toEqual(DEFAULT_UPSTREAM_BODY_CAPS);
    expect(
      resolveUpstreamBodyCaps({
        LUCY_MCP_UPSTREAM_BODY_MAX_BYTES: "1024",
        LUCY_MCP_UPSTREAM_BODY_GLOBAL_BUDGET_BYTES: "4096"
      } as NodeJS.ProcessEnv)
    ).toEqual({ perResponse: 1024, globalBudget: 4096 });
  });
});
