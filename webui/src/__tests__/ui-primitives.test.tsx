// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Button,
  ConfirmDialog,
  ConfirmDialogHost,
  DataGrid,
  EmptyState,
  SortableTh,
  requestConfirm,
  toggleDataGridSort,
  type DataGridSortState
} from "../components/ui";
import { useState } from "react";

afterEach(() => {
  cleanup();
});

describe("Button", () => {
  it("maps variants and sizes to pl-btn classes", () => {
    render(
      <Button variant="danger-ghost" size="lg" data-testid="btn">
        删除
      </Button>
    );
    const btn = screen.getByTestId("btn");
    expect(btn).toHaveClass("pl-btn--danger-ghost");
    expect(btn).toHaveClass("pl-btn--lg");
  });

  it("blocks clicks when disabledReason is set", () => {
    const onClick = vi.fn();
    render(
      <Button disabledReason="请先选择对象" onClick={onClick} data-testid="btn">
        提交
      </Button>
    );
    fireEvent.click(screen.getByTestId("btn"));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByTestId("btn")).toHaveAttribute("aria-disabled", "true");
  });
});

describe("ConfirmDialog", () => {
  it("renders impact items and confirms", () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        title="确认撤销 Token"
        description="此操作不可撤销。"
        impactItems={["将撤销 3 个 Token"]}
        confirmLabel="确认撤销 3 个 Token"
        onConfirm={onConfirm}
        onOpenChange={onOpenChange}
      />
    );
    expect(screen.getByTestId("confirm-dialog-impact")).toHaveTextContent("将撤销 3 个 Token");
    fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("requires typed match before confirm", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="确认删除"
        description="危险"
        requireTextMatch="DELETE"
        confirmLabel="确认删除"
        onConfirm={onConfirm}
        onOpenChange={() => {}}
      />
    );
    const confirm = screen.getByTestId("confirm-dialog-confirm");
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByTestId("confirm-dialog-match-input"), { target: { value: "DELETE" } });
    expect(confirm).not.toBeDisabled();
  });
});

describe("EmptyState", () => {
  it("renders no-data and no-match kinds with optional action", () => {
    const { rerender } = render(
      <EmptyState kind="no-data" title="暂无数据" description="还没有记录" />
    );
    expect(screen.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-data");
    expect(screen.getByText("暂无数据")).toBeInTheDocument();

    rerender(
      <EmptyState
        kind="no-match"
        title="无命中"
        action={<button type="button">清除筛选</button>}
      />
    );
    expect(screen.getByTestId("empty-state")).toHaveAttribute("data-kind", "no-match");
    expect(screen.getByRole("button", { name: "清除筛选" })).toBeInTheDocument();
  });
});

describe("DataGrid sort / aria-sort", () => {
  it("cycles aria-sort via SortableTh and toggleDataGridSort", () => {
    expect(toggleDataGridSort(null, "name")).toEqual({ columnId: "name", direction: "asc" });
    expect(toggleDataGridSort({ columnId: "name", direction: "asc" }, "name")).toEqual({
      columnId: "name",
      direction: "desc"
    });
    expect(toggleDataGridSort({ columnId: "name", direction: "desc" }, "name")).toBeNull();
    expect(toggleDataGridSort({ columnId: "name", direction: "asc" }, "updatedAt")).toEqual({
      columnId: "updatedAt",
      direction: "asc"
    });

    function Harness() {
      const [sortState, setSortState] = useState<DataGridSortState>(null);
      return (
        <table>
          <thead>
            <tr>
              <SortableTh columnId="name" sortState={sortState} onSortChange={setSortState}>
                名称
              </SortableTh>
            </tr>
          </thead>
        </table>
      );
    }

    render(<Harness />);
    const th = screen.getByRole("columnheader");
    expect(th).toHaveAttribute("aria-sort", "none");
    fireEvent.click(screen.getByTestId("data-grid-sort-name"));
    expect(th).toHaveAttribute("aria-sort", "ascending");
    fireEvent.click(screen.getByTestId("data-grid-sort-name"));
    expect(th).toHaveAttribute("aria-sort", "descending");
    fireEvent.click(screen.getByTestId("data-grid-sort-name"));
    expect(th).toHaveAttribute("aria-sort", "none");
  });

  it("sorts declarative DataGrid rows and marks numeric columns", () => {
    render(
      <DataGrid
        data-testid="demo-grid"
        rows={[
          { id: "b", name: "Beta", score: 2 },
          { id: "a", name: "Alpha", score: 10 }
        ]}
        getRowKey={(row) => row.id}
        columns={[
          { id: "name", header: "名称", sortable: true },
          { id: "score", header: "分数", sortable: true, numeric: true }
        ]}
      />
    );

    fireEvent.click(screen.getByTestId("data-grid-sort-name"));
    const rowsAsc = screen.getAllByTestId("data-grid-row");
    expect(rowsAsc[0]).toHaveTextContent("Alpha");
    expect(rowsAsc[1]).toHaveTextContent("Beta");

    fireEvent.click(screen.getByTestId("data-grid-sort-score"));
    const scoreHeader = screen.getByTestId("data-grid-sort-score").closest("th");
    expect(scoreHeader).toHaveAttribute("aria-sort", "ascending");
    expect(scoreHeader).toHaveClass("pl-data-grid-th--numeric");
    const rowsByScore = screen.getAllByTestId("data-grid-row");
    expect(rowsByScore[0]).toHaveTextContent("Beta");
    expect(rowsByScore[1]).toHaveTextContent("Alpha");
  });
});

describe("requestConfirm bridge", () => {
  it("resolves false when host is not mounted", async () => {
    await expect(
      requestConfirm({
        title: "确认",
        description: "无宿主",
        confirmLabel: "确认"
      })
    ).resolves.toBe(false);
  });

  it("opens ConfirmDialogHost and resolves on confirm / cancel", async () => {
    render(<ConfirmDialogHost />);

    const pending = requestConfirm({
      title: "确认离开",
      description: "有未保存修改",
      confirmLabel: "确认离开",
      tone: "warning"
    });
    expect(await screen.findByTestId("confirm-dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
    await expect(pending).resolves.toBe(true);

    const cancelled = requestConfirm({
      title: "确认删除",
      description: "危险",
      confirmLabel: "确认删除"
    });
    await screen.findByTestId("confirm-dialog");
    fireEvent.click(screen.getByTestId("confirm-dialog-cancel"));
    await expect(cancelled).resolves.toBe(false);
    await waitFor(() => {
      expect(screen.queryByTestId("confirm-dialog")).not.toBeInTheDocument();
    });
  });
});
