// src/lib/sync/fakeServer.ts
// An in-memory server for the tests: the same rules as server/migrations (revision check, seq, kept old revisions, tombstones, doc ids,
// the storage limit). It counts characters and not rows, and has no rate limit. Not part of the app.
import { ApiError } from "./neonApi";
import type { Change, PushResult, Remote, RemoteDoc } from "./types";

/** The server: the same rules as server/migrations/001_sync.sql (revision check, seq, kept old revisions, tombstones). */
export class FakeServer {
  docs = new Map<string, RemoteDoc>();
  revs = new Map<string, string>();
  blobs = new Map<string, string>();
  seq = 0;
  /** How many times `head` was asked (a test checks that a poll asks only this). */
  heads = 0;
  /** How many times the app asked the server to collect unused pictures. */
  collects = 0;
  /** Runs before a push is applied: a test uses it to make another device get there first. */
  beforePush?: () => void;
  /** Makes the next push land on the server but fail for the caller, like a lost answer. */
  loseNextAnswer = false;
  pageSize = 3;
  /** The owner's storage limit in characters (the server's is in bytes): a push that would pass it stores nothing and fails with 413. */
  quota = Number.POSITIVE_INFINITY;

  private used() {
    let n = 0;
    for (const d of this.docs.values()) n += d.payload.length;
    for (const p of this.revs.values()) n += p.length;
    for (const b of this.blobs.values()) n += b.length;
    return n;
  }

  remote(): Remote {
    return {
      pull: async (since) => {
        const all = [...this.docs.values()]
          .filter((d) => d.seq > since)
          .sort((a, b) => a.seq - b.seq);
        return {
          docs: all.slice(0, this.pageSize),
          more: all.length > this.pageSize,
          head: this.seq,
        };
      },
      head: async () => {
        this.heads++;
        return this.seq;
      },
      push: async (changes: Change[]): Promise<PushResult> => {
        this.beforePush?.();
        this.beforePush = undefined;
        const res: PushResult = { accepted: [], conflicts: [] };
        // What the server refuses outright (migration 003): a bad doc id, and the same doc twice in one push
        const seen = new Set<string>();
        for (const c of changes) {
          if (seen.has(c.id) || !/^[A-Za-z0-9_-]{1,64}$/.test(c.id))
            throw new ApiError("bad change", 400, "PT400");
          seen.add(c.id);
        }
        const before = {
          docs: new Map(this.docs),
          revs: new Map(this.revs),
          seq: this.seq,
          used: this.used(),
        };
        for (const c of changes) {
          const d = this.docs.get(c.id);
          if (!d || d.rev === c.base_rev) {
            if (d) this.revs.set(`${c.id}@${d.rev}`, d.payload);
            const rev = d ? d.rev + 1 : 1;
            this.docs.set(c.id, {
              id: c.id,
              kind: c.kind,
              rev,
              seq: ++this.seq,
              deleted: c.deleted,
              payload: c.payload,
            });
            res.accepted.push({ id: c.id, rev, seq: this.seq });
          } else res.conflicts.push({ id: c.id });
        }
        if (this.used() > before.used && this.used() > this.quota) {
          this.docs = before.docs;
          this.revs = before.revs;
          this.seq = before.seq;
          throw new ApiError("storage limit reached", 413, "PT413");
        }
        if (this.loseNextAnswer) {
          this.loseNextAnswer = false;
          throw new Error("network");
        }
        return res;
      },
      getRev: async (id, rev) => {
        const d = this.docs.get(id);
        return d && d.rev === rev
          ? d.payload
          : (this.revs.get(`${id}@${rev}`) ?? null);
      },
      listRevs: async (id) => {
        const d = this.docs.get(id);
        const at = (rev: number) =>
          new Date(Date.UTC(2026, 0, 1, 0, 0, rev)).toISOString();
        const old = [...this.revs.keys()]
          .filter((k) => k.startsWith(`${id}@`))
          .map((k) => Number(k.slice(id.length + 1)));
        const rows = old.map((rev) => ({
          rev,
          updatedAt: at(rev),
          updatedBy: "tester",
          size: (this.revs.get(`${id}@${rev}`) ?? "").length,
          current: false,
        }));
        if (d && !d.deleted)
          rows.push({
            rev: d.rev,
            updatedAt: at(d.rev),
            updatedBy: "tester",
            size: d.payload.length,
            current: true,
          });
        return rows.sort((a, b) => b.rev - a.rev);
      },
      missingBlobs: async (names) => names.filter((n) => !this.blobs.has(n)),
      putBlob: async (n, data) => {
        if (this.blobs.has(n)) return;
        if (this.used() + data.length > this.quota)
          throw new ApiError("storage limit reached", 413, "PT413");
        this.blobs.set(n, data);
      },
      getBlob: async (n) => this.blobs.get(n) ?? null,
      // the rules of 007 are tested in server/tests/sync.test.sql; here only how often the app asks
      collectBlobs: async () => {
        this.collects++;
      },
    };
  }
}
