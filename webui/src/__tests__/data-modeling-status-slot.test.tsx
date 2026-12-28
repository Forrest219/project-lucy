// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataModelingStatusSlot } from "../components/DataModelingStatusSlot";
import { PublishWorkbench } from "../pages/publish/PublishWorkbench";

function heldResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => { resolve = done; });
  return { promise, resolve };
}

function mount(enabled?: boolean) {
  const onJump = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <DataModelingStatusSlot enabled={enabled} onJumpToStagedBatch={onJump} />
    </QueryClientProvider>
  );
  return { onJump, client };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("REQ-0250 SC-07 / SC-08 status slot", () => {
  it("remains hidden until enabled, then shows refresh progress and preserves the staged jump", async () => {
    const initial = heldResponse();
    const refresh = heldResponse();
    const fetch = vi.fn().mockReturnValueOnce(initial.promise).mockReturnValueOnce(refresh.promise);
    vi.stubGlobal("fetch", fetch);
    const { onJump } = mount();
    expect(screen.queryByTestId("data-modeling-status-slot")).not.toBeInTheDocument();
    const summary = { enabled: true, engineUnavailable: false };
    initial.resolve(Response.json({ ok: true, data: {
      ...summary, totalCount: 1, items: [{
        product_id: "p_orders", batch_id: "stg_123", status: "in_review",
        sync_state: "staged", freshness_state: "unknown"
      }]
    } }));
    const button = await screen.findByTestId("modeling-status-refresh-btn");
    fireEvent.click(button);
    expect(await screen.findByTestId("modeling-status-loading-state")).toBeVisible();
    expect(button).toBeDisabled();
    fireEvent.click(screen.getByTestId("modeling-status-jump-p_orders"));
    expect(onJump).toHaveBeenCalledWith("stg_123", "p_orders");
    refresh.resolve(Response.json({ ok: true, data: { ...summary, totalCount: 0, items: [] } }));
    expect(await screen.findByTestId("modeling-status-empty-state")).toBeVisible();
    expect(screen.queryByTestId("modeling-status-loading-state")).not.toBeInTheDocument();
    expect(button).toBeEnabled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("opens a newly staged workbench batch and can locate the same batch after closing it", async () => {
    let available = false;
    const success = (data: unknown) => Response.json({ ok: true, data });
    const batch = {
      batchId: "stg_123", product: { id: "p_orders", name: "Orders" }, status: "staged", viewNames: ["orders"],
      evidenceSummary: { check_result: "PASS", row_policy_preservation: "PASS" }
    };
    vi.stubGlobal("fetch", vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith("/data-modeling/status")) return success({
        enabled: true, engineUnavailable: false, items: [
          { product_id: "p_orders", batch_id: batch.batchId, sync_state: "staged", status: "in_review" }
        ]
      });
      if (String(url).endsWith("/data-modeling/staging")) return success({
        enabled: true, pendingCount: available ? 1 : 0, batches: available ? [batch] : []
      });
      return Response.json({ ok: false, error: { code: "NOT_FOUND", message: "Not found" } }, { status: 404 });
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    try {
      render(<QueryClientProvider client={client}><MemoryRouter><PublishWorkbench /></MemoryRouter></QueryClientProvider>);
      await screen.findByTestId("staging-empty-state");
      const jump = await screen.findByTestId("modeling-status-jump-p_orders");
      available = true;
      fireEvent.click(jump);
      expect(await screen.findByTestId("staging-batch-detail")).toBeVisible();
      fireEvent.click(screen.getByTestId("staging-inspect-stg_123"));
      expect(screen.queryByTestId("staging-batch-detail")).not.toBeInTheDocument();
      fireEvent.click(jump);
      expect(await screen.findByTestId("staging-batch-detail")).toBeVisible();
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("does not issue a request or flash a loading slot when explicitly disabled", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    mount(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByTestId("data-modeling-status-slot")).not.toBeInTheDocument();
  });

  it.each([
    [404, null],
    [403, "modeling-status-permission-denied-state"],
    [503, "modeling-status-error-state"]
  ] as const)("maps HTTP %i without flashing an unknown module", async (status, state) => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({
      ok: false, error: { code: status === 404 ? "DATA_MODELING_MODULE_DISABLED" : "unavailable", message: "Unavailable" }
    }, { status })));
    const { client } = mount();
    expect(screen.queryByTestId("modeling-status-loading-state")).not.toBeInTheDocument();
    await waitFor(() => expect(client.isFetching()).toBe(0));
    if (state) expect(await screen.findByTestId(state)).toBeVisible();
    else expect(screen.queryByTestId("data-modeling-status-slot")).not.toBeInTheDocument();
  });
});
