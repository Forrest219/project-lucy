// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useDebouncedSearchValue,
  useDebouncedStringTuple,
  useStablePage
} from "../lib/useDebouncedSearchValue";

describe("useDebouncedSearchValue", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the previous value until typing settles", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebouncedSearchValue(value, 300), {
      initialProps: { value: "" }
    });

    rerender({ value: "a" });
    expect(result.current).toBe("");
    rerender({ value: "ab" });
    expect(result.current).toBe("");

    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(result.current).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe("ab");
  });

  it("applies a cleared value immediately", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ value }) => useDebouncedSearchValue(value, 300), {
      initialProps: { value: "lucy" }
    });

    rerender({ value: "" });
    expect(result.current).toBe("");
  });

  it("returns the current value when debounce is disabled", () => {
    const { result, rerender } = renderHook(({ value }) => useDebouncedSearchValue(value, 0), {
      initialProps: { value: "" }
    });

    rerender({ value: "x" });
    expect(result.current).toBe("x");
  });

  it("keeps the last committed page while a filter is pending", () => {
    const { result, rerender } = renderHook(
      ({ page, pending }) => useStablePage(page, pending),
      { initialProps: { page: 2, pending: false } }
    );
    expect(result.current).toBe(2);

    rerender({ page: 1, pending: true });
    expect(result.current).toBe(2);

    rerender({ page: 1, pending: false });
    expect(result.current).toBe(1);
  });

  it("debounces explicit fields as one tuple and clears all-empty immediately", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(
      ({ values }: { values: [string, string, string] }) =>
        useDebouncedStringTuple(values, 300),
      { initialProps: { values: ["a", "", ""] as [string, string, string] } }
    );

    rerender({ values: ["", "a", ""] as [string, string, string] });
    expect(result.current).toEqual(["a", "", ""]);
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current).toEqual(["", "a", ""]);

    rerender({ values: ["", "", ""] as [string, string, string] });
    expect(result.current).toEqual(["", "", ""]);
  });

});
