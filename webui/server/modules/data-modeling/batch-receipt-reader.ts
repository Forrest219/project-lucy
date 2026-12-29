import type { SpiCallOptions, SpiErrorCode, SpiResult, TrustedBatchSpi } from "./managed-batch-consumption.js";
import { parseWire } from "./managed-batch.js";

const safeId = /^[A-Za-z0-9_-]{1,128}$/;
const maxBytes = 2 * 1024 * 1024;

async function jsonBody(response: Response): Promise<unknown> {
  if (!response.body || response.redirected) throw new Error("invalid");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("invalid");
      text += decoder.decode(value, { stream: true });
    }
    return parseWire(text + decoder.decode());
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

function statusCode(status: number): SpiErrorCode {
  if (status === 404) return "not_found";
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 409) return "conflict";
  if (status === 410) return "stale";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "invalid";
}

/** Only the registered service transport supplies client identity. L1 owns the retry budget. */
export function createReceiptReader(endpoint: string, request: typeof fetch): Required<TrustedBatchSpi> {
  const base = new URL(endpoint);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    throw new Error("invalid registration");
  }
  const prefix = base.href.replace(/\/+$/, "") + "/spi/batch-receipts/";
  async function read(id: string, suffix: string, { signal }: SpiCallOptions): Promise<SpiResult<unknown>> {
    if (!safeId.test(id)) return { ok: false, code: "invalid" };
    const response = await request(prefix + id + suffix, {
      method: "GET", signal, redirect: "error", headers: { Accept: "application/json" }
    });
    if (response.status !== 200 || response.redirected) {
      void response.body?.cancel().catch(() => undefined);
      return { ok: false, code: statusCode(response.status), httpStatus: response.status };
    }
    try {
      return { ok: true, data: await jsonBody(response) };
    } catch {
      return { ok: false, code: signal.aborted ? "timeout" : "invalid" };
    }
  }
  return {
    getReceipt: (id, opts) => read(id, "", opts),
    getStatus: (id, opts) => read(id, "/status", opts),
    async getPreview(id, logicalId, limit, opts) {
      if (!safeId.test(logicalId) || !Number.isInteger(limit) || limit < 1 || limit > 50) {
        return { ok: false, code: "invalid" };
      }
      return read(id, `/preview?logical_id=${logicalId}&limit=${limit}`, opts);
    }
  };
}
