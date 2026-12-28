import { describe, expect, it, vi } from "vitest";
import { isReplaySafeSessionTool } from "../proxy/mcp-proxy.js";
import {
  MCP_SESSION_EXPIRED,
  MCP_SESSION_EXPIRED_ACTION,
  MCP_SESSION_EXPIRED_SESSION_STATE,
  McpNonIdempotentSessionExpiredError,
  McpSessionExpiredError,
  McpSessionReinitFailedError,
  McpSessionReinitLoopError,
  buildMcpSessionExpiredPayload,
  executeWithSingleSessionReinit,
  isSessionExpiredError,
  isSessionExpiredResponse
} from "../runtime/mcp-session-resilience.js";

describe("REQ-0319 explicit replaySafe metadata", () => {
  it("replays only non-write tools and fails closed for a missing tool name", () => {
    expect(isReplaySafeSessionTool("gov_concept_get")).toBe(true);
    expect(isReplaySafeSessionTool("gov_semantic_publish")).toBe(false);
    expect(isReplaySafeSessionTool("gov_connection_tables_apply")).toBe(false);
    expect(isReplaySafeSessionTool(undefined)).toBe(false);
    expect(isReplaySafeSessionTool("unknown_tool_xyz")).toBe(false);
  });
});

describe("REQ-0319 MCP_SESSION_EXPIRED structured payload", () => {
  it("builds the machine-readable payload with required flags", () => {
    const payload = buildMcpSessionExpiredPayload();
    expect(payload).toEqual({
      ok: false,
      code: MCP_SESSION_EXPIRED,
      message: expect.any(String),
      retryable: true,
      action: "reinitialize",
      sessionState: "expired_after_reload",
      error: {
        code: MCP_SESSION_EXPIRED,
        message: expect.any(String),
        retryable: true,
        action: "reinitialize",
        sessionState: "expired_after_reload"
      }
    });
    expect(payload.action).toBe(MCP_SESSION_EXPIRED_ACTION);
    expect(payload.sessionState).toBe(MCP_SESSION_EXPIRED_SESSION_STATE);
    expect(payload.error.message).toBe(payload.message);
    expect(JSON.parse(JSON.stringify(payload))).toEqual(payload);
  });

  it("carries optional requestId/reloadGeneration and custom message", () => {
    const payload = buildMcpSessionExpiredPayload({
      message: "  session expired  ",
      requestId: "req-9",
      reloadGeneration: 12
    });
    expect(payload.message).toBe("session expired");
    expect(payload.requestId).toBe("req-9");
    expect(payload.reloadGeneration).toBe(12);
    expect(payload.error).toMatchObject({
      message: "session expired",
      requestId: "req-9",
      reloadGeneration: 12
    });
  });
});

describe("REQ-0319 isSessionExpiredResponse", () => {
  it("detects the structured payload as JSON text, Buffer, and parsed object", () => {
    const payload = buildMcpSessionExpiredPayload({ requestId: "r1" });
    const text = JSON.stringify(payload);
    expect(isSessionExpiredResponse(404, payload)).toBe(true);
    expect(isSessionExpiredResponse(404, text)).toBe(true);
    expect(isSessionExpiredResponse(404, Buffer.from(text))).toBe(true);
    expect(isSessionExpiredResponse(200, { error: { code: "MCP_SESSION_EXPIRED" } })).toBe(true);
    expect(
      isSessionExpiredResponse(500, { error: { data: { reason: "MCP_SESSION_EXPIRED" } } })
    ).toBe(true);
    expect(
      isSessionExpiredResponse(404, { error: { data: { sessionState: "expired_after_reload" } } })
    ).toBe(true);
    expect(
      isSessionExpiredResponse(404, 'data: {"error":{"code":"MCP_SESSION_EXPIRED"}}\n')
    ).toBe(true);
  });

  it("detects legacy 404 session-expired signatures", () => {
    expect(isSessionExpiredResponse(404, "Unknown MCP session: abc123")).toBe(true);
    expect(isSessionExpiredResponse(404, Buffer.from("Unknown MCP session: abc123"))).toBe(true);
    expect(isSessionExpiredResponse(404, "initialize request is required")).toBe(true);
    expect(isSessionExpiredResponse(404, "Mcp-Session-Id expired")).toBe(true);
    expect(isSessionExpiredResponse(404, { error: { message: "Unknown MCP session" } })).toBe(true);
    expect(
      isSessionExpiredResponse(404, JSON.stringify({ error: { message: "Unknown MCP session" } }))
    ).toBe(true);
  });

  it("detects the legacy proxy upstream_session_required + upstreamStatus 404 shape", () => {
    const legacyProxyBody = {
      jsonrpc: "2.0",
      id: "1",
      error: {
        code: -32003,
        message: "KTX upstream rejected the request",
        data: {
          reason: "upstream_session_required",
          upstreamStatus: 404,
          hint: "Re-run initialize and use the Mcp-Session-Id from that response."
        }
      }
    };
    // The proxy used to emit HTTP 200 with the embedded upstream status.
    expect(isSessionExpiredResponse(200, legacyProxyBody)).toBe(true);
    expect(isSessionExpiredResponse(200, JSON.stringify(legacyProxyBody))).toBe(true);
    expect(isSessionExpiredResponse(404, legacyProxyBody)).toBe(true);
    // A 400 handshake refusal is not a session-expired 404 signature.
    expect(
      isSessionExpiredResponse(400, {
        error: { data: { reason: "upstream_session_required", upstreamStatus: 400 } }
      })
    ).toBe(false);
  });

  it("does not misclassify ordinary responses", () => {
    expect(isSessionExpiredResponse(200, { ok: true, result: "fine" })).toBe(false);
    expect(isSessionExpiredResponse(200, "OK")).toBe(false);
    expect(isSessionExpiredResponse(404, "Not Found")).toBe(false);
    expect(isSessionExpiredResponse(404, { error: { code: "NOT_FOUND" } })).toBe(false);
    expect(isSessionExpiredResponse(500, "Unknown MCP session: abc")).toBe(false);
    expect(isSessionExpiredResponse(404, undefined)).toBe(false);
    expect(isSessionExpiredResponse(404, null)).toBe(false);
  });

  it("classifies thrown errors", () => {
    expect(isSessionExpiredError(new McpSessionExpiredError())).toBe(true);
    expect(isSessionExpiredError({ code: "MCP_SESSION_EXPIRED" })).toBe(true);
    expect(isSessionExpiredError({ sessionState: "expired_after_reload" })).toBe(true);
    expect(
      isSessionExpiredError(Object.assign(new Error("gone"), { statusCode: 404, body: "Unknown MCP session" }))
    ).toBe(true);
    expect(
      isSessionExpiredError(Object.assign(new Error("Unknown MCP session: abc"), { statusCode: 404 }))
    ).toBe(true);
    expect(isSessionExpiredError(new Error("ordinary failure"))).toBe(false);
    expect(
      isSessionExpiredError(Object.assign(new Error("Unknown MCP session"), { statusCode: 500 }))
    ).toBe(false);
  });
});

describe("REQ-0319 executeWithSingleSessionReinit", () => {
  it("rebuilds once and retries an idempotent read after a thrown expiry error", async () => {
    const order: string[] = [];
    const contexts: Array<{ attempt: number; reinitialized: boolean }> = [];
    const execute = vi.fn(async (context: { attempt: 0 | 1; reinitialized: boolean }) => {
      contexts.push(context);
      order.push(`execute-${context.attempt}`);
      if (context.attempt === 0) throw new McpSessionExpiredError();
      return { rows: [42] };
    });
    const reinitialize = vi.fn(async () => {
      order.push("reinitialize");
      return "fresh-session";
    });

    const result = await executeWithSingleSessionReinit({
      isIdempotent: true,
      execute,
      reinitialize
    });

    expect(result).toEqual({ rows: [42] });
    expect(order).toEqual(["execute-0", "reinitialize", "execute-1"]);
    expect(contexts).toEqual([
      { attempt: 0, reinitialized: false },
      { attempt: 1, reinitialized: true }
    ]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).toHaveBeenCalledTimes(1);
    expect(reinitialize).toHaveBeenCalledWith({ reason: "MCP_SESSION_EXPIRED", attempt: 1 });
  });

  it("detects a legacy 404 response returned by an idempotent request and retries once", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ status: 404, body: "Unknown MCP session: legacy-id" })
      .mockResolvedValueOnce({ status: 200, body: { ok: true, data: "answer" } });
    const reinitialize = vi.fn().mockResolvedValue(undefined);

    const result = await executeWithSingleSessionReinit({
      isIdempotent: true,
      execute,
      reinitialize
    });

    expect(result).toEqual({ status: 200, body: { ok: true, data: "answer" } });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("detects a structured payload returned by an idempotent request and retries once", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ status: 404, body: buildMcpSessionExpiredPayload() })
      .mockResolvedValueOnce({ status: 200, body: { ok: true } });
    const reinitialize = vi.fn().mockResolvedValue(undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).resolves.toEqual({ status: 200, body: { ok: true } });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("anti-loop guard: rebuilds at most once and stops when the retry stays expired", async () => {
    const execute = vi.fn(async () => {
      throw new McpSessionExpiredError();
    });
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).rejects.toBeInstanceOf(McpSessionReinitLoopError);
    expect(reinitialize).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(2);

    try {
      await executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize });
    } catch (error) {
      expect(error).toBeInstanceOf(McpSessionReinitLoopError);
      const typed = error as McpSessionReinitLoopError;
      expect(typed.code).toBe("MCP_SESSION_REINIT_LOOP");
      expect(typed.reinitialized).toBe(true);
      expect(typed.antiLoopGuard).toBe(true);
    }
  });

  it("anti-loop guard also stops when repeated structured responses stay expired", async () => {
    const execute = vi.fn(async () => ({
      status: 404,
      body: buildMcpSessionExpiredPayload()
    }));
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).rejects.toBeInstanceOf(McpSessionReinitLoopError);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("non-idempotent write: rebuilds session once and NEVER replays the write", async () => {
    const execute = vi.fn(async () => {
      throw new McpSessionExpiredError();
    });
    const reinitialize = vi.fn(async () => undefined);

    let caught: unknown;
    try {
      await executeWithSingleSessionReinit({
        isIdempotent: false,
        execute,
        reinitialize
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(McpNonIdempotentSessionExpiredError);
    const typed = caught as McpNonIdempotentSessionExpiredError;
    expect(typed.code).toBe(MCP_SESSION_EXPIRED);
    expect(typed.reinitialized).toBe(true);
    expect(typed.replayed).toBe(false);
    expect(typed.nonIdempotent).toBe(true);
    expect(typed.retryable).toBe(false);
    expect(typed.action).toBe("reinitialize");
    expect(typed.sessionState).toBe("expired_after_reload");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("non-idempotent write: rebuilds session once for a legacy 404 and does not replay", async () => {
    const execute = vi.fn(async () => ({
      status: 404,
      body: JSON.stringify({
        error: { data: { reason: "upstream_session_required", upstreamStatus: 404 } }
      })
    }));
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: false, execute, reinitialize })
    ).rejects.toBeInstanceOf(McpNonIdempotentSessionExpiredError);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("returns immediately without reinit when the first attempt succeeds", async () => {
    const execute = vi.fn(async () => ({ ok: true }));
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).resolves.toEqual({ ok: true });
    await expect(
      executeWithSingleSessionReinit({ isIdempotent: false, execute, reinitialize })
    ).resolves.toEqual({ ok: true });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).not.toHaveBeenCalled();
  });

  it("propagates non-session errors unchanged without reinit or retry", async () => {
    const boom = new Error("upstream 500");
    const execute = vi.fn(async () => {
      throw boom;
    });
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).rejects.toBe(boom);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).not.toHaveBeenCalled();
  });

  it("does not retry non-session failures returned as errors", async () => {
    const execute = vi.fn(async () => ({
      status: 500,
      body: JSON.stringify({ error: { code: "UPSTREAM_FAILED" } })
    }));
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).resolves.toMatchObject({ status: 500 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).not.toHaveBeenCalled();
  });

  it("throws typed McpSessionReinitFailedError when reinitialize itself fails and never replays", async () => {
    const sessionError = new McpSessionExpiredError();
    const execute = vi.fn(async () => {
      throw sessionError;
    });
    const cause = new Error("initialize handshake failed");
    const reinitialize = vi.fn(async () => {
      throw cause;
    });

    let caught: unknown;
    try {
      await executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(McpSessionReinitFailedError);
    const typed = caught as McpSessionReinitFailedError;
    expect(typed.code).toBe("MCP_SESSION_REINIT_FAILED");
    expect(typed.reinitialized).toBe(false);
    expect(typed.cause).toBe(cause);
    expect(typed.nonIdempotent).toBe(false);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).toHaveBeenCalledTimes(1);

    // Non-idempotent write: reinit failure still must not replay.
    const writeExecute = vi.fn(async () => {
      throw new McpSessionExpiredError();
    });
    const writeReinit = vi.fn(async () => {
      throw cause;
    });
    await expect(
      executeWithSingleSessionReinit({
        isIdempotent: false,
        execute: writeExecute,
        reinitialize: writeReinit
      })
    ).rejects.toBeInstanceOf(McpSessionReinitFailedError);
    expect(writeExecute).toHaveBeenCalledTimes(1);
    expect(writeReinit).toHaveBeenCalledTimes(1);
  });

  it("cross-layer anti-loop: an error already carrying reinitialized=true is not rebuilt again", async () => {
    const execute = vi.fn(async () => {
      throw new McpSessionReinitLoopError();
    });
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).rejects.toBeInstanceOf(McpSessionReinitLoopError);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).not.toHaveBeenCalled();

    const writeExecute = vi.fn(async () => {
      throw new McpNonIdempotentSessionExpiredError();
    });
    const writeReinit = vi.fn(async () => undefined);
    await expect(
      executeWithSingleSessionReinit({
        isIdempotent: false,
        execute: writeExecute,
        reinitialize: writeReinit
      })
    ).rejects.toBeInstanceOf(McpNonIdempotentSessionExpiredError);
    expect(writeExecute).toHaveBeenCalledTimes(1);
    expect(writeReinit).not.toHaveBeenCalled();
  });

  it("detects legacy error shapes (statusCode 404 + body/message)", async () => {
    const execute = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error("session gone"), {
          statusCode: 404,
          body: "Unknown MCP session: legacy"
        })
      )
      .mockResolvedValueOnce("ok");
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).resolves.toBe("ok");
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("does NOT misclassify HTTP 200 success JSON/text mentioning MCP_SESSION_EXPIRED", async () => {
    const okJson = {
      status: 200,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: { content: [{ type: "text", text: "Audit row mentions MCP_SESSION_EXPIRED" }] }
      })
    };
    expect(isSessionExpiredResponse(okJson.status, okJson.body)).toBe(false);
    expect(
      isSessionExpiredResponse(200, "plain text log line containing MCP_SESSION_EXPIRED")
    ).toBe(false);

    const execute = vi.fn(async () => okJson);
    const reinitialize = vi.fn(async () => undefined);
    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).resolves.toEqual(okJson);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).not.toHaveBeenCalled();
  });

  it("detects flat { status: 404, code: MCP_SESSION_EXPIRED } return values", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        status: 404,
        code: MCP_SESSION_EXPIRED,
        message: "session expired"
      })
      .mockResolvedValueOnce({ status: 200, ok: true });
    const reinitialize = vi.fn(async () => undefined);

    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).resolves.toEqual({ status: 200, ok: true });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(reinitialize).toHaveBeenCalledTimes(1);
  });

  it("does not re-trigger reinit on McpSessionReinitFailedError in an outer wrapper", async () => {
    const innerFailed = new McpSessionReinitFailedError();
    expect(isSessionExpiredError(innerFailed)).toBe(false);
    expect(isSessionExpiredError("MCP_SESSION_EXPIRED")).toBe(true);

    const execute = vi.fn(async () => {
      throw innerFailed;
    });
    const reinitialize = vi.fn(async () => undefined);
    await expect(
      executeWithSingleSessionReinit({ isIdempotent: true, execute, reinitialize })
    ).rejects.toBe(innerFailed);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reinitialize).not.toHaveBeenCalled();
  });
});
