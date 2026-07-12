/**
 * Accepts a raw Notion ID (with or without dashes) or a full notion.so URL
 * and returns the canonical dashless 32-hex ID, or null if none found.
 */
export function normalizeNotionId(input: string): string | null {
  let cleaned = input.trim();
  // Notion URLs put a *view* ID (also 32-hex) in the query string — drop it
  // so we only ever match IDs from the path.
  try {
    const u = new URL(cleaned);
    cleaned = u.pathname;
  } catch {
    cleaned = cleaned.split("?")[0] ?? cleaned;
  }
  // Grab the *last* 32-hex sequence in the path (page/database ID is at the end).
  const matches = cleaned.replace(/-/g, "").match(/[0-9a-f]{32}/gi);
  if (!matches || matches.length === 0) return null;
  const last = matches[matches.length - 1];
  return last ? last.toLowerCase() : null;
}

/** Compare two Notion IDs ignoring dash formatting. */
export function sameNotionId(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.replace(/-/g, "").toLowerCase() === b.replace(/-/g, "").toLowerCase();
}

const TRACKING_PARAMS = [
  /^utm_/i,
  /^fbclid$/i,
  /^gclid$/i,
  /^mc_cid$/i,
  /^mc_eid$/i,
  /^ref$/i,
  /^ref_src$/i,
];

/** Strip hash + common tracking params so duplicate detection isn't fooled. */
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = "";
    const toDelete: string[] = [];
    u.searchParams.forEach((_v, k) => {
      if (TRACKING_PARAMS.some((re) => re.test(k))) toDelete.push(k);
    });
    for (const k of toDelete) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return raw;
  }
}
