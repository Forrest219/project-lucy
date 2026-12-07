// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RoleRowPolicyPanel } from "../components/RoleRowPolicyPanel";
import { useRowPolicyPreview } from "../lib/rowPolicyPreview";

/**
 * REQ-0213 SC-01 / HPH-01 — the row-policy page's heavy POSTs
 * (`preview-row-policy`, `templates/batch`) are never auto-retried, the failure
 * state with 「重试」 shows within one second of the response, and a manual
 * retry sends exactly one more request and recovers.
 *
 * The QueryClient here keeps the library default retry (3 attempts with
 * back-off, like App.tsx): any auto-retry would delay the failure state far
 * beyond the 1s assertion window and raise the request counts.
 */

const PREVIEW_URL = "/api/admin/roles/preview-row-policy";
const BATCH_URL = "/api/admin/row-policy/templates/batch";
const TABLE_KEY = "warehouse/fin/fin_ledger";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function gatewayHtml(status: number): Response {
  return new Response(`<html><body>${status}</body></html>`, {
    status,
    headers: { "content-type": "text/html" }
  });
}

function previewOk(): Response {
  return new Response(JSON.stringify({
    ok: true,
    data: { ok: true, candidateDigest: "c1", basePolicyVersion: "b1", tables: [] }
  }));
}

function batchOk(): Response {
  const summary = {
    snapshot: { identity: { configVersion: "c", policyVersion: "p", sourceMapVersion: "s", capabilityDigest: "d" }, state: "ok", problem: null, failures: [] },
    state: "ok",
    templates: [],
    issues: []
  };
  return new Response(JSON.stringify({
    ok: true,
    data: { items: { [TABLE_KEY]: { status: "ok", summary } }, missingCount: 0 }
  }));
}

type Responder = (call: number) => Response;

function renderPanel(responders: { preview: Responder; batch: Responder }) {
  const calls = { preview: 0, batch: 0 };
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === PREVIEW_URL) return responders.preview(++calls.preview);
    if (url === BATCH_URL) {
      return responders.batch(++calls.batch);
    }
    return new Response(JSON.stringify({ ok: false, error: { code: "NOT_FOUND", message: url } }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient();
  const element = (
    <QueryClientProvider client={client}>
      <RoleRowPolicyPanel
        // A table with a policy is shown by default, so the preview request fires on mount.
        tables={[{ connection: "warehouse", schema: "fin", name: "fin_ledger", rowPolicyTemplate: "region_only" }]}
        onChange={() => undefined}
        roleId="analyst"
        previewRole={{ permission_model_version: 2, allow: { tools: ["lucy_query"] } }}
      />
    </QueryClientProvider>
  );
  const view = render(element);
  return { calls, view, element };
}

describe("RoleRowPolicyPanel — heavy POST failure is not auto-retried (SC-01)", () => {
  it.each([504, 503])("%i: each request is sent once, failure state shows within 1s, manual retry succeeds", async (status) => {
    const { calls } = renderPanel({
      preview: (call) => (call === 1 ? gatewayHtml(status) : previewOk()),
      batch: (call) => (call === 1 ? gatewayHtml(status) : batchOk())
    });

    // Default QueryClient retry would keep this pending for seconds; 1s proves no auto-retry.
    await waitFor(() => expect(screen.getByTestId("row-policy-request-failed")).toBeInTheDocument(), { timeout: 1000 });
    expect(screen.getByTestId("row-policy-request-failed")).toHaveTextContent("服务暂不可用，请稍后重试。");
    expect(screen.getByTestId("row-policy-request-retry")).toHaveTextContent("重试");

    // No late auto-retry sneaks in after the failure state is up.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(calls).toEqual({ preview: 1, batch: 1 });

    fireEvent.click(screen.getByTestId("row-policy-request-retry"));
    await waitFor(() => expect(calls).toEqual({ preview: 2, batch: 2 }));
    await waitFor(() => expect(screen.queryByTestId("row-policy-request-failed")).not.toBeInTheDocument());
    expect(calls).toEqual({ preview: 2, batch: 2 });
  });

  it("a failed request is not re-sent on window focus, reconnect or remount; only 「重试」 sends the next one", async () => {
    const { calls, view, element } = renderPanel({
      preview: (call) => (call === 1 ? gatewayHtml(504) : previewOk()),
      batch: (call) => (call === 1 ? gatewayHtml(504) : batchOk())
    });
    await waitFor(() => expect(screen.getByTestId("row-policy-request-failed")).toBeInTheDocument(), { timeout: 1000 });

    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toEqual({ preview: 1, batch: 1 });

    view.unmount();
    render(element);
    await waitFor(() => expect(screen.getByTestId("row-policy-request-failed")).toBeInTheDocument(), { timeout: 1000 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toEqual({ preview: 1, batch: 1 });

    fireEvent.click(screen.getByTestId("row-policy-request-retry"));
    await waitFor(() => expect(calls).toEqual({ preview: 2, batch: 2 }));
    await waitFor(() => expect(screen.queryByTestId("row-policy-request-failed")).not.toBeInTheDocument());
  });

  it("only the failed request is retried", async () => {
    const { calls } = renderPanel({
      preview: () => previewOk(),
      batch: (call) => (call === 1 ? gatewayHtml(504) : batchOk())
    });
    await waitFor(() => expect(screen.getByTestId("row-policy-request-failed")).toBeInTheDocument(), { timeout: 1000 });

    fireEvent.click(screen.getByTestId("row-policy-request-retry"));
    await waitFor(() => expect(screen.queryByTestId("row-policy-request-failed")).not.toBeInTheDocument());
    expect(calls).toEqual({ preview: 1, batch: 2 });
  });

  it("a structured Lucy error keeps its own message and is not retried either", async () => {
    const { calls } = renderPanel({
      preview: () => previewOk(),
      batch: () =>
        new Response(JSON.stringify({ ok: false, error: { code: "WORKLOAD_CAPACITY_BUSY", message: "任务较多，请稍后重试。" } }), { status: 503 })
    });
    await waitFor(() => expect(screen.getByTestId("row-policy-request-failed")).toBeInTheDocument(), { timeout: 1000 });
    expect(screen.getByTestId("row-policy-request-failed")).toHaveTextContent("任务较多，请稍后重试。");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(calls.batch).toBe(1);
  });

  it("happy path: one request each, no failure state, no extra requests", async () => {
    const { calls } = renderPanel({ preview: () => previewOk(), batch: () => batchOk() });
    await waitFor(() => expect(calls).toEqual({ preview: 1, batch: 1 }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByTestId("row-policy-request-failed")).not.toBeInTheDocument();
    expect(calls).toEqual({ preview: 1, batch: 1 });
  });

  it("an in-flight batch request is aborted when the panel unmounts", async () => {
    const inits: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === BATCH_URL) {
        inits.push(init ?? {});
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      }
      return Promise.resolve(previewOk());
    }));
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <RoleRowPolicyPanel
          tables={[{ connection: "warehouse", schema: "fin", name: "fin_ledger", rowPolicyTemplate: "region_only" }]}
          onChange={() => undefined}
          roleId="analyst"
          previewRole={{ permission_model_version: 2, allow: { tools: ["lucy_query"] } }}
        />
      </QueryClientProvider>
    );
    await waitFor(() => expect(inits.length).toBe(1));
    expect(inits[0]!.signal!.aborted).toBe(false);
    view.unmount();
    await waitFor(() => expect(inits[0]!.signal!.aborted).toBe(true));
  });

  it("「重试」re-sends only the ACTIVE confirmation preview, not abandoned drafts' failed ones", async () => {
    const bodies: Array<{ confirmationOnly?: boolean; requestedOnly?: boolean; draft?: number }> = [];
    const seen = new Set<string>();
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === PREVIEW_URL) {
        const body = JSON.parse(String(init?.body));
        bodies.push({ confirmationOnly: body.confirmationOnly, requestedOnly: body.requestedOnly, draft: body.role?.draft });
        const id = `${body.confirmationOnly}/${body.requestedOnly}/${body.role?.draft}`;
        if (!seen.has(id)) {
          seen.add(id);
          return gatewayHtml(504);
        }
        return previewOk();
      }
      if (url === BATCH_URL) return batchOk();
      return new Response("{}", { status: 404 });
    }));
    const tables = [{ connection: "warehouse", schema: "fin", name: "fin_ledger", rowPolicyTemplate: "region_only" }];
    function Harness({ draft }: { draft: number }) {
      // The page's save-confirmation preview: keyed by the current draft.
      useRowPolicyPreview({ roleId: "analyst", previewRole: { draft }, tables, confirmationOnly: true });
      return (
        <RoleRowPolicyPanel
          tables={tables}
          onChange={() => undefined}
          roleId="analyst"
          // The panel's own display query fails too, so the 「重试」 banner shows.
          previewRole={{ permission_model_version: 2 }}
        />
      );
    }
    const client = new QueryClient();
    const view = render(<QueryClientProvider client={client}><Harness draft={1} /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByTestId("row-policy-request-failed")).toBeInTheDocument(), { timeout: 1000 });
    // Edit the draft: draft 1's failed confirmation query goes inactive, draft 2's starts (and fails).
    view.rerender(<QueryClientProvider client={client}><Harness draft={2} /></QueryClientProvider>);
    await waitFor(() => expect(bodies.filter((body) => body.confirmationOnly && body.draft === 2)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 300));

    const before = bodies.length;
    fireEvent.click(screen.getByTestId("row-policy-request-retry"));
    await waitFor(() => expect(bodies.length).toBeGreaterThan(before));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const after = bodies.slice(before);
    expect(after.filter((body) => body.confirmationOnly && body.draft === 1)).toHaveLength(0);
    expect(after.filter((body) => body.confirmationOnly && body.draft === 2)).toHaveLength(1);
    expect(after.filter((body) => body.requestedOnly)).toHaveLength(1);
  });
});
