/**
 * REQ-0377 — strict JSON Schema 2020-12 builder for `data_query_compile`.
 *
 * The schema mirrors Spec §输入、输出与错误 verbatim. `limit.maximum` is
 * populated dynamically from the caller's current workload `maxLimit` so
 * discovery and validation agree on the effective ceiling.
 */
import {
  DATA_QUERY_COMPILE_CONNECTION_ID_PATTERN,
  DATA_QUERY_COMPILE_REF_PATTERN
} from "./constants.js";

export interface DataQueryCompileSchemaOptions {
  /** Effective workload ceiling (`resolveQueryLimitPolicy(...).maxLimit`). */
  maxLimit: number;
}

function assertPositiveSafeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive safe integer`);
  }
  return value;
}

export function buildDataQueryCompileInputSchema(
  options: DataQueryCompileSchemaOptions
): Record<string, unknown> {
  const maxLimit = assertPositiveSafeInteger(options.maxLimit, "maxLimit");
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      connection_id: {
        type: "string",
        pattern: DATA_QUERY_COMPILE_CONNECTION_ID_PATTERN
      },
      measures: {
        type: "array",
        items: { $ref: "#/$defs/ref" },
        minItems: 1,
        maxItems: 8,
        uniqueItems: true
      },
      dimensions: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            field: { $ref: "#/$defs/ref" }
          },
          required: ["field"]
        },
        minItems: 0,
        maxItems: 8,
        uniqueItems: true
      },
      filters: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            field: { $ref: "#/$defs/ref" },
            op: { enum: ["eq", "gte", "lt"] },
            value: {
              oneOf: [
                { type: "string", minLength: 1, maxLength: 256 },
                { type: "integer", minimum: -9007199254740991, maximum: 9007199254740991 }
              ]
            }
          },
          required: ["field", "op", "value"]
        },
        minItems: 0,
        maxItems: 16,
        uniqueItems: true
      },
      order_by: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            field: { $ref: "#/$defs/ref" },
            direction: { enum: ["asc", "desc"] }
          },
          required: ["field", "direction"]
        },
        minItems: 0,
        maxItems: 16,
        uniqueItems: true
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: maxLimit
      }
    },
    required: ["connection_id", "measures"],
    $defs: {
      ref: {
        type: "string",
        pattern: DATA_QUERY_COMPILE_REF_PATTERN
      }
    }
  };
}
