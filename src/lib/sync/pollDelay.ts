// src/lib/sync/pollDelay.ts
// How long a window left open waits before it asks the server for news again (useSync). The server is a free database that sleeps when
// nobody asks, so an idle window asks seldom: every ten minutes while the person is about, every thirty once nothing has happened for an hour.
// Neon suspends the compute after 5 minutes without a query and the free plan has about 400 awake hours a month (0.25 CU), so a shorter
// poll keeps it awake all the time. A change made here is sent after 5 seconds and a window that comes back syncs at once (useSync).
export const POLL_MS = 600_000;
export const IDLE_POLL_MS = 1_800_000;
export const IDLE_AFTER_MS = 3_600_000;

/** `idleMs`: how long since the person last did something here (a key, a click, a change, a sync that brought news). */
export const pollDelay = (idleMs: number): number =>
  idleMs >= IDLE_AFTER_MS ? IDLE_POLL_MS : POLL_MS;
