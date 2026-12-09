// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CapacityBusyNotice } from "../components/CapacityBusyNotice";
import { ApiError } from "../lib/apiClient";

afterEach(cleanup);
const busy = new ApiError({ code: "WORKLOAD_CAPACITY_BUSY", message: "任务较多，请稍后重试。" });

describe("RWD-FUP-07 CapacityBusyNotice", () => {
  it("shows the auto-retry status only while a busy failure is being retried", () => {
    const { rerender } = render(<CapacityBusyNotice query={{ isFetching: true, failureReason: busy }} />);
    expect(screen.getByTestId("capacity-busy-notice").textContent).toContain("服务忙碌，正在自动重试");
    rerender(<CapacityBusyNotice query={{ isFetching: false, failureReason: busy }} />);
    expect(screen.queryByTestId("capacity-busy-notice")).toBeNull();
    rerender(
      <CapacityBusyNotice
        query={{ isFetching: true, failureReason: new ApiError({ code: "FORBIDDEN", message: "无权限" }) }}
      />
    );
    expect(screen.queryByTestId("capacity-busy-notice")).toBeNull();
  });
});
