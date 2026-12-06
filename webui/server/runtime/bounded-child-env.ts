const MEMORY_FLAG = /^--max-(old|semi)-space-size(=|$)/;

/**
 * Environment for short-lived Node helper children of the control plane
 * (`ktx admin runtime status`, the diagnostic collector). Their RSS is added to
 * the supervisor's process-tree budget, and an unbounded child costs 110-165 MiB
 * of mostly V8 young generation, malloc arenas and idle libuv threads.
 */
export function boundedNodeChildEnv(base: NodeJS.ProcessEnv = process.env, heapMiB = 64): NodeJS.ProcessEnv {
  const inherited = (base.NODE_OPTIONS ?? "").split(/\s+/).filter((option) => option && !MEMORY_FLAG.test(option));
  return {
    ...base,
    NODE_OPTIONS: [...inherited, `--max-old-space-size=${heapMiB}`, "--max-semi-space-size=1"].join(" "),
    MALLOC_ARENA_MAX: "1",
    UV_THREADPOOL_SIZE: "2"
  };
}
