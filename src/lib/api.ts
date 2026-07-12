// Safari-first: use the promise-based `browser.*` namespace when present
// (Safari, Firefox), fall back to `chrome` (which is promise-based in MV3).
// Typed via @types/chrome — Safari implements the same surface.
export const api: typeof chrome =
  (globalThis as Record<string, unknown>).browser as typeof chrome ?? chrome;
