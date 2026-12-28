// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownPreview } from "../components/MarkdownPreview";

describe("MarkdownPreview declarative help diagrams", () => {
  it("renders whitelisted diagram fences as declarative SVG figures without iframes", () => {
    const markdown = [
      "## 1.2 架构拓扑",
      "",
      "```diagram:lucy-architecture",
      "ASCII fallback text",
      "```",
      "",
      "## 1.7 问询流转",
      "",
      "```diagram:mcp-query-flow",
      "ASCII flow",
      "```",
      "",
      "## 3.5 推荐操作顺序",
      "",
      "```diagram:access-setup-order",
      "ASCII steps",
      "```"
    ].join("\n");

    const { container } = render(<MarkdownPreview markdown={markdown} />);

    for (const id of ["lucy-architecture", "mcp-query-flow", "access-setup-order"]) {
      const fig = screen.getByTestId(`help-diagram-${id}`);
      expect(fig.tagName).toBe("FIGURE");
      expect(fig.querySelector("svg")).not.toBeNull();
    }
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelectorAll("pre code")).toHaveLength(0);
  });

  it("falls back safely to a standard code block for unknown diagram identifiers", () => {
    const markdown = [
      "```diagram:unknown-widget",
      "plain ascii fallback",
      "```"
    ].join("\n");

    const { container } = render(<MarkdownPreview markdown={markdown} />);

    expect(screen.queryByRole("figure")).toBeNull();
    const code = container.querySelector("pre code");
    expect(code).not.toBeNull();
    expect(code?.textContent).toBe("plain ascii fallback");
  });
});
