/**
 * Pure helpers for ensure-scale-baseline (unit-testable, no Docker).
 * SOT：docs/qa/uat/scale-baseline.md
 *
 * Marker multi-profile (REQ-0186)：legacy `profile=` remains the latest write;
 * `profiles=` and `achieved.<profile>=` retain prior dedicated profiles so
 * target-10k and target-3m can coexist on the same volume without reseeding.
 */

export const MARKER_PATH = "/data/lucy/.lucy-scale-seed";
export const SCALE_SOT = "docs/qa/uat/scale-baseline.md";
export const SCALE_SEED = 20261123;

/**
 * @param {string} body
 * @returns {Record<string, string>}
 */
export function parseMarker(body) {
  const out = {};
  for (const line of String(body || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

/**
 * Collect achieved dedicated profiles from multi-profile + legacy fields.
 * @param {Record<string, string> | null | undefined} marker
 * @returns {Set<string>}
 */
export function achievedProfiles(marker) {
  const set = new Set();
  if (!marker) return set;
  if (marker.profile && marker.profile !== "global") {
    set.add(marker.profile);
  }
  if (marker.profiles) {
    for (const part of marker.profiles.split(",")) {
      const p = part.trim();
      if (p && p !== "global") set.add(p);
    }
  }
  for (const [key, value] of Object.entries(marker)) {
    if (!key.startsWith("achieved.") || !value) continue;
    const p = key.slice("achieved.".length).trim();
    if (p && p !== "global") set.add(p);
  }
  return set;
}

/**
 * @param {Record<string, string>} fields
 * @returns {string}
 */
export function formatMarker(fields) {
  const order = [
    "profile",
    "profiles",
    "sot",
    "seed",
    "seeded_at",
    "include_mysql",
    "include_hive",
    "container",
  ];
  const lines = [];
  const seen = new Set();
  for (const key of order) {
    if (fields[key] == null || fields[key] === "") continue;
    lines.push(`${key}=${fields[key]}`);
    seen.add(key);
  }
  // Stable order for achieved.<profile> keys
  const achievedKeys = Object.keys(fields)
    .filter((k) => k.startsWith("achieved.") && !seen.has(k))
    .sort();
  for (const key of achievedKeys) {
    if (fields[key] == null || fields[key] === "") continue;
    lines.push(`${key}=${fields[key]}`);
    seen.add(key);
  }
  for (const [key, value] of Object.entries(fields)) {
    if (seen.has(key) || value == null || value === "") continue;
    lines.push(`${key}=${value}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Dedicated profiles match via legacy profile=, profiles=, or achieved.<profile>=.
 * target-10k is a table-count superset of target-3m, so a 10k achievement
 * also satisfies a subsequent target-3m ensure (avoids shrink reseed).
 * @param {Record<string, string> | null | undefined} marker
 * @param {string} profile
 */
export function markerMatchesProfile(marker, profile) {
  if (profile === "global") return true;
  if (!marker) return false;
  const achieved = achievedProfiles(marker);
  if (achieved.has(profile)) return true;
  // Superset: target-10k covers target-3m table-count floor
  if (profile === "target-3m" && achieved.has("target-10k")) return true;
  return false;
}

/**
 * Merge an existing marker with a newly achieved profile.
 * Keeps prior profiles / achieved.* timestamps; sets profile= to latest.
 * @param {Record<string, string> | null | undefined} existing
 * @param {string} nextProfile
 * @param {Record<string, string>} baseFields  sot/seed/seeded_at/include_mysql/include_hive/container…
 * @returns {Record<string, string>}
 */
export function mergeMarkerFields(existing, nextProfile, baseFields) {
  const prev = existing && typeof existing === "object" ? { ...existing } : {};
  const profile =
    nextProfile === "target-10k" || nextProfile === "target-3m"
      ? nextProfile
      : "global";
  const stampedAt = baseFields.seeded_at || new Date().toISOString();
  const achieved = achievedProfiles(prev);
  if (profile !== "global") achieved.add(profile);

  /** @type {Record<string, string>} */
  const out = {
    ...prev,
    ...baseFields,
    profile,
  };

  if (achieved.size > 0) {
    out.profiles = [...achieved].sort().join(",");
  } else {
    delete out.profiles;
  }

  // Preserve prior achieved.* stamps; refresh the current profile's stamp
  for (const p of achieved) {
    const key = `achieved.${p}`;
    if (p === profile || !out[key]) {
      out[key] = p === profile ? stampedAt : out[key] || stampedAt;
    }
  }

  return out;
}

/**
 * Decide whether to reseed.
 * @param {{ force: boolean, checkOk: boolean, hasMarker: boolean }} input
 * @returns {{ action: 'skip' | 'reseed', reason: string }}
 */
export function shouldReseed(input) {
  if (input.force) {
    return { action: "reseed", reason: "force" };
  }
  if (input.checkOk) {
    return {
      action: "skip",
      reason: input.hasMarker ? "baseline_ok_with_marker" : "baseline_ok_write_marker",
    };
  }
  return {
    action: "reseed",
    reason: input.hasMarker ? "baseline_gap_despite_marker" : "baseline_gap_no_marker",
  };
}
