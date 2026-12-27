import { describe, expect, it } from "vitest";
import {
  copiableCommit,
  formatBundledKtxVersion,
  formatVisibleBuildCommit,
  isRecordedCommit
} from "./lucyRevision";

const SHA = "e8863b8a".padEnd(40, "0");

describe("version info revision text", () => {
  it("recognizes a recorded commit", () => {
    expect(isRecordedCommit(SHA)).toBe(true);
  });

  it("does not turn a product version or a short sha into a commit id", () => {
    expect(isRecordedCommit("0.2.0")).toBe(false);
    expect(isRecordedCommit("e8863b8")).toBe(false);
  });

  it("keeps a missing KTX version as unknown", () => {
    expect(formatBundledKtxVersion("0.16.0")).toBe("0.16.0");
    expect(formatBundledKtxVersion("  ")).toBe("unknown");
    expect(formatBundledKtxVersion(undefined)).toBe("unknown");
  });

  it("SC-10 shortens only a full lowercase 40-hex commit", () => {
    expect(formatVisibleBuildCommit(SHA)).toBe(SHA.slice(0, 12));
    expect(formatVisibleBuildCommit(SHA)).toHaveLength(12);
  });

  it("SC-10 shows a malformed commit as-is", () => {
    expect(formatVisibleBuildCommit("0.2.0")).toBe("0.2.0");
    expect(formatVisibleBuildCommit("e8863b8")).toBe("e8863b8");
    expect(formatVisibleBuildCommit("unknown")).toBe("unknown");
    expect(formatVisibleBuildCommit(SHA.toUpperCase())).toBe(SHA.toUpperCase());
    expect(formatVisibleBuildCommit("g".repeat(40))).toBe("g".repeat(40));
    expect(formatVisibleBuildCommit("z".repeat(40))).toBe("z".repeat(40));
  });

  it("SC-10 keeps an empty or missing commit as unknown", () => {
    expect(formatVisibleBuildCommit("")).toBe("unknown");
    expect(formatVisibleBuildCommit(undefined)).toBe("unknown");
    expect(formatVisibleBuildCommit(null)).toBe("unknown");
  });

  it("copies only the original 40-hex commit, never a suffix", () => {
    expect(copiableCommit(SHA)).toBe(SHA);
    expect(copiableCommit(`${SHA}-dirty`)).toBeNull();
    expect(copiableCommit(`${SHA} Preview`)).toBeNull();
    expect(copiableCommit(SHA.toUpperCase())).toBeNull();
    expect(copiableCommit("unknown")).toBeNull();
    expect(copiableCommit(undefined)).toBeNull();
  });
});
