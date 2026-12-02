// src/lib/sync/pollDelay.ts
// How long a window left open waits before it asks the server for news again (useSync). The server is a free database that sleeps when
// nobody asks, so an idle window asks seldom: every two minutes while the person is about, every ten once nothing has happened for an hour.
export const POLL_MS = 120_000;
export const IDLE_POLL_MS = 600_000;
export const IDLE_AFTER_MS = 3_600_000;

/** `idleMs`: how long since the person last did something here (a key, a click, a change, a sync that brought news). */
export const pollDelay = (idleMs: number): number =>
  idleMs >= IDLE_AFTER_MS ? IDLE_POLL_MS : POLL_MS;
