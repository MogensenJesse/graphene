// One round of syncing a vault with the server: pull what changed there and apply it (merging where this device changed the same doc),
// then push what changed here. Pure over `Remote` and `LocalStore`; no clock is read, the order is the server's `seq`.
//   - A doc is "changed here" when its payload's hash is not the one `state` holds, "gone" when it was synced and is not there now.
//   - Pushing sends the revision the device last saw; the server refuses a stale one, and the next round pulls the newer revision and
//     merges (so a push that lost a race, or whose answer was lost, repairs itself).
//   - A delete wins over an edit, but a note edited here and deleted there is kept, in the trash (nothing is destroyed unseen).
import { fetchPictures } from "./history";
import { mergeDoc } from "./merge";
import { trashedPayload } from "./payload";
import type {
  Change,
  DocKind,
  LocalStore,
  Remote,
  RemoteDoc,
  SyncProgress,
  SyncReport,
  SyncState,
} from "./types";

/** The hash a deleted doc has in `state`. */
const DELETED = "";

const MAX_ROUNDS = 5;
// What the server takes for one picture, in base64 characters (server/migrations/003_hardening.sql). A bigger one is left out: sending it
// would only be refused, and a refusal stopped every other change of the vault too
const MAX_IMAGE = 8_000_000;
const PUSH_COUNT = 100;
const PUSH_BYTES = 3_000_000;

export async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export class SyncIncomplete extends Error {
  constructor() {
    super("The other side kept changing; the rest syncs next time");
  }
}

/** A report of a sync that has done nothing yet. */
export const noReport = (): SyncReport => ({
  pulled: 0,
  pushed: 0,
  merged: 0,
  copies: 0,
  skippedImages: 0,
});

export interface SyncDeps {
  remote: Remote;
  local: LocalStore;
  /** Ids for the notes a clash makes. */
  newId: () => string;
  /** Told how far a long sync has got (more than one page to receive, more than one batch to send). */
  progress?: (p: SyncProgress) => void;
}

/**
 * Syncs until nothing is left to push. `state` is changed in place (and handed to `local.save` as it goes). `quick` is for a poll of a
 * window left open: when nothing changed here and the server's newest seq is the cursor, that one cheap `head` call is all it costs.
 * `report` is filled as it goes, so a caller that gives its own knows what was done before a failure.
 */
export async function syncVault(
  { remote, local, newId, progress }: SyncDeps,
  state: SyncState,
  {
    quick = false,
    report = noReport(),
  }: { quick?: boolean; report?: SyncReport } = {},
): Promise<SyncReport> {
  const tooBig = new Set<string>();

  const known = (kind: DocKind, rev: number, payload: string) =>
    sha256(local.normalize(kind, payload)).then((hash) => ({
      kind,
      rev,
      hash,
    }));

  /** Brings the images a note needs that this device lacks. */
  const fetchImages = (kind: DocKind, payload: string) =>
    fetchPictures(remote, local, local.imagesIn(kind, payload));

  /** Applies one doc from the server; false when it was one this device already has (nothing here changed, so nothing is read again). */
  async function applyRemote(r: RemoteDoc): Promise<boolean> {
    const s = state.docs[r.id];
    if (s && s.rev >= r.rev) return false; // our own push coming back, or one seen before
    const l = await local.read(r.id, r.kind);
    // Deleted here since the last sync (a doc the state knows and the vault lacks), or edited here (not synced yet, or changed since)
    const goneHere = l === null && !!s && s.hash !== DELETED;
    const editedHere =
      l !== null &&
      (!s || s.hash === DELETED || (await sha256(l.payload)) !== s.hash);

    if (r.deleted) {
      if (l !== null && editedHere) {
        // Edited here, deleted there: a note stays, in the trash, and goes back to the server as such
        const kept = trashedPayload(r.kind, l.payload);
        if (kept !== null) await local.write({ ...l, payload: kept });
        else await local.remove(r.id, r.kind);
      } else if (l !== null) await local.remove(r.id, r.kind);
      state.docs[r.id] = { kind: r.kind, rev: r.rev, hash: DELETED };
      return l !== null;
    }

    if (goneHere) {
      // Deleted here, edited there: the delete wins. The state keeps their hash, so the delete goes up as a change on top of this revision.
      state.docs[r.id] = await known(r.kind, r.rev, r.payload);
      return false;
    }
    if (l === null || !editedHere) {
      await fetchImages(r.kind, r.payload);
      const back = await local.write({
        id: r.id,
        kind: r.kind,
        payload: r.payload,
      });
      state.docs[r.id] = {
        kind: r.kind,
        rev: r.rev,
        hash: await sha256(back),
      };
      return true;
    }

    // Changed on both sides: merge against the revision this device last had
    const base =
      s && s.hash !== DELETED ? await remote.getRev(r.id, s.rev) : null;
    const m = mergeDoc(r.kind, base, l.payload, r.payload);
    await fetchImages(r.kind, r.payload);
    await local.write({ id: r.id, kind: r.kind, payload: m.payload });
    for (const copy of m.copies)
      await local.write({ id: newId(), kind: "note", payload: copy });
    // The state is the server's revision as this device reads it; when the merge differs from it, the change goes up below
    state.docs[r.id] = await known(r.kind, r.rev, r.payload);
    report.merged++;
    report.copies += m.copies.length;
    return true;
  }

  async function pullAll() {
    const from = state.cursor;
    for (;;) {
      const page = await remote.pull(state.cursor);
      // The folder list first: a note that comes with a folder id needs it to know where to go. It does not move the cursor, which
      // follows the docs in order, so a stop in the middle still starts again at the first doc that was not applied
      for (const doc of page.docs)
        if (doc.kind === "folders" && (await applyRemote(doc))) report.pulled++;
      for (const doc of page.docs) {
        if (await applyRemote(doc)) report.pulled++;
        state.cursor = Math.max(state.cursor, doc.seq);
      }
      await local.save(state);
      if (!page.more || page.docs.length === 0) return;
      progress?.({
        phase: "receiving",
        done: state.cursor - from,
        total: page.head - from,
      });
    }
  }

  /** Sends the images the changed notes use that the server lacks, so a note never arrives before its pictures. */
  async function pushImages(changes: Change[]) {
    const names = [
      ...new Set(
        changes.flatMap((c) =>
          c.deleted ? [] : local.imagesIn(c.kind, c.payload),
        ),
      ),
    ];
    if (names.length === 0) return;
    for (const name of await remote.missingBlobs(names)) {
      const data = await local.readImage(name);
      if (data === null) continue;
      if (data.length > MAX_IMAGE) {
        tooBig.add(name);
        report.skippedImages = tooBig.size;
      } else await remote.putBlob(name, data);
    }
  }

  /** Pushes what changed here; gives how many changes the server refused. */
  async function pushAll(): Promise<number> {
    const { changed, gone } = await local.changes(state, sha256);
    const all: Change[] = [
      ...changed.map((d) => ({
        id: d.id,
        kind: d.kind,
        base_rev: state.docs[d.id]?.rev ?? 0,
        payload: d.payload,
        deleted: false,
      })),
      ...gone.map((g) => ({
        id: g.id,
        kind: g.kind,
        base_rev: state.docs[g.id]?.rev ?? 0,
        payload: "",
        deleted: true,
      })),
    ];
    let refused = 0;
    for (let i = 0; i < all.length; ) {
      let bytes = 0;
      const batch: Change[] = [];
      while (
        i < all.length &&
        batch.length < PUSH_COUNT &&
        (batch.length === 0 || bytes + all[i].payload.length < PUSH_BYTES)
      ) {
        bytes += all[i].payload.length;
        batch.push(all[i++]);
      }
      await pushImages(batch);
      const res = await remote.push(batch);
      const byId = new Map(batch.map((c) => [c.id, c]));
      for (const a of res.accepted) {
        const c = byId.get(a.id);
        if (!c) continue;
        state.docs[a.id] = {
          kind: c.kind,
          rev: a.rev,
          hash: c.deleted ? DELETED : await sha256(c.payload),
        };
        report.pushed++;
      }
      refused += res.conflicts.length;
      // The batch took the seqs right after the cursor, so no one else's change lies in between and there is nothing to pull back: a
      // first upload would otherwise come down again whole
      const seqs = res.accepted.map((a) => a.seq).sort((x, y) => x - y);
      if (seqs.every((q, k) => q === state.cursor + 1 + k))
        state.cursor += seqs.length;
      await local.save(state);
      if (all.length > PUSH_COUNT)
        progress?.({ phase: "sending", done: i, total: all.length });
    }
    return refused;
  }

  let touched = !quick; // a poll that ends after its one look has done nothing, so the state file stays as it is
  try {
    if (quick) {
      const { changed, gone } = await local.changes(state, sha256);
      if (
        changed.length + gone.length === 0 &&
        (await remote.head()) === state.cursor
      )
        return report;
      touched = true;
    }
    for (let round = 0; round < MAX_ROUNDS; round++) {
      await pullAll();
      if ((await pushAll()) === 0) {
        // The notes this run sent or received have no stamp yet. One more look leaves each its own, so a folder renamed before the next
        // poll is still known by the notes in it (they say where they were) and keeps its id
        if (report.pushed + report.pulled > 0)
          await local.changes(state, sha256);
        return report;
      }
    }
    throw new SyncIncomplete();
  } finally {
    // A stop in the middle (no network, a failed write) keeps what was done, so the next round starts from there
    if (touched) await local.save(state);
  }
}
