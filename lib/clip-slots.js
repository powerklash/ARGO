// Limits how many event clips are recorded at the same time. Recording copies the stream without re-encoding, so a few
// at once are cheap; the limit only protects the host when many cameras trigger together.
export const MAX_CLIPS = Number(process.env.ARGO_MAX_CLIPS) || 6;

export function createSlots(limit = MAX_CLIPS) {
  let running = 0;
  return {
    get running() { return running; },
    /** Takes a slot; returns a release function, or null when all slots are busy. */
    take() {
      if (running >= limit) return null;
      running++;
      let released = false;
      return () => { if (!released) { released = true; running--; } };
    },
  };
}

/** Runs `attempt()` (resolves true on success); on failure waits `delayMs` and tries once more. */
export async function withRetry(attempt, delayMs = 3000) {
  if (await attempt()) return true;
  await new Promise((r) => setTimeout(r, delayMs));
  return attempt();
}
