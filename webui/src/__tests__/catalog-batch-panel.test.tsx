// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CatalogBatchPanel } from "../components/semantic-assets/CatalogBatchPanel";
import {
  createSemanticScope,
  exportSemanticMaintenancePackage,
  startSemanticBatchCheck
} from "../lib/semantic-assets";

vi.mock("../lib/semantic-assets", () => ({
  createSemanticScope: vi.fn(),
  exportSemanticMaintenancePackage: vi.fn(),
  startSemanticBatchCheck: vi.fn(),
  fetchSemanticBatchOperation: vi.fn(),
  cancelSemanticBatchOperation: vi.fn()
}));

const selection = [{ connectionId: "conn", schema: "public", table: "orders" }];

const scope = {
  scopeId: "scope-1",
  createdAt: "2026-12-25T00:00:00.000Z",
  expiresAt: "2026-12-26T00:00:00.000Z",
  baselineDigest: "abcdef0123456789",
  refs: ["conn/public/orders"],
  dependencies: ["dep-1"],
  targets: [],
  dependencyTargets: []
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CatalogBatchPanel SideDrawer", () => {
  it("renders the download drawer with accessible name, preview, export link and closes via X / Esc", async () => {
    vi.mocked(createSemanticScope).mockResolvedValue(scope as never);
    vi.mocked(exportSemanticMaintenancePackage).mockResolvedValue({
      entryCount: 2,
      expiresAt: "2026-12-31T00:00:00.000Z",
      downloadUrl: "/api/semantic-assets/exports/exp-1/download"
    } as never);
    const onClose = vi.fn();
    render(<CatalogBatchPanel open mode="download" selection={selection} onClose={onClose} />);

    const drawer = await screen.findByTestId("catalog-batch-panel");
    expect(screen.getByRole("dialog", { name: "批量下载语义资产" })).toBe(drawer);
    expect(drawer).toHaveAttribute("data-size", "lg");
    expect(screen.getByText(/已选择 1 张表/)).toBeInTheDocument();
    expect(screen.getByTestId("catalog-batch-preview")).toHaveTextContent("conn/public/orders");

    const exportSection = await screen.findByTestId("catalog-batch-export");
    expect(exportSection).toHaveTextContent("包含 2 个条目");
    expect(screen.getByTestId("catalog-batch-download")).toHaveAttribute(
      "href",
      "/api/semantic-assets/exports/exp-1/download"
    );

    fireEvent.click(screen.getByTestId("catalog-batch-panel-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders the check drawer with its own title and operation state", async () => {
    vi.mocked(createSemanticScope).mockResolvedValue(scope as never);
    vi.mocked(startSemanticBatchCheck).mockResolvedValue({
      operationId: "op-1",
      taskId: "task-1",
      scopeId: "scope-1",
      status: "queued",
      selectedCount: 1,
      dependencyCount: 1
    } as never);
    const onClose = vi.fn();
    render(<CatalogBatchPanel open mode="check" selection={selection} onClose={onClose} />);

    expect(await screen.findByRole("dialog", { name: "批量校验语义资产" })).toBeInTheDocument();
    expect(await screen.findByTestId("catalog-batch-check")).toHaveTextContent("任务状态：queued");
    expect(screen.getByTestId("catalog-batch-cancel")).toBeInTheDocument();
  });
});
