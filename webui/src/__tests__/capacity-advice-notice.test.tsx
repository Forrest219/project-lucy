// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CapacityAdviceNotice } from "../components/CapacityAdviceNotice";

describe("REQ-0374 G6: CapacityAdviceNotice", () => {
  it("renders nothing for ok, unmeasured, or null", () => {
    const { container, rerender } = render(<CapacityAdviceNotice capacity={null} />);
    expect(container.firstChild).toBeNull();

    rerender(
      <CapacityAdviceNotice
        capacity={{
          state: "ok",
          bytes: 300,
          chars: 100,
          estTokens: 100,
          recommendTokens: 4000,
          reportId: "rpt-1",
          configVersion: "v1",
          contentSha256: "abc"
        }}
      />
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <CapacityAdviceNotice
        capacity={{
          state: "unmeasured",
          reason: "not_configured",
          bytes: 300,
          chars: 100,
          estTokens: 100,
          recommendTokens: null,
          reportId: null,
          configVersion: null,
          contentSha256: "abc"
        }}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders inline advice with estimate label for single-file advise", () => {
    render(
      <CapacityAdviceNotice
        capacity={{
          state: "advise",
          bytes: 15000,
          chars: 5000,
          estTokens: 5000,
          recommendTokens: 4000,
          reportId: "rpt-1",
          configVersion: "v1",
          contentSha256: "abc",
          hint: "容量建议：当前估算约 5000 tokens，超过建议值 4000 tokens（估算值）；建议入口放摘要，细节拆到引用文件或多个页面。"
        }}
      />
    );
    const notice = screen.getByTestId("capacity-advice-notice");
    expect(notice.textContent).toContain("5000 tokens");
    expect(notice.textContent).toContain("建议值 4000 tokens");
    expect(notice.textContent).toContain("估算值");
  });

  it("renders top 5 exceeded paths with notranslate defense for multi-YAML advise", () => {
    render(
      <CapacityAdviceNotice
        capacity={{
          state: "advise",
          recommendTokens: 4000,
          reportId: "rpt-1",
          configVersion: "v1",
          totalExceeded: 8,
          hint: "容量建议：有 8 个文件超过建议值 4000 tokens（估算值）；建议入口放摘要，细节拆到引用文件或多个页面。",
          exceeded: [
            { path: "semantic-layer/uat374/t_big_a.yaml", state: "advise", bytes: 36000, chars: 12000, estTokens: 12000, recommendTokens: 4000, reportId: "rpt-1", configVersion: "v1", contentSha256: "1" },
            { path: "semantic-layer/uat374/t_big_b.yaml", state: "advise", bytes: 24000, chars: 8000, estTokens: 8000, recommendTokens: 4000, reportId: "rpt-1", configVersion: "v1", contentSha256: "2" },
            { path: "semantic-layer/uat374/t_big_c.yaml", state: "advise", bytes: 18000, chars: 6000, estTokens: 6000, recommendTokens: 4000, reportId: "rpt-1", configVersion: "v1", contentSha256: "3" },
            { path: "semantic-layer/uat374/t_big_d.yaml", state: "advise", bytes: 18000, chars: 6000, estTokens: 6000, recommendTokens: 4000, reportId: "rpt-1", configVersion: "v1", contentSha256: "4" },
            { path: "semantic-layer/uat374/t_big_e.yaml", state: "advise", bytes: 14400, chars: 4800, estTokens: 4800, recommendTokens: 4000, reportId: "rpt-1", configVersion: "v1", contentSha256: "5" }
          ]
        }}
      />
    );
    const list = screen.getByTestId("capacity-advice-exceeded-list");
    expect(list.querySelectorAll("li").length).toBe(5);
    expect(list.textContent).toContain("semantic-layer/uat374/t_big_a.yaml");
    expect(list.querySelector("code")?.getAttribute("translate")).toBe("no");
  });
});
