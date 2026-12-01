// src/lib/sync/fakeServer.ts
// An in-memory server for the tests: the same rules as server/migrations/001_sync.sql (revision check, seq, kept old revisions,
// tombstones). Not part of the app.
import type { Change, PushResult, Remote, RemoteDoc } from "./types";

/** The server: the same rules as server/migrations/001_sync.sql (revision check, seq, kept old revisions, tombstones). */
export class FakeServer {
  docs = new Map<string, RemoteDoc>();
  revs = new Map<string, string>();
  blobs = new Map<string, string>();
  seq = 0;
  /** Runs before a push is applied: a test uses it to make another device get there first. */
  beforePush?: () => void;
  /** Makes the next push land on the server but fail for the caller, like a lost answer. */
  loseNextAnswer = false;
  pageSize = 3;

  remote(): Remote {
    return {
      pull: async (since) => {
        const all = [...this.docs.values()]
          .filter((d) => d.seq > since)
          .sort((a, b) => a.seq - b.seq);
        return {
          docs: all.slice(0, this.pageSize),
          more: all.length > this.pageSize,
        };
      },
      push: async (changes: Change[]): Promise<PushResult> => {
        this.beforePush?.();
        this.beforePush = undefined;
        const res: PushResult = { accepted: [], conflicts: [] };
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
      missingBlobs: async (names) => names.filter((n) => !this.blobs.has(n)),
      putBlob: async (n, data) => {
        if (!this.blobs.has(n)) this.blobs.set(n, data);
      },
      getBlob: async (n) => this.blobs.get(n) ?? null,
    };
  }
}
