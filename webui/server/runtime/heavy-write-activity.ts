/**
 * In-process marker for admin policy writes. A wide Role/Agent write holds the
 * control plane's own RSS at its highest (full-config parse and compile); the
 * periodic helper children (ktx status, diagnostic collector) are deferred
 * while it runs so their 70-125 MiB is not added on top of that peak.
 *
 * REQ-0213 SC-12 (H-B): RSS is still high right after the response closes, so a
 * write may also declare a cooldown. `heavyWriteActive()` keeps its meaning
 * (a write is running now); `heavyWriteCoolingDown()` covers the quiet window
 * after the last write ended.
 */
export const HEAVY_WRITE_HELPER_COOLDOWN_MS = 5_000;

let active = 0;
let cooldownUntil = 0;

export function heavyWriteActive(): boolean {
  return active > 0;
}

/** True during the quiet window after a write that declared `cooldownMs` has ended. */
export function heavyWriteCoolingDown(now: () => number = Date.now): boolean {
  return active === 0 && now() < cooldownUntil;
}

/** Test-only: forget any recorded cooldown. */
export function resetHeavyWriteCooldownForTests(): void {
  cooldownUntil = 0;
}

type HeavyWriteOptions = { cooldownMs?: number; now?: () => number };

/** Marks one heavy write as running. The returned end function is idempotent. */
export function beginHeavyWrite(options: HeavyWriteOptions = {}): () => void {
  const { cooldownMs = 0, now = Date.now } = options;
  active += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    active -= 1;
    if (cooldownMs > 0) cooldownUntil = Math.max(cooldownUntil, now() + cooldownMs);
  };
}
