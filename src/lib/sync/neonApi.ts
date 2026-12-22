// The server's functions (server/migrations/) called over the Neon Data API (POST /rpc/<name> with the JWT), and the
// `Remote` the sync engine uses, made from them for one scope.
import { API_URL, type Http, Unreachable } from "./neonAuth";
import type { Change, PushResult, Remote, RemoteDoc } from "./types";

/** A refusal by the server. `code` is its SQLSTATE (PT402: not on the paid tier, PT403: not a member) or the Data API's own. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
  get needsPaidTier() {
    return this.status === 402;
  }
  /** The owner's storage limit is reached (PT413): nothing of the push was stored. */
  get overQuota() {
    return this.status === 413;
  }
  /** Too many pushes or too many bytes in the last minute (PT429): nothing of the push was stored, and the next sync goes on. */
  get tooBusy() {
    return this.status === 429;
  }
  /** The caller was in this share and is not any more: removed, left, or the share was stopped (PT410). */
  get notInShare() {
    return this.status === 410;
  }
  /** The share's owner is not on the paid plan any more (PT411); for the owner it is PT402 like for any account. */
  get shareClosed() {
    return this.status === 411;
  }
}

export type Tier = "free" | "paid";

export interface ScopeInfo {
  id: string;
  kind: "vault" | "share";
  name: string;
  role: "owner" | "editor";
  head: number;
}

/** An invitation to the caller's address (`list_invites`); `from` is the part of the inviter's address before the @. */
export interface Invitation {
  id: string;
  share: string;
  from: string;
  created_at: string;
}

interface Member {
  user_id: string;
  name: string;
  /** The address: only the owner is given it. */
  email: string | null;
  role: "owner" | "editor";
  you: boolean;
}

/** `list_members`: the members, the owner first, and the open invitations (the owner's to see). */
export interface Members {
  members: Member[];
  invites: { id: string; email: string; created_at: string }[];
}

/** A note or list that was deleted in a share and can still be had back (`list_deleted`, migration 010). */
export interface DeletedDoc {
  id: string;
  kind: "note" | "tasklist";
  /** The tombstone's revision: the base of the push that restores it. */
  rev: number;
  /** The revision whose text `get_rev` gives. */
  from_rev: number;
  title: string | null;
  deleted_at: string;
  deleted_by: string;
  size: number;
}

/** One change in a share (`activity`, migration 010); `by` is the part of the person's address before the @. */
export interface ActivityEntry {
  id: string;
  kind: "note" | "tasklist";
  event: "created" | "edited" | "deleted";
  title: string | null;
  by: string;
  at: string;
}

const PAGE = 200;

export function createApi(
  http: Http,
  token: () => Promise<string>,
  forget: () => void,
) {
  async function rpc<T>(
    name: string,
    args: Record<string, unknown> = {},
    retry = true,
  ): Promise<T> {
    const init = {
      method: "POST",
      headers: {
        Authorization: `Bearer ${await token()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
    };
    const lost = (err: unknown): never => {
      throw new Unreachable(String(err));
    };
    const res = await http(`${API_URL}/rpc/${name}`, init).catch(lost);
    // The first call after a long idle can be refused with 401 and works when repeated: get a new token and try once more
    if (res.status === 401 && retry) {
      forget();
      return rpc(name, args, false);
    }
    const text = await res.text().catch(lost);
    if (!res.ok) {
      let body: { message?: string; code?: string } = {};
      try {
        body = JSON.parse(text);
      } catch {}
      throw new ApiError(
        body.message ?? `The sync service answered ${res.status}`,
        res.status,
        body.code ?? "",
      );
    }
    try {
      return (text ? JSON.parse(text) : null) as T;
    } catch (err) {
      return lost(err); // a page of the Wi-Fi's own sign-in, not our server
    }
  }

  return {
    ensureProfile: () =>
      rpc<{
        user_id: string;
        tier: Tier;
        /** What the account stores on the server, and what it may (bytes). */
        used_bytes: number;
        quota_bytes: number;
      }>("ensure_profile"),
    /** Removes a vault of the account from the server, with everything in it; the copies on the devices stay. */
    deleteVault: (scope: string) =>
      rpc<null>("delete_vault", { p_scope: scope }),
    /** Removes the account and everything it has on the server (vaults, history, pictures, the sign-in itself); the copies on the devices stay. */
    deleteAccount: () => rpc<null>("delete_account"),
    createVault: (name: string) =>
      rpc<string>("create_vault", { p_name: name }),
    /** Gives the copy of a vault on the account another name (migration 012). */
    renameVault: (scope: string, name: string) =>
      rpc<null>("rename_vault", { p_scope: scope, p_name: name }),
    listScopes: () => rpc<ScopeInfo[]>("list_scopes"),

    // Sharing (migration 008)
    /** A new share of the account's (the paid-plan check is there), empty; the device puts a folder or a task list into it. */
    createShare: (name: string) =>
      rpc<string>("create_share", { p_name: name }),
    /** Invites an address to a share; gives the invitation's id (the mail is sent by the website's function with it). */
    invite: (scope: string, email: string) =>
      rpc<string>("invite", { p_scope: scope, p_email: email }),
    cancelInvite: (id: string) => rpc<null>("cancel_invite", { p_id: id }),
    listInvites: () => rpc<Invitation[]>("list_invites"),
    /** Joins the share an invitation is for; gives the share's id. */
    acceptInvite: (id: string) => rpc<string>("accept_invite", { p_id: id }),
    declineInvite: (id: string) => rpc<null>("decline_invite", { p_id: id }),
    listMembers: (scope: string) =>
      rpc<Members>("list_members", { p_scope: scope }),
    removeMember: (scope: string, user: string) =>
      rpc<null>("remove_member", { p_scope: scope, p_user: user }),
    leaveShare: (scope: string) => rpc<null>("leave_share", { p_scope: scope }),
    /** The owner ends a share for everyone; each keeps what is on their own device. */
    stopSharing: (scope: string) =>
      rpc<null>("stop_sharing", { p_scope: scope }),
    // The share's trash and activity (migration 010)
    listDeleted: (scope: string, limit = 100) =>
      rpc<DeletedDoc[]>("list_deleted", { p_scope: scope, p_limit: limit }),
    /** The owner drops what a deleted doc's restore would come from, for good. */
    purgeDeleted: (scope: string, id: string) =>
      rpc<null>("purge_deleted", { p_scope: scope, p_id: id }),
    activity: (scope: string, limit = 50) =>
      rpc<ActivityEntry[]>("activity", { p_scope: scope, p_limit: limit }),

    /** The engine's view of one scope. */
    remote(scope: string): Remote {
      return {
        async pull(since) {
          const r = await rpc<{
            docs: RemoteDoc[];
            more: boolean;
            head: number;
          }>("pull", { p_scope: scope, p_since: since, p_limit: PAGE });
          return { docs: r.docs, more: r.more, head: r.head };
        },
        head: () => rpc<number>("head", { p_scope: scope }),
        async push(changes: Change[]) {
          return rpc<PushResult>("push", {
            p_scope: scope,
            p_changes: changes,
          });
        },
        getRev: (id, rev) =>
          rpc<string | null>("get_rev", {
            p_scope: scope,
            p_id: id,
            p_rev: rev,
          }),
        async listRevs(id) {
          const rows = await rpc<
            {
              rev: number;
              updated_at: string;
              updated_by: string;
              size: number;
              current: boolean;
            }[]
          >("list_revs", { p_scope: scope, p_id: id });
          return rows.map((r) => ({
            rev: r.rev,
            updatedAt: r.updated_at,
            updatedBy: r.updated_by,
            size: r.size,
            current: r.current,
          }));
        },
        missingBlobs: (names) =>
          rpc<string[]>("missing_blobs", { p_scope: scope, p_names: names }),
        async putBlob(name, base64) {
          await rpc("put_blob", {
            p_scope: scope,
            p_name: name,
            p_data: base64,
          });
        },
        getBlob: (name) =>
          rpc<string | null>("get_blob", { p_scope: scope, p_name: name }),
        async collectBlobs() {
          await rpc("collect_blobs", { p_scope: scope });
        },
      };
    },
  };
}

export type Api = ReturnType<typeof createApi>;
