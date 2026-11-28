// @vitest-environment jsdom
// REQ-0123 Batch D / P2-02: `/` focuses primary search on list pages.

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  isEditableKeyboardTarget,
  SearchSlashHint,
  useSlashFocusSearch
} from "../lib/slashFocusSearch";

function SearchHarness() {
  const ref = useRef<HTMLInputElement | null>(null);
  useSlashFocusSearch(ref);
  return (
    <div>
      <button type="button" data-testid="outside">outside</button>
      <span className="pl-search-with-slash-hint">
        <input ref={ref} data-testid="primary-search" aria-label="搜索" />
        <SearchSlashHint />
      </span>
      <textarea data-testid="other-textarea" />
    </div>
  );
}

afterEach(() => {
  cleanup();
});

describe("useSlashFocusSearch", () => {
  it("focuses the primary search when `/` is pressed outside editable fields", () => {
    render(<SearchHarness />);
    screen.getByTestId("outside").focus();
    fireEvent.keyDown(window, { key: "/" });
    expect(screen.getByTestId("primary-search")).toHaveFocus();
    expect(screen.getByTestId("search-slash-hint")).toHaveTextContent("/");
  });

  it("ignores `/` while typing in another input or textarea", () => {
    render(<SearchHarness />);
    const textarea = screen.getByTestId("other-textarea");
    textarea.focus();
    fireEvent.keyDown(textarea, { key: "/" });
    expect(screen.getByTestId("primary-search")).not.toHaveFocus();
  });

  it("treats input/textarea/select/contenteditable as editable targets", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);
    const plain = document.createElement("div");
    expect(isEditableKeyboardTarget(input)).toBe(true);
    expect(isEditableKeyboardTarget(textarea)).toBe(true);
    expect(isEditableKeyboardTarget(select)).toBe(true);
    // jsdom may not flip `isContentEditable`; the attribute closest() path still counts.
    expect(isEditableKeyboardTarget(editable)).toBe(true);
    editable.remove();
    expect(isEditableKeyboardTarget(plain)).toBe(false);
    expect(isEditableKeyboardTarget(null)).toBe(false);
  });
});
