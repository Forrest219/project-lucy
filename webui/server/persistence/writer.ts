import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { Worker } from "node:worker_threads";
import { performance } from "node:perf_hooks";
import { deserialize, serialize } from "node:v8";
import { resolveProjectRoot } from "../project-root.js";

type Domain = "security" | "audit";
type Options = { key?: string; recovery?: boolean; deadlineMs?: number };
const MiB = 1024 ** 2;
const runId = randomUUID();
const contextKey = () =>
  JSON.stringify([process.argv.slice(2), process.env.KTX_PROJECT_ROOT, process.env.LUCY_AUDIT_DB, process.cwd()]);
const now = () => performance.now();
const fault = (code: string, writeUnconfirmed = false) => Object.assign(new Error(code), { code, writeUnconfirmed });

// Fail before serializing a known oversized DTO. Check string and binary
// content without cloning. The exact encoded size remains authoritative.
function fitsInput(value: unknown, available: number) {
  const seen = new WeakSet<object>();
  function visit(v: unknown, depth: number): boolean {
    if (--available < 0 || depth > 128) return false;
    if (typeof v === "string") return (available -= v.length) >= 0;
    if (!v || typeof v !== "object" || seen.has(v)) return true;
    seen.add(v);
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return (available -= v.byteLength) >= 0;
    if (v instanceof Map || v instanceof Set) {
      for (const item of v) if (!visit(item, depth + 1)) return false;
      return true;
    }
    for (const key in v) {
      if (!Object.hasOwn(v, key)) continue;
      const field = Object.getOwnPropertyDescriptor(v, key);
      if (!field || field.get || !visit(field.value, depth + 1)) return false;
    }
    return true;
  }
  return visit(value, 0);
}

class Pool {
  count = 0;
  bytes = 0;
  peakBytes = 0;
  constructor(
    readonly capacity: number,
    readonly maxBytes: number,
  ) {}
  available() {
    return this.count >= this.capacity ? 0 : this.maxBytes - this.bytes;
  }
  take(bytes: number) {
    if (this.count >= this.capacity || this.bytes + bytes > this.maxBytes) return null;
    this.count++;
    this.bytes += bytes;
    this.peakBytes = Math.max(this.bytes, this.peakBytes);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.count--;
      this.bytes -= bytes;
    };
  }
}

type Credit = { size: number; busy: boolean; free: () => void };
type Holder = { credits?: Record<Domain, Credit>; released?: boolean };
const binding = new AsyncLocalStorage<Holder>();
export function beginIngressContext() {
  binding.enterWith({});
}

export function reserveIngress(kind: "post" | "stream" | "frame"): (() => void) | null {
  let holder = binding.getStore();
  if (!holder || kind === "frame") {
    holder = {};
    binding.enterWith(holder);
  }
  if (holder.credits || holder.released) return null;
  const large = kind === "post";
  const sec = large ? MiB / 4 : MiB / 16;
  const audit = large ? 8 * MiB : MiB / 4;
  const a = lanes.security.reserve(sec);
  if (!a) return null;
  const b = lanes.audit.reserve(audit);
  if (!b) {
    a();
    return null;
  }
  const credits = (holder.credits = {
    security: { size: sec, busy: false, free: a },
    audit: { size: audit, busy: false, free: b },
  });
  return () => {
    if (holder.released) return;
    holder.released = true;
    for (const c of Object.values(credits)) if (!c.busy) c.free();
  };
}

type Job = {
  kind: string;
  streamLog: boolean;
  key?: string;
  payload: Uint8Array;
  size: number;
  replyLimit: number;
  until: number;
  at: number;
  timer?: NodeJS.Timeout;
  expired: boolean;
  timeoutSample?: TimeoutSample;
  recovery: boolean;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  free: () => void;
};
type Reply = { ok: true; value: unknown } | { ok: false; code: string; writeUnconfirmed?: boolean };
type WorkerTimes = { receive: number; loaded?: number; started?: number; finished: number };
type TimeoutSample = {
  phase: "queued" | "awaiting_ack" | "before_execute" | "execution" | "reply";
  queueMs: number;
  dispatchMs?: number;
  loadMs?: number;
  executeMs?: number;
  replyMs?: number;
};
type Message = { times?: WorkerTimes; encoded?: Uint8Array[]; id: number; runId?: string; generation?: number; results: Reply[] };
type Batch = { id: number; jobs: Job[] };
type Spawn = (domain: Domain, root: string) => Promise<Worker>;

async function start(domain: Domain, root: string) {
  return new Worker(new URL("./write-worker.mjs", import.meta.url), {
    workerData: { lucyPersistence: domain, root },
    execArgv: [],
    env: { ...process.env, KTX_PROJECT_ROOT: root },
  });
}

// A worker owns exactly one outstanding batch. Timeout releases the caller,
// never the writer lease. Only its ordered reply or actual exit may do that.
export class WriteLane {
  private readonly ordinary: Pool;
  private readonly rescue: Pool;
  private readonly queue: Job[] = [];
  private worker?: Worker;
  private launch?: Promise<void>;
  private binding?: string;
  private generation = 0;
  private urgentBatches = 0;
  private readonly uncertain = new Set<string>();
  private readonly latency: number[] = [];
  private readonly queueLatency: number[] = [];
  private watermark = 0;
  private reconnects = 0;
  private seq = 0;
  private active?: Batch;
  private scheduled = false;
  private draining?: Promise<void>;
  private finishDrain?: () => void;
  private lastExit = -Infinity;
  private paused = false;
  private expired = 0;
  private lastTimeout?: TimeoutSample;
  private late = 0;
  private rejected = 0;
  private forced = 0;
  private failures = 0;
  private maxWaitMs = 0;
  private maxServiceMs = 0;
  private sentAt = 0;
  private closing = false;
  private sealed = false;
  private closeFailed = false;

  constructor(
    private readonly domain: Domain,
    private readonly spawn: Spawn = start,
  ) {
    this.ordinary = new Pool(512, (domain === "security" ? 32 : 896) * MiB);
    this.rescue = new Pool(64, (domain === "security" ? 4 : 8) * MiB);
  }
  reserve(bytes: number) {
    return this.draining || this.sealed || this.paused ? null : this.ordinary.take(bytes);
  }
  private allocate(size: number, recovery: boolean) {
    if (recovery) return this.rescue.take(size);
    const owner = binding.getStore();
    const credit = owner?.credits?.[this.domain];
    if (owner && credit && !owner.released && !credit.busy && credit.size >= size) {
      credit.busy = true;
      return () => {
        credit.busy = false;
        if (owner.released) credit.free();
      };
    }
    return this.ordinary.take(size);
  }
  private fence(j: Job) {
    // A pure read still owns the outstanding batch until reply/exit, but it
    // cannot introduce an uncertain mutation on an otherwise clean key.
    if (!j.key || j.recovery || j.kind === "audit.rebuildSnapshot" || j.kind === "audit.loadBudgetState") return;
    if (this.uncertain.size >= this.ordinary.capacity) this.paused = true;
    else this.uncertain.add(j.key);
  }
  private record(series: number[], value: number) {
    if (series.length === 256) series.shift();
    series.push(value);
  }
  status() {
    function distribution(samples: number[]) {
      const sorted = [...samples].sort((a, b) => a - b);
      const q = (percent: number) => sorted[Math.ceil(percent * sorted.length) - 1] ?? null;
      return { n: samples.length, p50: q(0.5), p95: q(0.95), p99: q(0.99) };
    }
    const pending = this.active?.jobs ?? [];
    return {
      generation: this.generation,
      threadId: this.worker?.threadId ?? null,
      reconnects: this.reconnects,
      frozenKeys: this.uncertain.size,
      queueMs: distribution(this.queueLatency),
      serviceMs: distribution(this.latency),
      lastConfirmed: this.watermark,
      paused: this.paused,
      depth: this.queue.length,
      running: pending.length,
      unconfirmed: pending.filter((j) => j.expired).length,
      timeouts: this.expired,
      lastTimeout: this.lastTimeout && { ...this.lastTimeout },
      late: this.late,
      rejected: this.rejected,
      failures: this.failures,
      forced: this.forced,
      slots: this.ordinary.count,
      bytes: this.ordinary.bytes,
      peakBytes: this.ordinary.peakBytes,
      recoverySlots: this.rescue.count,
      recoveryBytes: this.rescue.bytes,
      maxWaitMs: this.maxWaitMs,
      maxServiceMs: this.maxServiceMs,
      oldestMs: Math.max(0, now() - (pending[0]?.at ?? this.queue[0]?.at ?? now())),
    };
  }
  submit(kind: string, payload: unknown, options: Options = {}): Promise<unknown> {
    const at = now();
    if (this.spawn === start) {
      const current = contextKey();
      if (this.binding !== undefined && this.binding !== current) {
        // Never route new writes to another project's handle.
        if (this.active || this.queue.length || this.launch || this.worker || this.draining) {
          return Promise.reject(fault("writer_root_changed"));
        }
        this.uncertain.clear();
      }
      this.binding = current;
    }
    if (
      options.key &&
      this.uncertain.has(options.key) &&
      !options.recovery &&
      kind !== "audit.loadBudgetState" &&
      kind !== "confirm"
    ) {
      return Promise.reject(fault("writer_unconfirmed", true));
    }
    const ttl = Math.min(2000, options.deadlineMs ?? 2000);
    if (this.paused || this.sealed || this.draining || !Number.isFinite(ttl) || ttl <= 0) {
      this.rejected++;
      return Promise.reject(fault("writer_unavailable"));
    }
    const owner = binding.getStore();
    const credit = owner?.credits?.[this.domain];
    const reserved = !owner?.released && credit && !credit.busy ? credit.size : 0;
    const available = options.recovery ? this.rescue.available() : Math.max(reserved, this.ordinary.available());
    if (available < 256 || !fitsInput(payload, available - 256)) {
      this.rejected++;
      return Promise.reject(fault("writer_capacity"));
    }
    // Serialize once. Snapshot mutable input before yielding and transfer
    // ownership of an exact-sized buffer, never an entire Node Buffer pool.
    let encoded: Buffer;
    try {
      encoded = serialize(payload);
    } catch {
      return Promise.reject(fault("writer_payload_invalid"));
    }
    const exact = encoded.buffer.byteLength === encoded.byteLength;
    // Include space for the returned DTO. Budget rows include their durable
    // idempotency set. Rebuild allocations and security receipts echo input.
    const echo = this.domain === "security" || kind === "audit.rebuild" || kind === "trace.bundle";
    const replyLimit =
      kind === "audit.listBudgetScopes"
        ? 8 * MiB
        : kind === "audit.loadBudgetState" || kind === "audit.saveBudgetState"
          ? MiB
          : 4096 + (echo ? encoded.byteLength * 2 : 0);
    const size = encoded.byteLength * (exact ? 1 : 2) + replyLimit + 256;
    const free = this.allocate(size, !!options.recovery);
    if (!free) {
      this.rejected++;
      return Promise.reject(fault("writer_capacity"));
    }
    const data = exact ? encoded : Uint8Array.from(encoded);
    return new Promise((resolve, reject) => {
      const job: Job = {
        kind,
        streamLog:
          this.domain === "audit" &&
          kind === "audit.log" &&
          !!options.key &&
          Array.isArray(payload) &&
          ((payload[0]?.ingressKind === "stream" && payload[0]?.tool === "GET") ||
            (payload[0]?.ingressKind === "protocol" &&
              (payload[0]?.tool === "initialize" || payload[0]?.tool === "DELETE")) ||
            (payload[0]?.ingressKind === "notification" && payload[0]?.tool === "notifications/initialized")) &&
          payload[0]?.operationId === options.key,
        key: options.key,
        payload: data,
        size,
        replyLimit,
        at,
        until: at + ttl,
        expired: false,
        recovery: !!options.recovery,
        resolve,
        reject,
        free,
      };
      job.timer = setTimeout(() => this.expire(job), Math.max(0, Math.ceil(job.until - now())));
      this.queue.push(job);
      this.schedule();
    });
  }
  // Keep a single anonymous sample. A late ACK may refine that sample, never
  // replace a newer timeout or resolve an expired command. Worker performance
  // timestamps have the same process time origin as the dispatch clock.
  private sampleTimeout(job: Job, sent: boolean, times?: WorkerTimes) {
    const sample = job.timeoutSample ??= this.lastTimeout = {
      phase: sent ? "awaiting_ack" : "queued",
      queueMs: (sent ? this.sentAt : now()) - job.at,
    };
    if (!times || sample !== this.lastTimeout) return;
    sample.dispatchMs = times.receive - this.sentAt;
    sample.loadMs = (times.loaded ?? times.finished) - times.receive;
    sample.replyMs = now() - times.finished;
    if (times.started === undefined) {
      sample.phase = "before_execute";
    } else {
      sample.phase = times.finished >= job.until ? "execution" : "reply";
      sample.executeMs = times.finished - times.started;
    }
  }
  private expire(job: Job) {
    if (job.expired) return;
    const index = this.queue.indexOf(job);
    const sent = index < 0;
    this.sampleTimeout(job, sent);
    job.expired = true;
    if (sent) this.fence(job);
    this.expired++;
    if (!sent) {
      this.queue.splice(index, 1);
      job.free();
    }
    job.reject(fault("writer_timeout", sent));
    if (!sent) this.schedule();
  }
  private schedule() {
    if (this.scheduled || this.active || this.launch || this.closing) return;
    this.scheduled = true;
    setImmediate(() => {
      this.scheduled = false;
      this.pump();
    });
  }
  private fail(jobs: Job[], code: string, unknown = false) {
    for (const j of jobs) {
      clearTimeout(j.timer);
      j.free();
      if (unknown) this.fence(j);
      if (!j.expired) j.reject(fault(code, unknown));
      this.failures++;
    }
  }
  private urgent(job: Job) {
    return (
      job.recovery ||
      job.kind === "append" ||
      job.kind === "audit.loadBudgetState" ||
      job.kind === "audit.saveBudgetState"
    );
  }
  private pump() {
    if (this.active || this.launch || this.closing) return;
    while (this.queue.length && this.queue[0].until <= now()) this.expire(this.queue[0]);
    if (!this.queue.length) {
      if (this.draining) {
        if (!this.worker) {
          this.finishDrain?.();
          return;
        }
        this.closing = true;
        this.worker.ref();
        this.worker.postMessage({ close: true });
      } else this.worker?.unref();
      return;
    }
    if (this.paused) {
      this.fail(this.queue.splice(0), "writer_paused");
      this.schedule();
      return;
    }
    if (!this.worker) {
      this.launch = this.open()
        .catch(() => {
          this.fail(this.queue.splice(0), "writer_start_failed");
        })
        .finally(() => {
          this.launch = undefined;
          this.schedule();
        });
      return;
    }
    // Never overtake an earlier operation on the same key. Only urgent
    // work can pass the global FIFO, and only for eight consecutive batches.
    let fast = -1;
    const seen = new Set<string>();
    let ordinary = -1;
    for (const [i, candidate] of this.queue.entries()) {
      if (candidate.key && seen.has(candidate.key)) continue;
      if (candidate.key) seen.add(candidate.key);
      if (candidate.until <= now()) {
        this.expire(candidate);
        return;
      }
      if (this.urgent(candidate)) {
        if (fast < 0 || candidate.until < this.queue[fast].until) fast = i;
      } else if (ordinary < 0) ordinary = i;
    }
    if (this.urgentBatches >= 8 && ordinary >= 0) fast = ordinary;
    const first = this.queue.splice(Math.max(0, fast), 1)[0];
    this.urgentBatches = this.urgent(first) ? this.urgentBatches + 1 : 0;
    if (
      first.key &&
      this.uncertain.has(first.key) &&
      !first.recovery &&
      first.kind !== "audit.loadBudgetState" &&
      first.kind !== "confirm"
    ) {
      this.fail([first], "writer_unconfirmed", true);
      this.schedule();
      return;
    }
    const jobs = [first];
    let bytes = jobs[0].size;
    if ((this.domain === "security" && first.kind === "append") || first.streamLog) {
      while (
        jobs.length < 16 &&
        this.queue[0]?.kind === first.kind &&
        (!first.streamLog || (this.queue[0].streamLog && !jobs.some(j => j.key === this.queue[0].key))) &&
        (!this.queue[0].key || !this.uncertain.has(this.queue[0].key!)) &&
        bytes + this.queue[0].size <= MiB &&
        this.queue[0].until > now()
      ) {
        const next = this.queue.shift()!;
        bytes += next.size;
        jobs.push(next);
      }
    }
    this.sentAt = now();
    for (const job of jobs) this.record(this.queueLatency, this.sentAt - job.at);
    this.maxWaitMs = Math.max(this.maxWaitMs, this.sentAt - jobs[0].at);
    const id = ++this.seq;
    this.active = { id, jobs };
    this.worker.ref();
    const data = jobs.map((j) => j.payload as Uint8Array);
    try {
      this.worker.postMessage(
        {
          id,
          runId,
          generation: this.generation,
          kind: jobs[0].kind,
          data,
          replyLimits: jobs.map((job) => job.replyLimit),
          until: Math.min(...jobs.map((j) => j.until)),
        },
        data.map((d) => d.buffer as ArrayBuffer),
      );
    } catch {
      this.active = undefined;
      this.fail(jobs, "writer_send_failed");
      this.schedule();
    }
  }
  private async open() {
    let root = "";
    if (this.spawn === start) {
      try {
        root = await resolveProjectRoot();
      } catch (error) {
        if (this.domain !== "audit" || !process.env.LUCY_AUDIT_DB) throw error;
        // Standalone audit tools may supply an explicit path without a project.
      }
      if (this.binding !== contextKey()) throw fault("writer_root_changed");
    }
    const w = await this.spawn(this.domain, root);
    this.generation++;
    this.worker = w;
    w.on("message", (msg: Message) => {
      if (
        w !== this.worker ||
        !this.active ||
        msg.id !== this.active.id ||
        (this.spawn === start && (msg.runId !== runId || msg.generation !== this.generation))
      ) {
        this.late++;
        return;
      }
      const { jobs } = this.active;
      this.active = undefined;
      this.record(this.latency, now() - this.sentAt);
      this.maxServiceMs = Math.max(this.maxServiceMs, now() - this.sentAt);
      if (this.spawn === start) {
        try {
          if (!Array.isArray(msg.encoded) || msg.encoded.length !== jobs.length) throw new Error();
          msg.results = msg.encoded.map((bytes, i) => {
            if (!(bytes instanceof Uint8Array) || bytes.byteLength > jobs[i].replyLimit) throw new Error();
            return deserialize(bytes);
          });
        } catch {
          this.fail(jobs, "writer_reply_invalid", true);
          this.schedule();
          return;
        }
      }
      if (!Array.isArray(msg.results) || msg.results.length !== jobs.length) {
        this.fail(jobs, "writer_reply_invalid", true);
      } else
        jobs.forEach((job, i) => {
          clearTimeout(job.timer);
          job.free();
          if (job.expired || job.until <= now()) {
            this.sampleTimeout(job, true, msg.times);
            this.fence(job);
            this.late++;
            if (!job.expired) {
              this.expired++;
              job.reject(fault("writer_timeout", true));
            }
            return;
          }
          const r = msg.results[i];
          if (r?.ok === true) {
            const result = r.value as { ok?: boolean } | null;
            if (result?.ok !== false && (job.kind !== "confirm" || result?.ok === true)) {
              this.watermark = msg.id;
              if (
                job.key &&
                (job.kind === "confirm" ||
                  job.kind === "audit.confirmLog" ||
                  job.kind === "audit.rebuildProof" ||
                  job.kind === "audit.loadBudgetState")
              ) {
                this.uncertain.delete(job.key);
              }
            } else this.failures++;
            job.resolve(r.value);
          } else {
            this.failures++;
            if (r?.writeUnconfirmed || !r) this.fence(job);
            job.reject(fault(r?.code ?? "writer_reply_invalid", r?.writeUnconfirmed ?? !r));
          }
        });
      this.schedule();
    });
    w.on("error", () => {
      this.failures++;
    }); // exit is the fencing event
    w.once("exit", (code) => {
      if (this.worker !== w) return;
      this.worker = undefined;
      if (this.active) this.fail(this.active.jobs, "writer_exited", true);
      this.active = undefined;
      if (!this.closing || code !== 0) {
        if (this.draining) this.closeFailed = true;
        if (now() - this.lastExit < 60000) this.paused = true;
        this.lastExit = now();
        this.reconnects++;
        this.fail(this.queue.splice(0), "writer_exited");
      }
      this.closing = false;
      this.schedule();
    });
  }
  seal() {
    this.sealed = true;
  }
  close(budgetMs = 5000) {
    if (this.draining) return this.draining;
    if (!this.worker && !this.launch && !this.active && !this.queue.length) return Promise.resolve();
    this.closeFailed = false;
    this.draining = new Promise<void>((resolve, reject) => {
      const deadline = setTimeout(
        () => {
          this.forced++;
          this.paused = true;
          this.fail(this.queue.splice(0), "writer_shutdown_timeout");
          void this.worker?.terminate();
          reject(fault("writer_shutdown_timeout", true));
        },
        Math.min(5000, Math.max(1, budgetMs)),
      );
      this.finishDrain = () => {
        clearTimeout(deadline);
        this.draining = undefined;
        this.finishDrain = undefined;
        if (this.closeFailed) reject(fault("writer_close_failed", true));
        else resolve();
      };
      this.schedule();
    });
    return this.draining;
  }
}

const lanes = { security: new WriteLane("security"), audit: new WriteLane("audit") };
export function writerStatus() {
  return { security: lanes.security.status(), audit: lanes.audit.status() };
}
export function closeWriter(domain: Domain) {
  return lanes[domain].close();
}
export function runWrite<T>(domain: Domain, kind: string, payload: unknown, options: Options = {}): Promise<T> {
  return lanes[domain].submit(kind, payload, options) as Promise<T>;
}

export async function drainPersistence(remainingMs: number) {
  const until = now() + remainingMs;
  const all = Object.values(lanes);
  try {
    // Terminal callbacks can outlive the HTTP ticket. Let their leases settle
    // before sealing the queues. The process admission barrier is already shut.
    while (all.some((l) => l.status().slots > 0 || l.status().recoverySlots > 0) && now() + 25 < until) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    for (const lane of all) lane.seal();
    const result = await Promise.allSettled(all.map((lane) => lane.close(until - now())));
    if (
      result.some((r) => r.status === "rejected") ||
      now() >= until ||
      all.some((l) => {
        const s = l.status();
        return s.frozenKeys || s.slots || s.recoverySlots || s.paused;
      })
    ) {
      throw fault("writer_drain_incomplete", true);
    }
  } finally {
    console.info("[lucy-persistence] exit", JSON.stringify(writerStatus()));
  }
}
