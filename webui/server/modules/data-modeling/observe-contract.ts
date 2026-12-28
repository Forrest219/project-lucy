// Synced verbatim from SPEC-011 monitor.v1. Select a single operation *before*
// decoding. Never accept e.g. a structurally valid products result for a log.
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import schema from "./schemas/monitor.v1.schema.json" with { type: "json" };
import type { FastifyRequest } from "fastify";

export const paths = {
  capabilities: "/capabilities",
  scope: "/scope",
  system: "/system",
  products: "/products",
  product: "/products/:product_id",
  runs: "/runs",
  run: "/runs/:run_id",
  logs: "/runs/:run_id/tasks/:task_id/attempts/:attempt/logs"
};
export type Route = keyof typeof paths;
export type Operation = Exclude<Route, "capabilities">;
export const id = new RegExp(schema.$defs.id.pattern);

const codes: Record<number, string[]> = {
  400: ["INVALID_ARGUMENT"],
  401: ["UNAUTHENTICATED"],
  403: ["CAPABILITY_REQUIRED"],
  404: ["NOT_FOUND"],
  405: ["METHOD_NOT_ALLOWED"],
  410: ["CURSOR_EXPIRED", "LOG_EXPIRED"],
  429: ["RATE_LIMITED"],
  502: ["INVALID_RESPONSE"],
  503: ["SOURCE_UNAVAILABLE", "AUDIT_UNAVAILABLE"]
};
export class ObservationError extends Error {
  constructor(
    readonly status: number,
    readonly code = codes[status][0],
    readonly retry: number | null = null
  ) {
    super(code);
  }
}
export function check(value: unknown, status = 502): asserts value {
  if (!value) throw new ObservationError(status);
}
const errorResult = (status: number) => ([400, 405, 502].includes(status) ? "FAIL" : "BLOCKED");
export function errorView(err: ObservationError) {
  return {
    result: errorResult(err.status),
    data: null,
    page: null,
    error: {
      code: err.code,
      message: err.status === 404 ? "不存在或不可见" : "无法完成本次读取",
      next: "请核对权限与服务状态后重试",
      retry_after_seconds: [429, 503].includes(err.status) ? (err.retry ?? 5) : null
    }
  };
}

type Row = Record<string, unknown>;
interface Run extends Row {
  run_id: string;
  product_id: string;
  actions: string[];
  state: string;
  environment: string;
  started_at: string | null;
  queued_at: string | null;
  finished_at: string | null;
  failed_task_id: string | null;
}
interface Product extends Row {
  publication?: ReturnType<NonNullable<ObservationLinks["publication"]>>;
  product_id: string;
  actions: string[];
  freshness: { freshness_state: string; source_ref: string | null };
  last_prod_run: Run | null;
  last_successful_prod_run: Run | null;
  gate_summary: { run_id: string | null } | null;
  outputs: Row[];
  lineage: Row[];
}
interface Detail extends Run {
  tasks: { task_id: string; attempts: { attempt: number; state: string; log_availability: string }[] }[];
  events: (Row & { event_id: string; source_kind: string; refs: Row })[];
}
interface Logs {
  product_id: string;
  run_id: string;
  task_id: string;
  attempt: number;
  entries: { position: string; level: string; code: string; message: string }[];
  truncated: boolean;
}
interface List<T> {
  items: T[];
  summary:
    | { complete: true; total: number; counts: Record<string, number> }
    | { complete: false; total: null; counts: null };
}
interface Data {
  scope: { actions: string[] };
  system: { components: Row[] };
  runs: List<Run>;
  products: List<Product> & { publication_counts?: { staged: number; published: number } | null };
  product: Product;
  run: Detail;
  logs: Logs;
}
interface Reply<T extends Operation> {
  scope: { subject_ref: string; deployment_id: string; host_epoch: number; source_epoch: number };
  request_id: string;
  data: Data[T];
  page: { has_more: boolean; next_cursor: string | null } | null;
  sources: { availability: string }[];
}

let validator: Ajv2020;
function matches(name: string, body: unknown) {
  if (!validator) {
    validator = new Ajv2020({ strictRequired: false });
    addFormats(validator);
    validator.addSchema(schema, "monitor");
  }
  return validator.getSchema("monitor#/$defs/" + name + "Response")!(body);
}

export function parseResponse<T extends Operation>(
  operation: T,
  { status, body }: { status: number; body: unknown }
): Reply<T> {
  if (status !== 200) {
    check(matches("error", body));
    const { result, error } = body as {
      result: string;
      error: { code: string; retry_after_seconds: number | null };
    };
    check(codes[status]?.includes(error.code) && result === errorResult(status));
    check([429, 503].includes(status) ? error.retry_after_seconds !== null : error.retry_after_seconds === null);
    throw new ObservationError(status, error.code, error.retry_after_seconds);
  }
  check(matches(operation, body));
  const value = body as Reply<T>;
  if (operation !== "scope") check(value.sources.some((x) => ["available", "stale"].includes(x.availability)));
  check(!value.page?.next_cursor || !/[\x00-\x1f\x7f]/.test(value.page.next_cursor));
  return value;
}

const allowed: Partial<Record<Route, string[]>> = {
  runs: [
    "limit",
    "cursor",
    "from",
    "to",
    "product_id",
    "handoff_id",
    "job_id",
    "revision_id",
    "trace_id",
    "run_id",
    "environment",
    "state"
  ],
  products: ["limit", "cursor", "handoff_id", "freshness_state"],
  logs: ["limit", "cursor", "level"]
};
const enums: Record<string, readonly string[]> = {
  state: schema.$defs.run.properties.state.enum,
  environment: schema.$defs.run.properties.environment.enum,
  freshness_state: schema.$defs.freshness.properties.freshness_state.enum,
  level: ["all", "warn_error"]
};
export function parseInput(route: Route, request: FastifyRequest) {
  const args = request.params as Record<string, string>;
  const q = request.query as Record<string, string>;
  const positive = (v: string) => /^[1-9]\d*$/.test(v) && Number.isSafeInteger(Number(v));
  for (const [key, value] of Object.entries(args))
    check(key === "attempt" ? value.length <= 10 && positive(value) : id.test(value), 400);
  for (const [key, v] of Object.entries(q)) {
    check(allowed[route]?.includes(key) && typeof v === "string" && v.length > 0, 400);
    if (key === "limit") check(positive(v) && Number(v) <= (route === "logs" ? 200 : 50), 400);
    else if (key === "cursor") check(v.length <= 1536 && !/[\x00-\x1f\x7f]/.test(v), 400);
    else if (key === "from" || key === "to") {
      check(
        /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().slice(0, 19) === v.slice(0, 19),
        400
      );
    } else check(enums[key]?.includes(v) ?? id.test(v), 400);
  }
  if (q.from || q.to) {
    const duration = Date.parse(q.to) - Date.parse(q.from);
    check(duration > 0 && duration <= 7 * 86400000, 400);
  }
  const raw = request.headers["x-observe-search"];
  let search: string | undefined;
  if (raw !== undefined) {
    check(route === "products" && typeof raw === "string" && /^[A-Za-z0-9_.!~*'()%-]+$/.test(raw), 400);
    try {
      const decoded = decodeURIComponent(raw);
      check([...decoded].length <= 100 && !/\p{Cc}/u.test(decoded), 400);
      search = encodeURIComponent(decoded);
    } catch {
      throw new ObservationError(400);
    }
  }
  const query = new URLSearchParams(q).toString();
  const path = paths[route].replace(/:(\w+)/g, (_, key) => args[key]) + (query ? "?" + query : "");
  return { args, q, path, search };
}
type Input = ReturnType<typeof parseInput>;

const templates: Record<string, string> = {
  RUN_STARTED: "运行开始",
  RUN_SUCCEEDED: "运行成功",
  RUN_FAILED: "运行失败",
  TASK_STARTED: "步骤开始",
  TASK_SUCCEEDED: "步骤成功",
  TASK_FAILED: "步骤失败",
  CHECK_TIMEOUT: "检查超时",
  KEY_NOT_UNIQUE: "唯一性检查失败",
  QUALITY_FAILED: "质量检查失败",
  SAFE_LONG: "测".repeat(682),
  SUMMARY_TRUNCATED: "摘要已截断",
  CHECK_PASSED: "检查通过",
  SOURCE_UNAVAILABLE: "来源不可用"
};
export function verifyLogs(data: Logs, { args, q }: Input, product: string) {
  check(
    data.product_id === product &&
      data.run_id === args.run_id &&
      data.task_id === args.task_id &&
      data.attempt === Number(args.attempt)
  );
  check(data.entries.length <= Number(q.limit ?? 100) && Buffer.byteLength(JSON.stringify(data.entries)) <= 65536);
  const positions = new Set<string>();
  for (const entry of data.entries) {
    check(templates[entry.code] === entry.message && Buffer.byteLength(entry.message) <= 2048);
    check(entry.code !== "SAFE_LONG" || data.truncated);
    check(q.level !== "warn_error" || entry.level !== "INFO");
    check(!positions.has(entry.position));
    positions.add(entry.position);
  }
}

export interface ObservationLinks {
  publication?: (
    product: Row,
    request: FastifyRequest
  ) => { state: "published" | "staged" | "rejected" | "unknown"; batch_id: string | null } | undefined;
  event?: (event: Row, run: Row, request: FastifyRequest) => boolean;
}

export function projection(
  input: Input,
  actions: string[],
  products: string[],
  links: ObservationLinks,
  request: FastifyRequest
) {
  const { q, args } = input;
  function authorize(row: Product | Run) {
    check(products.includes(row.product_id));
    row.actions = row.actions.filter((a) => actions.includes(a));
    check(row.actions.includes("product.read"));
  }
  function run(row: Run) {
    authorize(row);
    check(row.actions.includes("run.read"));
    if (!row.actions.includes("events.read")) row.trace_id = null;
    check(!row.failed_task_id || row.state === "failed");
    check(row.state !== "running" || !row.finished_at);
    check(!row.started_at || !row.finished_at || Date.parse(row.started_at) <= Date.parse(row.finished_at));
    check(!row.revision_id || !row.git_sha);
  }
  function product(row: Product) {
    authorize(row);
    check(!args.product_id || row.product_id === args.product_id);
    check(!q.freshness_state || row.freshness.freshness_state === q.freshness_state);
    if (input.search) {
      const keyword = decodeURIComponent(input.search).trim().toLowerCase();
      check(
        [row.product_id, row.name, row.team].some(
          (v) => typeof v === "string" && v.toLowerCase().includes(keyword)
        )
      );
    }
    if (!row.actions.includes("run.read")) {
      row.last_prod_run = row.last_successful_prod_run = null;
      if (row.gate_summary) row.gate_summary.run_id = null;
    }
    for (const child of [row.last_prod_run, row.last_successful_prod_run])
      if (child) {
        run(child);
        check(child.product_id === row.product_id && child.environment === "production");
      }
    check(!row.last_successful_prod_run || row.last_successful_prod_run.state === "succeeded");
    if (!row.actions.includes("lineage.read")) {
      row.lineage = [];
      row.freshness.source_ref = null;
    }
    check(row.outputs.every((item) => !item.git_sha || !item.revision_id));
    const publication = links.publication?.(row, request);
    if (publication) row.publication = publication;
  }
  function detail(row: Detail) {
    run(row);
    check(row.run_id === args.run_id);
    const tasks = new Set<string>();
    for (const task of row.tasks) {
      check(!tasks.has(task.task_id));
      tasks.add(task.task_id);
      check(new Set(task.attempts.map((a) => a.attempt)).size === task.attempts.length);
      if (!row.actions.includes("log.read"))
        for (const attempt of task.attempts) attempt.log_availability = "restricted";
    }
    if (row.failed_task_id)
      check(row.tasks.find((t) => t.task_id === row.failed_task_id)?.attempts.some((a) => a.state === "failed"));
    if (!row.actions.includes("events.read")) {
      row.events = [];
      row.link_state = "restricted";
    }
    const seen = new Set<string>();
    row.events = row.events.filter((event) => {
      const refs = event.refs;
      for (const field of ["product_id", "run_id", "revision_id", "git_sha", "activation_id"]) {
        if (Object.hasOwn(refs, field)) check(refs[field] === row[field]);
      }
      const key = event.source_kind + ":" + event.event_id;
      if (seen.has(key)) return false;
      seen.add(key);
      if (row.link_state !== "verified" || !links.event?.(event, row, request)) {
        if ((refs.batch_id || refs.publish_id) && row.link_state === "verified") row.link_state = "missing_link";
        delete refs.publish_id;
        delete refs.batch_id;
      }
      return true;
    });
  }
  function list(data: List<Product | Run>, kind: "products" | "runs") {
    const { items, summary } = data;
    check(items.length <= Number(q.limit ?? 20));
    const ids = new Set<string>();
    const counts: Record<string, number> = {};
    for (const item of items) {
      if (kind === "products") product(item as Product);
      else {
        run(item as Run);
        for (const key of ["environment", "product_id", "revision_id", "state", "run_id", "trace_id"])
          check(!q[key] || item[key] === q[key]);
        const when = Date.parse((item.started_at ?? item.queued_at) as string);
        if (q.from) check(when >= Date.parse(q.from) && when < Date.parse(q.to));
      }
      const key = kind === "runs" ? (item as Run).run_id : item.product_id;
      check(!ids.has(key));
      ids.add(key);
      const state = kind === "runs" ? (item as Run).state : (item as Product).freshness.freshness_state;
      counts[state] = (counts[state] ?? 0) + 1;
    }
    if (summary.complete) {
      check(summary.total === Object.values(summary.counts).reduce((a, b) => a + b, 0));
      check(Object.entries(counts).every(([k, v]) => summary.counts[k] >= v));
      if (kind === "products") check(summary.total <= new Set(products).size);
    }
  }
  function publications(data: Data["products"], page: Reply<"products">["page"]) {
    // Only the first, terminal page can prove it contains this whole filtered
    // snapshot. Never derive totals from another page or a global batch count.
    data.publication_counts = null;
    if (!links.publication || !page || page.has_more || q.cursor || !data.summary.complete ||
        data.items.length !== data.summary.total) return;
    const counts = { staged: 0, published: 0 };
    for (const { publication } of data.items) {
      if (!publication?.batch_id || publication.state === "unknown") return;
      if (publication.state !== "rejected") counts[publication.state]++;
    }
    data.publication_counts = counts;
  }
  return { list, detail, product, publications };
}
