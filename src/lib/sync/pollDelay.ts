// How long a window left open waits before it asks the server for news again (useSync). The server is a free database that sleeps when
// nobody asks: Neon suspends the compute after 5 minutes without a query and the free plan has about 400 awake hours a month (0.25 CU). So
// the poll follows the person. While they are about (a key, a click, a mouse move, a change or a sync with news in the last five minutes)
// it asks every minute: the compute is awake then anyway, for their own changes. After that every ten minutes, and every thirty once nothing
// has happened for an hour. A change made here is sent after 5 seconds, a window that comes back to the front syncs at once, and so does a
// person who comes back to one that stayed open (`cameBack`).
export const FAST_POLL_MS = 60_000;
export const POLL_MS = 600_000;
export const IDLE_POLL_MS = 1_800_000;
export const ACTIVE_FOR_MS = 300_000;
export const IDLE_AFTER_MS = 3_600_000;

/** `idleMs`: how long since the person last did something here (a key, a click, a mouse move, a change, a sync that brought news). */
export const pollDelay = (idleMs: number): number =>
  idleMs < ACTIVE_FOR_MS
    ? FAST_POLL_MS
    : idleMs >= IDLE_AFTER_MS
      ? IDLE_POLL_MS
      : POLL_MS;

/** Someone back after a pause gets a poll now: the next one may be half an hour off. */
export const cameBack = (idleMs: number): boolean => idleMs >= ACTIVE_FOR_MS;
