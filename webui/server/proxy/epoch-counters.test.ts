import { beforeEach, describe, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
});

describe("REQ-0133 epoch counters (shared REQ-0132 infrastructure)", () => {
  it("starts at zero and bumps the two epochs independently", async () => {
    const counters = await import("./epoch-counters.js");
    expect(counters.getCatalogEpoch()).toBe(0);
    expect(counters.getPermissionGeneration()).toBe(0);

    expect(counters.bumpCatalogEpoch()).toBe(1);
    expect(counters.getCatalogEpoch()).toBe(1);
    expect(counters.getPermissionGeneration()).toBe(0);

    expect(counters.bumpPermissionGeneration()).toBe(1);
    expect(counters.getPermissionGeneration()).toBe(1);
    expect(counters.getCatalogEpoch()).toBe(1);
  });

  it("keeps module-level state until the module registry is reset", async () => {
    const counters = await import("./epoch-counters.js");
    counters.bumpCatalogEpoch();
    counters.bumpCatalogEpoch();
    counters.bumpPermissionGeneration();
    expect(counters.getCatalogEpoch()).toBe(2);

    vi.resetModules();
    const fresh = await import("./epoch-counters.js");
    expect(fresh.getCatalogEpoch()).toBe(0);
    expect(fresh.getPermissionGeneration()).toBe(0);
  });
});
