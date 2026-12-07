import { describe, expect, it } from "vitest";
import { profileFromDescribeFormatted } from "../hive/partition-profile.js";

const columns = [["order_id", "bigint", null], ["", null, null]] as const;
const details = [["# Detailed Table Information", null, null], ["Table Type:", "MANAGED_TABLE", null]] as const;
const partition = [["# Partition Information", null, null], ["# col_name", "data_type", "comment"]] as const;

describe("Hive DESCRIBE FORMATTED partition profiles", () => {
  it("preserves ordered physical partition keys", () => {
    expect(profileFromDescribeFormatted([
      ...columns, ...partition, ["dt", "string", null], ["region", "string", null], ["", null, null], ...details
    ])).toEqual({ status: "partitioned", keys: [
      { name: "dt", position: 0, type: "string" },
      { name: "region", position: 1, type: "string" }
    ] });
  });

  it("recognizes complete unpartitioned metadata", () => {
    expect(profileFromDescribeFormatted([...columns, ...details])).toEqual({ status: "unpartitioned", keys: [] });
  });

  it("fails closed for incomplete, empty or duplicate key sections", () => {
    expect(profileFromDescribeFormatted(columns).status).toBe("unknown");
    expect(profileFromDescribeFormatted([...columns, ...partition, ...details]).status).toBe("unknown");
    expect(profileFromDescribeFormatted([
      ...columns, ...partition, ["dt", "string", null], ["DT", "string", null], ...details
    ]).status).toBe("unknown");
  });
});
