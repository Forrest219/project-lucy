import { expect, it, vi } from "vitest";
import { callTrustedSpiWithBudget as withinBudget } from "../managed-batch-consumption.js";
import { createReceiptReader } from "../batch-receipt-reader.js";

it("addresses a single registered peer and shares one retry budget with L1", async () => {
  const get = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(new Response('{"receipt_id":"r1"}'));
  const spi = createReceiptReader("https://data.invalid/internal", get);
  expect(await withinBudget(opts => spi.getReceipt("r1", opts))).toEqual({ ok: true, data: { receipt_id: "r1" } });
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[0][0]).toBe("https://data.invalid/internal/spi/batch-receipts/r1");
  expect(get.mock.calls[0][1]).toMatchObject({ method: "GET", redirect: "error" });
  expect(await withinBudget(opts => spi.getReceipt("../bad", opts))).toMatchObject({ok:false});
  expect(await withinBudget(opts => spi.getPreview("r1","one",51,opts))).toMatchObject({ok:false});
  expect(get).toHaveBeenCalledTimes(2);
  expect(() => createReceiptReader("http://data.invalid", get)).toThrow();
});

it("rejects repeated keys, malformed JSON and denied probes without retry", async () => {
  const get = vi.fn()
    .mockResolvedValueOnce(new Response('{"run":"one","run":"two"}'))
    .mockResolvedValueOnce(new Response("plain"))
    .mockResolvedValueOnce(new Response("private value", { status: 404 }));
  const spi = createReceiptReader("https://data.invalid", get);
  for (const code of ["invalid","invalid","not_found"]) {
    expect(await withinBudget(opts => spi.getStatus("r1",opts))).toEqual(expect.objectContaining({ok:false,code}));
  }
  expect(get).toHaveBeenCalledTimes(3);
  expect(get.mock.calls[0][0]).toBe("https://data.invalid/spi/batch-receipts/r1/status");
});

it("does not hang on a stalled preview body", async () => {
  vi.useFakeTimers();
  try {
    const get = vi.fn(async (_url:unknown) => new Response(new ReadableStream()));
    const spi = createReceiptReader("https://data.invalid", get);
    const result = withinBudget(opts => spi.getPreview("r1","one",3,opts));
    await vi.advanceTimersByTimeAsync(7000);
    expect(await result).toMatchObject({ok:false,code:"timeout"});
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[0][0]).toBe("https://data.invalid/spi/batch-receipts/r1/preview?logical_id=one&limit=3");
  } finally { vi.useRealTimers(); }
});
