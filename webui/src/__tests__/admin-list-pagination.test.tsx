/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AdminListPagination } from "../components/AdminListPagination";

describe("AdminListPagination", () => {
  it("shows range summary and navigates pages with ghost buttons", () => {
    const onPageChange = vi.fn();

    render(
      <AdminListPagination
        page={{ page: 2, pageSize: 50, total: 120 }}
        onPageChange={onPageChange}
        testId="test-pagination"
      />
    );

    expect(screen.getByTestId("test-pagination-summary").textContent).toContain("显示 51–100 / 120");
    expect((screen.getByTestId("test-pagination-prev") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("test-pagination-next"));
    expect(onPageChange).toHaveBeenCalledWith(3);
  });

  it("hides next on the last page", () => {
    render(
      <AdminListPagination
        page={{ page: 3, pageSize: 50, total: 120 }}
        onPageChange={() => {}}
        testId="test-pagination"
      />
    );

    expect((screen.getByTestId("test-pagination-next") as HTMLButtonElement).disabled).toBe(true);
  });
});